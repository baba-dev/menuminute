import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError, ConflictError, NotFoundError, ValidationError } from "../src/lib/errors";
import {
  bookTiffin,
  mapBookingError,
  tiffinBookingInputSchema,
  tiffinBookingRequestHash,
  type TiffinBookingInput,
} from "../src/modules/tiffin/booking";
import {
  addDays,
  bookingBody,
  localToday,
  seed,
  sql,
  type Seed,
} from "./helpers/tiffin-booking-seed";

beforeEach(() => {
  vi.stubEnv("TIFFIN_ENABLED", "true");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

async function failure(work: Promise<unknown>) {
  try {
    await work;
  } catch (e) {
    return e as AppError;
  }
  throw new Error("expected a rejection");
}
const tomorrow = async (o: Seed) => addDays(await localToday(o.timezone), 1);
const orderCount = async (outletId: string) =>
  Number(
    (
      await sql<{ n: string }>("select count(*) n from orders where restaurant_id=$1", [outletId])
    )[0]!.n
  );
const parse = (body: unknown) => tiffinBookingInputSchema.parse(body);

describe("bookTiffin — gate and happy paths", () => {
  it("is a plain not-found with the flag off, an unknown token or a non-tiffin outlet", async () => {
    const o = await seed();
    const body = bookingBody(o, await tomorrow(o));
    vi.stubEnv("TIFFIN_ENABLED", "false");
    expect(await failure(bookTiffin(o.token, body))).toBeInstanceOf(NotFoundError);
    vi.stubEnv("TIFFIN_ENABLED", "true");
    const unknown = await failure(bookTiffin("no-such-token-1", body));
    expect(unknown).toBeInstanceOf(NotFoundError);
    await sql(
      "update restaurants set outlet_type='restaurant',fulfillment_modes=array['pickup'] where id=$1",
      [o.outletId]
    );
    const other = await failure(bookTiffin(o.token, body));
    expect(other).toBeInstanceOf(NotFoundError);
    expect(other.message).toBe(unknown.message);
    expect(await orderCount(o.outletId)).toBe(0);
  });

  it("books a pickup with the exact client-safe result and string money", async () => {
    const o = await seed();
    const date = await tomorrow(o);
    const r = await bookTiffin(o.token, bookingBody(o, date, { notes: "  No onions " }));
    expect(Object.keys(r).sort()).toEqual(
      [
        "currency",
        "fulfillmentMode",
        "isDuplicate",
        "localDate",
        "orderId",
        "orderNumber",
        "slotKind",
        "status",
        "totalMinor",
        "trackingToken",
      ].sort()
    );
    expect(r).toMatchObject({
      status: "pending",
      totalMinor: "39000",
      currency: "INR",
      localDate: date,
      slotKind: "lunch",
      fulfillmentMode: "pickup",
      isDuplicate: false,
    });
    expect(typeof r.totalMinor).toBe("string");
    expect(r.orderNumber).toBeGreaterThan(0);
    const [row] = await sql<{ notes: string; customer_phone: string; customer_name: string }>(
      "select notes,customer_phone,customer_name from orders where id=$1",
      [r.orderId]
    );
    expect(row).toEqual({
      notes: "No onions",
      customer_phone: "+919876543210",
      customer_name: "Asha Rao",
    });
  });

  it("books a delivery, storing the address privately and never returning it", async () => {
    const o = await seed();
    const body = bookingBody(o, await tomorrow(o), {
      fulfillmentMode: "delivery",
      delivery: { areaId: o.area, address: "12 Lotus Lane, Flat 4", notes: "Ring twice" },
    });
    const r = await bookTiffin(o.token, body);
    expect(r.fulfillmentMode).toBe("delivery");
    const text = JSON.stringify(r);
    for (const secret of ["Lotus", "Ring twice", "9876543210", o.org, o.area])
      expect(text).not.toContain(secret);
    const [b] = await sql<{ delivery_address: string; delivery_notes: string }>(
      "select delivery_address,delivery_notes from tiffin_bookings where order_id=$1",
      [r.orderId]
    );
    expect(b).toEqual({ delivery_address: "12 Lotus Lane, Flat 4", delivery_notes: "Ring twice" });
  });
});

describe("bookTiffin — idempotency", () => {
  it("returns the same order for a retry (even with reordered lines) and conflicts on a different cart", async () => {
    const o = await seed();
    const date = await tomorrow(o);
    const lines = [
      { comboId: o.thali, addonIds: [o.extraRoti], quantity: 1 },
      { comboId: o.snack, addonIds: [], quantity: 2 },
    ];
    const body = bookingBody(o, date, { lines, quotedTotalMinor: "29000" });
    const first = await bookTiffin(o.token, body);
    const retry = await bookTiffin(o.token, { ...body, lines: [...lines].reverse() });
    expect(retry).toEqual({ ...first, isDuplicate: true });
    expect(first.isDuplicate).toBe(false);
    expect(await orderCount(o.outletId)).toBe(1);

    const different = await failure(
      bookTiffin(o.token, {
        ...body,
        lines: [{ comboId: o.snack, addonIds: [], quantity: 1 }],
        quotedTotalMinor: "8000",
      })
    );
    expect(different).toMatchObject({ statusCode: 409, code: "TIFFIN_KEY_REUSED" });
    expect(different).toBeInstanceOf(ConflictError);
    const phone = await failure(
      bookTiffin(o.token, { ...body, customer: { name: "Asha Rao", phone: "+919876543211" } })
    );
    expect(phone).toMatchObject({ code: "TIFFIN_KEY_REUSED" });
    expect(await orderCount(o.outletId)).toBe(1);
  });
});

describe("bookTiffin — error mapping through the real function", () => {
  const SECRET = /select|app_private|constraint|detail|tiffin_book\(|orders_pkey|violates/i;

  it("maps a stale quote to TIFFIN_QUOTE_CHANGED (409)", async () => {
    const o = await seed();
    const e = await failure(
      bookTiffin(o.token, bookingBody(o, await tomorrow(o), { quotedTotalMinor: "38999" }))
    );
    expect(e).toMatchObject({ statusCode: 409, code: "TIFFIN_QUOTE_CHANGED" });
    expect(await orderCount(o.outletId)).toBe(0);
  });

  it("maps sold out to TIFFIN_SOLD_OUT (409)", async () => {
    const o = await seed({ slot: { capacity: 2 } });
    const e = await failure(bookTiffin(o.token, bookingBody(o, await tomorrow(o))));
    expect(e).toMatchObject({ statusCode: 409, code: "TIFFIN_SOLD_OUT" });
  });

  it("maps a passed cutoff to TIFFIN_CUTOFF_PASSED (409)", async () => {
    // Slot starts at local midnight with no lead time: today's cutoff has always already passed.
    const o = await seed({ slot: { start: 0, end: 60, cutoff: 0 } });
    const e = await failure(bookTiffin(o.token, bookingBody(o, await localToday(o.timezone))));
    expect(e).toMatchObject({ statusCode: 409, code: "TIFFIN_CUTOFF_PASSED" });
  });

  it("maps live sales tax to TIFFIN_BOOKING_UNAVAILABLE (409)", async () => {
    const o = await seed();
    await sql(
      `insert into app_private.outlet_sales_tax_policies(outlet_id,organization_id,status,label,rate_bps,inclusive,
         revision,updated_by,apply_to_orders) values($1,$2,'configured','GST',500,false,1,$3,true)`,
      [o.outletId, o.org, o.actor.userId]
    );
    const e = await failure(bookTiffin(o.token, bookingBody(o, await tomorrow(o))));
    expect(e).toMatchObject({ statusCode: 409, code: "TIFFIN_BOOKING_UNAVAILABLE" });
    expect(e.message).not.toMatch(/sales tax/i);
  });

  it("maps the Free-intake refusals to TIFFIN_BOOKING_UNAVAILABLE (409)", async () => {
    const setIntake = (enabled: boolean, cap: number) =>
      sql(
        "update app_private.plan_settings set free_intake_enabled=$1,free_intake_monthly_cap=$2",
        [enabled, cap]
      );
    try {
      await setIntake(false, 100);
      const o = await seed({ paid: false });
      const date = await tomorrow(o);
      const off = await failure(bookTiffin(o.token, bookingBody(o, date)));
      expect(off).toMatchObject({ statusCode: 409, code: "TIFFIN_BOOKING_UNAVAILABLE" });
      expect(off.message).toBe("Online ordering is not enabled for this outlet.");
      await setIntake(true, 1);
      await bookTiffin(o.token, bookingBody(o, date));
      const full = await failure(bookTiffin(o.token, bookingBody(o, date)));
      expect(full).toMatchObject({ statusCode: 409, code: "TIFFIN_BOOKING_UNAVAILABLE" });
      expect(full.message).toBe("This restaurant is not taking new online orders right now.");
    } finally {
      await setIntake(false, 100);
    }
  });

  it("maps validation refusals to 422 with safe messages", async () => {
    const o = await seed();
    const date = await tomorrow(o);
    const cases: [Record<string, unknown>, string][] = [
      [
        { fulfillmentMode: "delivery", delivery: { areaId: "no-such-area", address: "1 Road" } },
        "Delivery area unavailable",
      ],
      [
        { lines: [{ comboId: "no-such-combo", addonIds: [], quantity: 1 }] },
        "A selected meal is not offered for this date",
      ],
      [
        { lines: [{ comboId: o.thali, addonIds: ["no-such-addon"], quantity: 1 }] },
        "A selected add-on is not available",
      ],
      [{ localDate: addDays(date, 400) }, "Booking date is outside the booking window"],
      [{ localDate: addDays(date, -5) }, "Booking date is outside the booking window"],
      [
        {
          lines: [{ comboId: o.thali, addonIds: [], quantity: 2147483647 }],
          quotedTotalMinor: "1",
        },
        "Order total too large",
      ],
    ];
    for (const [extra, message] of cases) {
      const e = await failure(bookTiffin(o.token, bookingBody(o, date, extra)));
      expect(e, message).toBeInstanceOf(ValidationError);
      expect(e).toMatchObject({ statusCode: 422, message });
    }
    expect(await orderCount(o.outletId)).toBe(0);
    const slotOff = await seed();
    await sql("update tiffin_slots set enabled=false where id=$1", [slotOff.lunch]);
    expect(await failure(bookTiffin(slotOff.token, bookingBody(slotOff, date)))).toMatchObject({
      statusCode: 422,
      message: "This meal is not available",
    });
    const noDelivery = await seed();
    await sql("update restaurants set fulfillment_modes=array['pickup'] where id=$1", [
      noDelivery.outletId,
    ]);
    expect(
      await failure(
        bookTiffin(
          noDelivery.token,
          bookingBody(noDelivery, date, {
            fulfillmentMode: "delivery",
            delivery: { areaId: noDelivery.area, address: "1 Road" },
          })
        )
      )
    ).toMatchObject({ statusCode: 422, message: "Unsupported fulfillment mode" });
  });

  it("maps every database failure to a stable, safe error", () => {
    const pg = (code: string, message: string) =>
      Object.assign(new Error(message), { code, detail: "Key (x)=(secret) violates constraint" });
    const run = (code: string, message: string) => {
      try {
        mapBookingError(pg(code, message));
      } catch (e) {
        return e as AppError;
      }
      throw new Error("did not throw");
    };
    expect(run("22023", "Menu unavailable")).toBeInstanceOf(NotFoundError);
    expect(run("22023", "Invalid booking")).toMatchObject({
      statusCode: 422,
      message: "Check the booking details",
    });
    expect(run("22023", "something internal about orders_pkey")).toMatchObject({
      statusCode: 422,
      message: "Check the booking details",
    });
    expect(run("40001", "could not serialize access")).toMatchObject({ code: "TIFFIN_RETRY" });
    expect(run("40P01", "deadlock detected")).toMatchObject({
      statusCode: 409,
      code: "TIFFIN_RETRY",
    });
    for (const [code, message] of [
      ["23505", 'duplicate key value violates unique constraint "orders_pkey"'],
      ["XX000", "select app_private.tiffin_book internal"],
      ["42501", "permission denied for table orders"],
    ] as const) {
      const e = run(code, message);
      expect(e).toMatchObject({ statusCode: 500, code: "TIFFIN_BOOKING_FAILED" });
      expect(JSON.stringify(e)).not.toMatch(SECRET);
      expect(e.message).toBe("The booking could not be completed");
    }
  });

  it("rejects an invalid payload before touching the database", async () => {
    const o = await seed();
    const e = await failure(bookTiffin(o.token, { nonsense: true }));
    expect(e).toMatchObject({ statusCode: 422, message: "Check the booking details" });
    expect(await orderCount(o.outletId)).toBe(0);
  });
});

describe("tiffinBookingInputSchema", () => {
  const base = () =>
    bookingBody({ thali: "combo_1", extraRoti: "addon_1" } as Seed, "2030-01-15") as Record<
      string,
      unknown
    >;
  const rejects = (patch: Record<string, unknown>, drop: string[] = []) => {
    const body = { ...base(), ...patch };
    for (const k of drop) delete body[k];
    return !tiffinBookingInputSchema.safeParse(body).success;
  };
  const delivery = { areaId: "area_1", address: "1 Road" };

  it("accepts the valid shapes", () => {
    expect(tiffinBookingInputSchema.safeParse(base()).success).toBe(true);
    expect(
      tiffinBookingInputSchema.safeParse({ ...base(), fulfillmentMode: "delivery", delivery })
        .success
    ).toBe(true);
    expect(parse({ ...base(), notes: "   " }).notes).toBeUndefined();
  });

  it("rejects dine_in, bad delivery combinations and unknown keys", () => {
    expect(rejects({ fulfillmentMode: "dine_in" })).toBe(true);
    expect(rejects({ fulfillmentMode: "delivery" })).toBe(true);
    expect(rejects({ fulfillmentMode: "delivery", delivery: { areaId: "a" } })).toBe(true);
    expect(rejects({ fulfillmentMode: "delivery", delivery: { ...delivery, address: " " } })).toBe(
      true
    );
    expect(rejects({ delivery })).toBe(true);
    expect(rejects({ fulfillmentMode: "delivery", delivery: { ...delivery, extra: 1 } })).toBe(
      true
    );
    expect(rejects({ extra: 1 })).toBe(true);
    expect(rejects({ requestHash: "a".repeat(64) })).toBe(true);
    expect(rejects({}, ["clientSubmissionKey"])).toBe(true);
  });

  it("rejects bad quantities, line counts, dates, totals, phones and names", () => {
    const line = (quantity: unknown) => [{ comboId: "c1", addonIds: [], quantity }];
    for (const q of [0, -1, 1.5, "2", Number.MAX_SAFE_INTEGER + 1])
      expect(rejects({ lines: line(q) }), String(q)).toBe(true);
    expect(rejects({ lines: line(Number.MAX_SAFE_INTEGER) })).toBe(false);
    expect(rejects({ lines: [] })).toBe(true);
    expect(
      rejects({
        lines: Array.from({ length: 101 }, () => ({ comboId: "c1", addonIds: [], quantity: 1 })),
      })
    ).toBe(true);
    expect(
      rejects({
        lines: Array.from({ length: 100 }, () => ({ comboId: "c1", addonIds: [], quantity: 1 })),
      })
    ).toBe(false);
    expect(rejects({ lines: [{ comboId: "c1", addonIds: ["a", "a"], quantity: 1 }] })).toBe(true);
    expect(
      rejects({
        lines: [
          { comboId: "c1", addonIds: Array.from({ length: 21 }, (_, i) => `a${i}`), quantity: 1 },
        ],
      })
    ).toBe(true);
    expect(rejects({ lines: [{ comboId: "bad id", addonIds: [], quantity: 1 }] })).toBe(true);
    expect(rejects({ localDate: "2026-02-30" })).toBe(true);
    expect(rejects({ localDate: "2026-2-3" })).toBe(true);
    expect(rejects({ slotKind: "brunch" })).toBe(true);
    expect(rejects({ clientSubmissionKey: "not-a-uuid" })).toBe(true);
    expect(rejects({ quotedTotalMinor: 39000 })).toBe(true);
    expect(rejects({ quotedTotalMinor: "039000" })).toBe(true);
    expect(rejects({ quotedTotalMinor: "-1" })).toBe(true);
    expect(rejects({ quotedTotalMinor: "1.5" })).toBe(true);
    expect(rejects({ quotedTotalMinor: "2147483648" })).toBe(true);
    expect(rejects({ quotedTotalMinor: "2147483647" })).toBe(false);
    expect(rejects({ quotedTotalMinor: "0" })).toBe(false);
    for (const phone of [
      "9876543210",
      "+0123456789",
      "+91 98765 43210",
      "+1234567",
      "+1234567890123456",
      "",
    ])
      expect(rejects({ customer: { name: "A", phone } }), phone).toBe(true);
    expect(rejects({ customer: { name: "A".repeat(81), phone: "+919876543210" } })).toBe(true);
    expect(rejects({ customer: { name: "   ", phone: "+919876543210" } })).toBe(true);
    expect(rejects({ customer: { name: "A".repeat(80), phone: "+919876543210" } })).toBe(false);
    expect(rejects({ notes: "n".repeat(501) })).toBe(true);
    expect(rejects({ notes: "n".repeat(500) })).toBe(false);
    expect(
      rejects({ fulfillmentMode: "delivery", delivery: { ...delivery, notes: "n".repeat(301) } })
    ).toBe(true);
    expect(
      rejects({ fulfillmentMode: "delivery", delivery: { ...delivery, address: "a".repeat(301) } })
    ).toBe(true);
  });
});

describe("tiffinBookingRequestHash", () => {
  const input = (patch: Record<string, unknown> = {}): TiffinBookingInput =>
    parse({
      clientSubmissionKey: crypto.randomUUID(),
      localDate: "2030-01-15",
      slotKind: "lunch",
      fulfillmentMode: "delivery",
      lines: [
        { comboId: "c1", addonIds: ["b", "a"], quantity: 2 },
        { comboId: "c2", addonIds: [], quantity: 1 },
      ],
      quotedTotalMinor: "5000",
      customer: { name: "Asha", phone: "+919876543210" },
      delivery: { areaId: "area", address: "1 Road", notes: "Bell" },
      notes: "Hello",
      ...patch,
    });
  const h = (patch?: Record<string, unknown>) => tiffinBookingRequestHash(input(patch));

  it("is 64 lowercase hex, ignores the key and any ordering", () => {
    expect(h()).toMatch(/^[0-9a-f]{64}$/);
    expect(h()).toBe(h());
    expect(
      h({
        lines: [
          { comboId: "c2", addonIds: [], quantity: 1 },
          { comboId: "c1", addonIds: ["a", "b"], quantity: 2 },
        ],
      })
    ).toBe(h());
    expect(h({ notes: "  Hello  " })).toBe(h());
  });

  it("changes when any booked field changes", () => {
    const changed = [
      { localDate: "2030-01-16" },
      { slotKind: "dinner" },
      { quotedTotalMinor: "5001" },
      { notes: "Hello!" },
      { notes: undefined },
      { customer: { name: "Asha R", phone: "+919876543210" } },
      { customer: { name: "Asha", phone: "+919876543211" } },
      { delivery: { areaId: "area2", address: "1 Road", notes: "Bell" } },
      { delivery: { areaId: "area", address: "2 Road", notes: "Bell" } },
      { delivery: { areaId: "area", address: "1 Road" } },
      { fulfillmentMode: "pickup", delivery: undefined },
      {
        lines: [
          { comboId: "c1", addonIds: ["a"], quantity: 2 },
          { comboId: "c2", addonIds: [], quantity: 1 },
        ],
      },
      {
        lines: [
          { comboId: "c1", addonIds: ["a", "b"], quantity: 3 },
          { comboId: "c2", addonIds: [], quantity: 1 },
        ],
      },
      { lines: [{ comboId: "c1", addonIds: ["a", "b"], quantity: 2 }] },
    ];
    const seen = new Set([h()]);
    for (const patch of changed) {
      const hash = h(patch);
      expect(seen.has(hash), JSON.stringify(patch)).toBe(false);
      seen.add(hash);
    }
  });
});
