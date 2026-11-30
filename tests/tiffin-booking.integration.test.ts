import { afterAll, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Pool } from "pg";
import { admin, fixture } from "./helpers";
import { applyEntitlement } from "../src/modules/billing/operator";
import { commandMenu } from "../src/modules/menu-product/service";
import { transitionOutletOrder } from "../src/modules/orders/service";
import { migrateDatabase } from "../scripts/migration-runner";

const MIGRATION_TAG = "0119_tiffin_bookings";
const app = new Pool({ connectionString: process.env["DATABASE_URL"], max: 4 });
afterAll(async () => {
  await app.end();
});

type Pg = { code?: string; message?: string };
async function expectPg(work: Promise<unknown>, code: string, message: string) {
  let error: Pg | undefined;
  try {
    await work;
  } catch (e) {
    error = e as Pg;
  }
  expect(error, "expected the statement to be rejected").toBeDefined();
  expect({ code: error!.code, message: error!.message }).toEqual({ code, message });
}

const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
  admin(async (_db, pool) => (await pool.query(text, params)).rows as T[]);

async function grantOrdering(org: string) {
  await admin(async (_db, pool) => {
    await applyEntitlement(pool, {
      key: crypto.randomUUID(),
      organizationId: org,
      operator: "tiffin-booking-test",
      reason: "Tiffin booking integration test",
      action: "grant",
      capability: "ordering.new",
      billingCurrency: "USD",
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 3600000).toISOString(),
    });
  });
}

type SlotOpts = { start?: number; end?: number; cutoff?: number; capacity?: number | null };
type Seed = {
  actor: { userId: string };
  outletId: string;
  org: string;
  token: string;
  timezone: string;
  lunch: string;
  thali: string;
  extraRoti: string;
  snack: string;
  area: string;
};

/** A published tiffin outlet with a lunch slot offering Veg Thali (+Extra roti) and Snack Box. */
async function seed(
  opts: {
    timezone?: string;
    modes?: string[];
    paid?: boolean;
    slot?: SlotOpts;
    outletType?: string;
  } = {}
): Promise<Seed> {
  const timezone = opts.timezone ?? "Asia/Kolkata";
  const f = await fixture();
  const org = f.outlet.organizationId;
  const outletId = f.outlet.id;
  const s = opts.slot ?? {};
  const ids = await admin(async (_db, pool) => {
    await pool.query(
      "update restaurants set outlet_type=$4,is_published=true,timezone=$2,fulfillment_modes=$3::text[] where id=$1",
      [outletId, timezone, opts.modes ?? ["pickup", "delivery"], opts.outletType ?? "tiffin"]
    );
    const one = async (q: string, p: unknown[]) =>
      (await pool.query<{ id: string }>(q, p)).rows[0]!.id;
    const lunch = await one(
      `insert into tiffin_slots(organization_id,outlet_id,kind,start_minute,end_minute,cutoff_minutes_before,capacity)
       values($1,$2,'lunch',$3,$4,$5,$6) returning id`,
      [org, outletId, s.start ?? 720, s.end ?? 840, s.cutoff ?? 120, s.capacity ?? null]
    );
    const combo = (name: string, price: number) =>
      one(
        `insert into tiffin_combos(organization_id,outlet_id,name,price_minor,currency) values($1,$2,$3,$4,'INR') returning id`,
        [org, outletId, name, price]
      );
    const thali = await combo("Veg Thali", 12000);
    const snack = await combo("Snack Box", 8000);
    for (const [c, label, q] of [
      [thali, "Dal", 1],
      [thali, "Sabzi", 1],
      [thali, "Roti", 4],
      [snack, "Samosa", 2],
    ] as const)
      await pool.query(
        `insert into tiffin_combo_items(organization_id,outlet_id,combo_id,label,quantity,created_at)
         values($1,$2,$3,$4,$5,clock_timestamp())`,
        [org, outletId, c, label, q]
      );
    const extraRoti = await one(
      `insert into tiffin_combo_addons(organization_id,outlet_id,combo_id,label,price_minor) values($1,$2,$3,'Extra roti',1000) returning id`,
      [org, outletId, thali]
    );
    for (let weekday = 0; weekday < 7; weekday++) {
      const menu = await one(
        `insert into tiffin_week_menus(organization_id,outlet_id,slot_id,weekday) values($1,$2,$3,$4) returning id`,
        [org, outletId, lunch, weekday]
      );
      await pool.query(
        `insert into tiffin_week_menu_combos(organization_id,outlet_id,week_menu_id,combo_id,sort_order)
         values($1,$2,$3,$4,0),($1,$2,$3,$5,1)`,
        [org, outletId, menu, thali, snack]
      );
    }
    const area = await one(
      `insert into tiffin_areas(organization_id,outlet_id,name) values($1,$2,'Sector 5') returning id`,
      [org, outletId]
    );
    return { lunch, thali, snack, extraRoti, area };
  });
  if (opts.paid ?? true) await grantOrdering(org);
  return { actor: f.actor, outletId, org, token: f.outlet.publicId, timezone, ...ids };
}

async function localToday(timezone: string) {
  return (
    await sql<{ d: string }>("select ((clock_timestamp() at time zone $1)::date)::text d", [
      timezone,
    ])
  )[0]!.d;
}
const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

type Line = { comboId: string; addonIds?: string[]; quantity: number | string };
function payload(o: Seed, date: string, extra: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    clientSubmissionKey: crypto.randomUUID(),
    localDate: date,
    slotKind: "lunch",
    fulfillmentMode: "pickup",
    lines: [{ comboId: o.thali, addonIds: [o.extraRoti], quantity: 3 }] as Line[],
    quotedTotalMinor: "39000",
    customerName: "Asha Rao",
    customerPhone: "+919876543210",
    ...extra,
  };
  if (!("requestHash" in extra))
    base["requestHash"] = createHash("sha256").update(JSON.stringify(base)).digest("hex");
  return base;
}

type Booked = {
  bookingId: string;
  orderId: string;
  trackingToken: string;
  orderNumber: number;
  status: string;
  totalMinor: string;
  currency: string;
  localDate: string;
  slotKind: string;
  fulfillmentMode: string;
  isDuplicate: boolean;
};
async function book(token: string, body: unknown, pool: Pool = app): Promise<Booked> {
  return (await pool.query("select app_private.tiffin_book($1,$2::jsonb) b", [token, body])).rows[0]
    .b;
}
async function bookAt(token: string, body: unknown, now: string): Promise<Booked> {
  return (
    await sql<{ b: Booked }>("select app_private.tiffin_book_at($1,$2::jsonb,$3::timestamptz) b", [
      token,
      body,
      now,
    ])
  )[0]!.b;
}
const count = async (q: string, p: unknown[]) => Number((await sql<{ n: string }>(q, p))[0]!.n);
async function rowsFor(outletId: string) {
  return {
    orders: await count("select count(*) n from orders where restaurant_id=$1", [outletId]),
    bookings: await count("select count(*) n from tiffin_bookings where outlet_id=$1", [outletId]),
    outbox: await count(
      "select count(*) n from outbox_events where outlet_id=$1 and type='order.created'",
      [outletId]
    ),
  };
}

describe("tiffin_book — happy paths and snapshots", () => {
  it("books pickup: order, items, event, outbox, booking and tax snapshot with server prices", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 2);
    const body = payload(o, date, {
      lines: [
        { comboId: o.thali, addonIds: [o.extraRoti], quantity: 3 },
        { comboId: o.snack, quantity: 1 },
      ],
      quotedTotalMinor: 47000,
      notes: "  Less spicy  ",
    });
    const r = await book(o.token, body);
    expect(r).toMatchObject({
      status: "pending",
      totalMinor: "47000",
      currency: "INR",
      localDate: date,
      slotKind: "lunch",
      fulfillmentMode: "pickup",
      isDuplicate: false,
    });
    expect(r.trackingToken).toMatch(/^trk-/);
    expect(Object.keys(r).sort()).toEqual(
      [
        "bookingId",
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
    const [order] = await sql(
      `select fulfillment_mode,status,payment_status,total_minor,subtotal_minor,tax_minor,intake_source,
         business_date::text bd,customer_name,customer_phone,notes,table_id,
         (requested_fulfillment_at at time zone 'Asia/Kolkata')::text start_local,
         (expires_at at time zone 'Asia/Kolkata')::text end_local
       from orders where id=$1`,
      [r.orderId]
    );
    expect(order).toEqual({
      fulfillment_mode: "pickup",
      status: "pending",
      payment_status: "unpaid",
      total_minor: 47000,
      subtotal_minor: 47000,
      tax_minor: 0,
      intake_source: "guest_menu",
      bd: date,
      customer_name: "Asha Rao",
      customer_phone: "+919876543210",
      notes: "Less spicy",
      table_id: null,
      start_local: `${date} 12:00:00`,
      end_local: `${date} 14:00:00`,
    });
    const items = await sql(
      `select dish_id,item_name,selected_options,unit_price_minor,total_minor,quantity,notes
       from order_items where order_id=$1 order by total_minor desc`,
      [r.orderId]
    );
    expect(items).toEqual([
      {
        dish_id: o.thali,
        item_name: "Veg Thali",
        selected_options: [
          {
            groupId: "addons",
            groupName: "Add-ons",
            optionId: o.extraRoti,
            optionName: "Extra roti",
            priceMinor: 1000,
          },
        ],
        unit_price_minor: 13000,
        total_minor: 39000,
        quantity: 3,
        notes: "Dal x1, Sabzi x1, Roti x4",
      },
      {
        dish_id: o.snack,
        item_name: "Snack Box",
        selected_options: [],
        unit_price_minor: 8000,
        total_minor: 8000,
        quantity: 1,
        notes: "Samosa x2",
      },
    ]);
    expect(
      await sql(
        "select from_status,to_status,actor_type from order_status_events where order_id=$1",
        [r.orderId]
      )
    ).toEqual([{ from_status: null, to_status: "pending", actor_type: "guest" }]);
    expect(
      await sql(
        "select organization_id,type,payload from outbox_events where outlet_id=$1 and payload->>'orderId'=$2",
        [o.outletId, r.orderId]
      )
    ).toEqual([
      {
        organization_id: o.org,
        type: "order.created",
        payload: {
          orderId: r.orderId,
          orderNumber: r.orderNumber,
          totalMinor: 47000,
          currency: "INR",
        },
      },
    ]);
    const [booking] = await sql(
      `select id,organization_id,slot_id,local_date::text ld,slot_kind,meals,delivery_area_id,delivery_address,
         delivery_notes,(cutoff_at at time zone 'Asia/Kolkata')::text cutoff_local
       from tiffin_bookings where order_id=$1`,
      [r.orderId]
    );
    expect(booking).toEqual({
      id: r.bookingId,
      organization_id: o.org,
      slot_id: o.lunch,
      ld: date,
      slot_kind: "lunch",
      meals: "4",
      delivery_area_id: null,
      delivery_address: null,
      delivery_notes: null,
      cutoff_local: `${date} 10:00:00`,
    });
    expect(
      await sql(
        "select applied,tax_minor,total_minor from app_private.order_sales_tax_snapshots where order_id=$1",
        [r.orderId]
      )
    ).toEqual([{ applied: false, tax_minor: "0", total_minor: "47000" }]);
  });

  it("prices add-ons per meal: Veg Thali 12000 + extra roti 1000 x3 = 39000", async () => {
    const o = await seed();
    const r = await book(o.token, payload(o, addDays(await localToday(o.timezone), 1)));
    expect(r.totalMinor).toBe("39000");
  });

  it("books delivery with the address kept off orders and off the tracking payload", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 1);
    const r = await book(
      o.token,
      payload(o, date, {
        fulfillmentMode: "delivery",
        deliveryAreaId: o.area,
        deliveryAddress: " 12 Lotus Lane, Flat 4 ",
        deliveryNotes: "Ring twice",
      })
    );
    expect(r.fulfillmentMode).toBe("delivery");
    expect(
      await sql(
        "select delivery_area_id,delivery_address,delivery_notes from tiffin_bookings where order_id=$1",
        [r.orderId]
      )
    ).toEqual([
      {
        delivery_area_id: o.area,
        delivery_address: "12 Lotus Lane, Flat 4",
        delivery_notes: "Ring twice",
      },
    ]);
    const [order] = await sql<{ fulfillment_mode: string; notes: string | null }>(
      "select fulfillment_mode,notes from orders where id=$1",
      [r.orderId]
    );
    expect(order).toEqual({ fulfillment_mode: "delivery", notes: null });
    const tracked = (
      await app.query("select app_private.track_guest_order($1,$2,$3) t", [
        o.token,
        r.orderId,
        r.trackingToken,
      ])
    ).rows[0].t;
    expect(tracked.order).toMatchObject({
      id: r.orderId,
      status: "pending",
      fulfillmentMode: "delivery",
      totalMinor: 39000,
    });
    expect(tracked.order).not.toHaveProperty("deliveryAddress");
    const text = JSON.stringify(tracked);
    expect(text).not.toContain("Lotus Lane");
    expect(text).not.toContain("Ring twice");
    expect(text).not.toContain(o.org);
  });

  it("tracks a pickup booking through track_guest_order", async () => {
    const o = await seed();
    const r = await book(o.token, payload(o, addDays(await localToday(o.timezone), 1)));
    const tracked = (
      await app.query("select app_private.track_guest_order($1,$2,$3) t", [
        o.token,
        r.orderId,
        r.trackingToken,
      ])
    ).rows[0].t;
    expect(tracked.items).toHaveLength(1);
    expect(tracked.items[0]).toMatchObject({
      itemName: "Veg Thali",
      quantity: 3,
      totalMinor: 39000,
    });
  });
});

describe("tiffin_book — idempotency", () => {
  it("returns the stored booking for a retried key and conflicts on a different cart", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 1);
    const body = payload(o, date);
    const first = await book(o.token, body);
    const again = await book(o.token, body);
    expect(again).toEqual({ ...first, isDuplicate: true });
    await expectPg(
      book(o.token, { ...body, requestHash: "f".repeat(64) }),
      "22023",
      "Submission key reused with different cart"
    );
    expect((await rowsFor(o.outletId)).orders).toBe(1);
  });

  it("a concurrent duplicate from two connections yields one order", async () => {
    const o = await seed();
    const body = payload(o, addDays(await localToday(o.timezone), 1));
    const a = new Pool({ connectionString: process.env["DATABASE_URL"], max: 1 });
    const b = new Pool({ connectionString: process.env["DATABASE_URL"], max: 1 });
    try {
      const results = await Promise.all([book(o.token, body, a), book(o.token, body, b)]);
      expect(results.map((x) => x.isDuplicate).sort()).toEqual([false, true]);
      expect(results[0]!.orderId).toBe(results[1]!.orderId);
      expect(await rowsFor(o.outletId)).toEqual({ orders: 1, bookings: 1, outbox: 1 });
    } finally {
      await a.end();
      await b.end();
    }
  });
});

describe("tiffin_book — price, offer and input validation", () => {
  it("refuses a stale quotedTotalMinor with 40001 and creates nothing", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 1);
    await sql("update tiffin_combos set price_minor=12500 where id=$1", [o.thali]);
    await expectPg(
      book(o.token, payload(o, date)),
      "40001",
      "The menu changed; please review your booking"
    );
    expect(await rowsFor(o.outletId)).toEqual({ orders: 0, bookings: 0, outbox: 0 });
    // A quote as a JSON number is accepted as well (12500 + 1000) x 3.
    await expect(
      book(o.token, payload(o, date, { quotedTotalMinor: 40500 }))
    ).resolves.toMatchObject({ totalMinor: "40500" });
  });

  it("refuses combos not offered that date, archived combos and foreign add-ons", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 3);
    // Override: that date offers only the snack box.
    await admin(async (_db, pool) => {
      const ov = (
        await pool.query<{ id: string }>(
          "insert into tiffin_date_overrides(organization_id,outlet_id,slot_id,local_date) values($1,$2,$3,$4) returning id",
          [o.org, o.outletId, o.lunch, date]
        )
      ).rows[0]!.id;
      await pool.query(
        "insert into tiffin_date_override_combos(organization_id,outlet_id,override_id,combo_id) values($1,$2,$3,$4)",
        [o.org, o.outletId, ov, o.snack]
      );
    });
    await expectPg(
      book(o.token, payload(o, date)),
      "22023",
      "A selected meal is not offered for this date"
    );
    const snackOnly = { lines: [{ comboId: o.snack, quantity: 2 }], quotedTotalMinor: "16000" };
    await expect(book(o.token, payload(o, date, snackOnly))).resolves.toMatchObject({
      totalMinor: "16000",
    });
    await sql("update tiffin_date_overrides set closed=true where slot_id=$1 and local_date=$2", [
      o.lunch,
      date,
    ]);
    await expectPg(
      book(o.token, payload(o, date, snackOnly)),
      "22023",
      "A selected meal is not offered for this date"
    );
    const other = addDays(date, 1);
    await expectPg(
      book(
        o.token,
        payload(o, other, {
          lines: [{ comboId: o.snack, addonIds: [o.extraRoti], quantity: 1 }],
          quotedTotalMinor: "9000",
        })
      ),
      "22023",
      "A selected add-on is not available"
    );
    await sql("update tiffin_combos set archived=true where id=$1", [o.thali]);
    await expectPg(
      book(o.token, payload(o, other)),
      "22023",
      "A selected meal is not offered for this date"
    );
    // A combo of another outlet is never offered here.
    const foreign = await seed();
    await expectPg(
      book(
        o.token,
        payload(o, other, {
          lines: [{ comboId: foreign.snack, quantity: 1 }],
          quotedTotalMinor: "8000",
        })
      ),
      "22023",
      "A selected meal is not offered for this date"
    );
  });

  it("rejects a disabled slot", async () => {
    const o = await seed();
    await sql("update tiffin_slots set enabled=false where id=$1", [o.lunch]);
    await expectPg(
      book(o.token, payload(o, addDays(await localToday(o.timezone), 1))),
      "22023",
      "This meal is not available"
    );
  });

  it("rejects malformed input with 22023 'Invalid booking'", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 1);
    const line = (q: unknown, extra: Record<string, unknown> = {}) => ({
      lines: [{ comboId: o.thali, quantity: q, ...extra }],
    });
    const bad: Record<string, unknown>[] = [
      line(0),
      line(1.5),
      line(-1),
      line("1"),
      line(2147483648),
      { lines: [] },
      { lines: Array.from({ length: 101 }, () => ({ comboId: o.snack, quantity: 1 })) },
      line(1, { addonIds: [o.extraRoti, o.extraRoti] }),
      line(1, { addonIds: Array.from({ length: 21 }, (_, i) => `a${i}`) }),
      line(1, { extra: true }),
      { lines: [{ comboId: "bad id!", quantity: 1 }] },
      { unknownKey: 1 },
      { customerPhone: "9876543210" },
      { customerPhone: "+0123456789" },
      { customerName: "   " },
      { customerName: "x".repeat(81) },
      { notes: "x".repeat(501) },
      { notes: 5 },
      { localDate: "2026-02-30" },
      { slotKind: "breakfast" },
      { fulfillmentMode: "dine_in" },
      { quotedTotalMinor: "-1" },
      { quotedTotalMinor: "1.5" },
      { quotedTotalMinor: "99999999999999999999" },
      { clientSubmissionKey: "x".repeat(129) },
      { requestHash: "ABC" },
      { deliveryAddress: "Somewhere" },
    ];
    for (const extra of bad) {
      await expectPg(book(o.token, payload(o, date, extra)), "22023", "Invalid booking");
    }
    await expectPg(book(o.token, "[]"), "22023", "Invalid booking");
    expect((await rowsFor(o.outletId)).orders).toBe(0);
  });

  it("accepts 100 lines and large whole quantities; refuses totals above the integer column", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 1);
    const hundred = Array.from({ length: 100 }, () => ({ comboId: o.snack, quantity: 1 }));
    await expect(
      book(o.token, payload(o, date, { lines: hundred, quotedTotalMinor: "800000" }))
    ).resolves.toMatchObject({ totalMinor: "800000" });
    await expect(
      book(
        o.token,
        payload(o, date, {
          lines: [{ comboId: o.snack, quantity: 250000 }],
          quotedTotalMinor: "2000000000",
        })
      )
    ).resolves.toMatchObject({ totalMinor: "2000000000" });
    await expectPg(
      book(
        o.token,
        payload(o, date, {
          lines: [{ comboId: o.snack, quantity: 268436 }],
          quotedTotalMinor: "2147488000",
        })
      ),
      "22023",
      "Order total too large"
    );
    await expectPg(
      book(
        o.token,
        payload(o, date, {
          lines: [{ comboId: o.snack, quantity: 2147483647 }],
          quotedTotalMinor: "1",
        })
      ),
      "22023",
      "Order total too large"
    );
  });

  it("refuses dates outside today..today+366", async () => {
    const o = await seed();
    const today = await localToday(o.timezone);
    for (const d of [addDays(today, -1), addDays(today, 367)])
      await expectPg(
        book(o.token, payload(o, d)),
        "22023",
        "Booking date is outside the booking window"
      );
    await expect(book(o.token, payload(o, addDays(today, 366)))).resolves.toMatchObject({
      status: "pending",
    });
  });

  it("returns the same 'Menu unavailable' for unknown, revoked, unpublished and restaurant tokens", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 1);
    const restaurant = await seed({ outletType: "restaurant", modes: ["pickup"] });
    await expectPg(book(restaurant.token, payload(restaurant, date)), "22023", "Menu unavailable");
    await expectPg(book("no-such-token", payload(o, date)), "22023", "Menu unavailable");
    await sql("update restaurants set is_published=false where id=$1", [o.outletId]);
    await expectPg(book(o.token, payload(o, date)), "22023", "Menu unavailable");
  });
});

describe("tiffin_book — fulfillment and delivery", () => {
  it("requires a mode the outlet offers", async () => {
    const o = await seed({ modes: ["pickup"] });
    await expectPg(
      book(
        o.token,
        payload(o, addDays(await localToday(o.timezone), 1), {
          fulfillmentMode: "delivery",
          deliveryAreaId: o.area,
          deliveryAddress: "12 Lotus Lane",
        })
      ),
      "22023",
      "Unsupported fulfillment mode"
    );
  });

  it("requires an area and an address of the same outlet", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 1);
    const d = (extra: Record<string, unknown>) =>
      payload(o, date, { fulfillmentMode: "delivery", ...extra });
    await expectPg(
      book(o.token, d({ deliveryAddress: "12 Lotus Lane" })),
      "22023",
      "Delivery needs an area and an address"
    );
    await expectPg(
      book(o.token, d({ deliveryAreaId: o.area })),
      "22023",
      "Delivery needs an area and an address"
    );
    await expectPg(
      book(o.token, d({ deliveryAreaId: o.area, deliveryAddress: "   " })),
      "22023",
      "Delivery needs an area and an address"
    );
    await expectPg(
      book(o.token, d({ deliveryAreaId: o.area, deliveryAddress: "x".repeat(301) })),
      "22023",
      "Invalid booking"
    );
    await expectPg(
      book(
        o.token,
        d({
          deliveryAreaId: o.area,
          deliveryAddress: "12 Lotus Lane",
          deliveryNotes: "x".repeat(301),
        })
      ),
      "22023",
      "Invalid booking"
    );
    const foreign = await seed();
    await expectPg(
      book(o.token, d({ deliveryAreaId: foreign.area, deliveryAddress: "12 Lotus Lane" })),
      "22023",
      "Delivery area unavailable"
    );
    expect((await rowsFor(o.outletId)).orders).toBe(0);
  });
});

describe("tiffin_book — cutoff on the real instant (DST)", () => {
  it("Europe/London 2026-03-29: closes exactly at the cutoff instant", async () => {
    // Lunch 08:00 BST (07:00Z) with an 8 hour cutoff => 2026-03-28T23:00Z (a wall-clock
    // subtraction would wrongly give 00:00 local = 00:00Z).
    const o = await seed({
      timezone: "Europe/London",
      slot: { start: 480, end: 600, cutoff: 480 },
    });
    await expectPg(
      bookAt(o.token, payload(o, "2026-03-29"), "2026-03-28T23:00:00Z"),
      "22023",
      "Booking for this meal has closed"
    );
    const ok = await bookAt(o.token, payload(o, "2026-03-29"), "2026-03-28T22:59:00Z");
    const [b] = await sql(
      "select cutoff_at=$2::timestamptz c,(select requested_fulfillment_at=$3::timestamptz and expires_at=$4::timestamptz from orders where id=$1) o from tiffin_bookings where order_id=$1",
      [ok.orderId, "2026-03-28T23:00:00Z", "2026-03-29T07:00:00Z", "2026-03-29T09:00:00Z"]
    );
    expect(b).toEqual({ c: true, o: true });
  });

  it("America/New_York 2026-11-01: closes exactly at the cutoff instant", async () => {
    // Lunch 12:00 EST (17:00Z) with a 12 hour cutoff => 05:00Z (wall clock would give 04:00Z).
    const o = await seed({
      timezone: "America/New_York",
      slot: { start: 720, end: 840, cutoff: 720 },
    });
    await expectPg(
      bookAt(o.token, payload(o, "2026-11-01"), "2026-11-01T05:00:00Z"),
      "22023",
      "Booking for this meal has closed"
    );
    await expect(
      bookAt(o.token, payload(o, "2026-11-01"), "2026-11-01T04:59:00Z")
    ).resolves.toMatchObject({ localDate: "2026-11-01" });
  });
});

describe("tiffin_book — capacity", () => {
  it("counts meals (not add-ons or orders) and releases cancelled, rejected and expired bookings", async () => {
    const o = await seed({ slot: { capacity: 3 } });
    const date = addDays(await localToday(o.timezone), 1);
    const three = await book(o.token, payload(o, date));
    const one = { lines: [{ comboId: o.snack, quantity: 1 }], quotedTotalMinor: "8000" };
    await expectPg(book(o.token, payload(o, date, one)), "22023", "This meal is sold out");
    // Another date is a separate slot-day.
    await expect(book(o.token, payload(o, addDays(date, 1), one))).resolves.toMatchObject({
      status: "pending",
    });
    await transitionOutletOrder(o.actor, o.outletId, three.orderId, {
      targetStatus: "rejected",
      expectedVersion: 1,
      reason: "test",
    });
    const reopened = await book(o.token, payload(o, date, one));
    await expectPg(
      book(
        o.token,
        payload(o, date, { lines: [{ comboId: o.snack, quantity: 3 }], quotedTotalMinor: "24000" })
      ),
      "22023",
      "This meal is sold out"
    );
    for (const status of ["cancelled", "expired"]) {
      await sql("update orders set status=$2 where id=$1", [reopened.orderId, status]);
      await expect(
        book(
          o.token,
          payload(o, date, {
            lines: [{ comboId: o.snack, quantity: 3 }],
            quotedTotalMinor: "24000",
          })
        ).then(async (r) => {
          await sql("update orders set status='cancelled' where id=$1", [r.orderId]);
          return r;
        })
      ).resolves.toMatchObject({ status: "pending" });
    }
    for (const status of ["accepted", "preparing", "ready", "collected"]) {
      await sql("update orders set status=$2 where id=$1", [reopened.orderId, status]);
      await expectPg(
        book(
          o.token,
          payload(o, date, {
            lines: [{ comboId: o.snack, quantity: 3 }],
            quotedTotalMinor: "24000",
          })
        ),
        "22023",
        "This meal is sold out"
      );
    }
  });

  it("two connections racing for the last meal: exactly one wins", async () => {
    const o = await seed({ slot: { capacity: 1 } });
    const date = addDays(await localToday(o.timezone), 1);
    const one = { lines: [{ comboId: o.snack, quantity: 1 }], quotedTotalMinor: "8000" };
    const a = new Pool({ connectionString: process.env["DATABASE_URL"], max: 1 });
    const b = new Pool({ connectionString: process.env["DATABASE_URL"], max: 1 });
    try {
      const results = await Promise.allSettled([
        book(o.token, payload(o, date, one), a),
        book(o.token, payload(o, date, one), b),
      ]);
      expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
      const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect({ code: lost.reason.code, message: lost.reason.message }).toEqual({
        code: "22023",
        message: "This meal is sold out",
      });
      expect(await rowsFor(o.outletId)).toEqual({ orders: 1, bookings: 1, outbox: 1 });
    } finally {
      await a.end();
      await b.end();
    }
  });
});

describe("tiffin_book — lock order and the clock under the lock", () => {
  type Client = import("pg").PoolClient;
  /** Two real, separate connections: one owner (helper) and one for the booking. */
  async function withClients(
    work: (helper: Client, booker: Client, bookerPid: number) => Promise<void>,
    bookerUrl = process.env["DATABASE_URL"]
  ) {
    const hp = new Pool({ connectionString: process.env["MIGRATION_DATABASE_URL"], max: 1 });
    const bp = new Pool({ connectionString: bookerUrl, max: 1 });
    const helper = await hp.connect();
    const booker = await bp.connect();
    try {
      const pid = (await booker.query<{ pid: number }>("select pg_backend_pid() pid")).rows[0]!.pid;
      await work(helper, booker, pid);
    } finally {
      await helper.query("rollback").catch(() => undefined);
      await booker.query("rollback").catch(() => undefined);
      helper.release();
      booker.release();
      await hp.end();
      await bp.end();
    }
  }
  /** Polls pg_locks (visible to every role) until `pid` waits on an ungranted lock; bounded. */
  async function waitUntilBlocked(observer: Client, pid: number) {
    for (let i = 0; i < 500; i++) {
      const r = await observer.query("select 1 from pg_locks where pid=$1 and not granted", [pid]);
      if (r.rowCount) return;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error(`backend ${pid} never blocked`);
  }
  const settle = async (p: Promise<unknown>) => {
    try {
      return { ok: true as const, value: await p };
    } catch (e) {
      const err = e as Pg;
      return { ok: false as const, code: err.code, message: err.message };
    }
  };

  it("takes the order counter before the sales-tax lock, like guest orders and POS (no 40P01)", async () => {
    // A same-day booking: choose a zone whose local hour is before 23:00 and a 23:58 slot.
    let timezone = "Asia/Kolkata";
    const hour = Number(
      (
        await sql<{ h: string }>("select extract(hour from clock_timestamp() at time zone $1) h", [
          timezone,
        ])
      )[0]!.h
    );
    if (hour >= 23) timezone = "America/New_York";
    const o = await seed({ timezone, slot: { start: 1438, end: 1440, cutoff: 0 } });
    const today = await localToday(timezone);
    await withClients(async (helper, booker, pid) => {
      // A guest order / POS sale holds today's counter row (next_order_number) ...
      await helper.query("begin");
      await helper.query("select app_private.next_order_number($1,$2::date)", [o.outletId, today]);
      // ... while the booking for today runs and must queue on that row.
      const booking = settle(
        booker.query("select app_private.tiffin_book($1,$2::jsonb) b", [
          o.token,
          payload(o, today, {
            lines: [{ comboId: o.snack, quantity: 1 }],
            quotedTotalMinor: "8000",
          }),
        ])
      );
      await waitUntilBlocked(helper, pid);
      // ... and only then reaches the sales-tax commit (a missing order: the lock is what matters).
      const guest = await settle(
        helper.query(
          "select app_private.commit_order_sales_tax($1,'no-such-order',NULL,NULL,NULL)",
          [o.outletId]
        )
      );
      await helper.query("rollback");
      const booked = await booking;
      expect(guest).toEqual({
        ok: false,
        code: "42501",
        message: "Order unavailable for tax quote",
      });
      expect(booked).toMatchObject({ ok: true });
    });
    expect(await rowsFor(o.outletId)).toEqual({ orders: 1, bookings: 1, outbox: 1 });
  });

  it("evaluates the cutoff after waiting for the slot-day lock", async () => {
    const o = await seed({ slot: { start: 720, end: 840, cutoff: 120 } });
    const date = addDays(await localToday(o.timezone), 5);
    const cutoff = (
      await sql<{ c: string }>(
        "select to_char(((($1::date)::timestamp+interval '10 hours') at time zone $2) at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') c",
        [date, o.timezone]
      )
    )[0]!.c;
    // The injected clock starts 2 seconds before the cutoff; real time passes while it waits.
    const now = new Date(new Date(cutoff).getTime() - 2000).toISOString();
    await withClients(async (helper, booker, pid) => {
      await helper.query("begin");
      await helper.query(
        "select pg_advisory_xact_lock(hashtextextended('tiffin-slot:'||$1||':'||$2,0))",
        [o.lunch, date]
      );
      const started = Date.now();
      const booking = settle(
        booker.query("select app_private.tiffin_book_at($1,$2::jsonb,$3::timestamptz) b", [
          o.token,
          payload(o, date),
          now,
        ])
      );
      await waitUntilBlocked(helper, pid);
      // Bounded wait for the cutoff to pass in real time (relative to the injected start).
      while (Date.now() - started < 2300) await new Promise((r) => setTimeout(r, 50));
      await helper.query("commit");
      expect(await booking).toEqual({
        ok: false,
        code: "22023",
        message: "Booking for this meal has closed",
      });
    }, process.env["MIGRATION_DATABASE_URL"]);
    expect(await rowsFor(o.outletId)).toEqual({ orders: 0, bookings: 0, outbox: 0 });
  });
});

describe("tiffin_book — sales tax and entitlements fail closed", () => {
  it("refuses an outlet with live sales tax and creates nothing", async () => {
    const o = await seed();
    await sql(
      `insert into app_private.outlet_sales_tax_policies(outlet_id,organization_id,status,label,rate_bps,inclusive,
         revision,updated_by,apply_to_orders) values($1,$2,'configured','GST',500,false,1,$3,true)`,
      [o.outletId, o.org, o.actor.userId]
    );
    await expectPg(
      book(o.token, payload(o, addDays(await localToday(o.timezone), 1))),
      "22023",
      "Online booking is unavailable while sales tax is enabled for this outlet"
    );
    expect(await rowsFor(o.outletId)).toEqual({ orders: 0, bookings: 0, outbox: 0 });
    // A configured but not live policy does not block (same as guest orders).
    await sql(
      "update app_private.outlet_sales_tax_policies set apply_to_orders=false where outlet_id=$1",
      [o.outletId]
    );
    await expect(
      book(o.token, payload(o, addDays(await localToday(o.timezone), 1)))
    ).resolves.toMatchObject({ status: "pending" });
  });

  it("applies the guest-order entitlement and Free-intake rules", async () => {
    const setIntake = (enabled: boolean, cap: number) =>
      sql(
        "update app_private.plan_settings set free_intake_enabled=$1,free_intake_monthly_cap=$2",
        [enabled, cap]
      );
    try {
      await setIntake(false, 100);
      const o = await seed({ paid: false });
      const date = addDays(await localToday(o.timezone), 1);
      await expectPg(
        book(o.token, payload(o, date)),
        "42501",
        "Online ordering is not enabled for this outlet"
      );
      await setIntake(true, 1);
      const first = await book(o.token, payload(o, date));
      expect(first.status).toBe("pending");
      await expectPg(book(o.token, payload(o, date)), "42501", "Free monthly order limit reached");
      expect((await rowsFor(o.outletId)).orders).toBe(1);
    } finally {
      await setIntake(false, 100);
    }
  });
});

describe("delivery orders only through tiffin booking (trigger)", () => {
  async function publishedMenu(o: Seed) {
    const menuId = crypto.randomUUID();
    const doc = {
      name: "Guest menu",
      currency: "INR",
      categories: [
        { id: "food", name: "Food", items: [{ id: "plate", name: "Plate", priceMinor: 10000 }] },
      ],
    };
    await commandMenu(o.actor, o.outletId, menuId, {
      key: crypto.randomUUID(),
      expectedRevision: 0,
      action: "create",
      data: { document: doc },
    });
    await commandMenu(o.actor, o.outletId, menuId, {
      key: crypto.randomUUID(),
      expectedRevision: 1,
      action: "publish",
      data: {},
    });
  }
  async function guestDelivery(o: Seed, marker: boolean) {
    const fp = (
      await sql<{ fp: string }>(
        "select md5((app_private.free_menu_public($1)->'menus')::text) fp",
        [o.token]
      )
    )[0]!.fp;
    const body = {
      clientSubmissionKey: crypto.randomUUID(),
      requestHash: "b".repeat(64),
      fulfillmentMode: "delivery",
      catalogFingerprint: fp,
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      items: [
        {
          dishId: "plate",
          dishName: "Plate",
          unitPriceMinor: 10000,
          totalMinor: 10000,
          quantity: 1,
        },
      ],
      subtotalMinor: 10000,
      totalMinor: 10000,
      taxMinor: 0,
    };
    const client = await app.connect();
    try {
      await client.query("begin");
      if (marker) await client.query("select set_config('app.tiffin_booking','on',true)");
      return await client.query("select app_private.submit_guest_order($1,$2::jsonb) r", [
        o.token,
        body,
      ]);
    } finally {
      await client.query("rollback");
      client.release();
    }
  }

  it("guest checkout cannot create a delivery order even when the app sets the marker", async () => {
    const o = await seed();
    await publishedMenu(o);
    for (const marker of [false, true])
      await expectPg(
        guestDelivery(o, marker),
        "42501",
        "Delivery orders can only be created by tiffin booking"
      );
    expect((await rowsFor(o.outletId)).orders).toBe(0);
  });

  async function adminInsert(outletId: string, marker: string | null, mode = "delivery") {
    const id = `tb-${crypto.randomUUID()}`;
    await admin(async (_db, pool) => {
      const client = await pool.connect();
      try {
        await client.query("begin");
        if (marker !== null)
          await client.query("select set_config('app.tiffin_booking',$1,true)", [
            marker.replace("{id}", id),
          ]);
        await client.query(
          `insert into orders(id,restaurant_id,order_number,status,fulfillment_mode,payment_status,currency,total_minor)
           values($1,$2,9999,'pending',$3,'unpaid','INR',1000)`,
          [id, outletId, mode]
        );
        await client.query("commit");
      } catch (e) {
        await client.query("rollback");
        throw e;
      } finally {
        client.release();
      }
    });
    return id;
  }

  it("refuses admin inserts without the order-bound marker; allows it for tiffin outlets only", async () => {
    const o = await seed();
    const msg = "Delivery orders can only be created by tiffin booking";
    await expectPg(adminInsert(o.outletId, null), "42501", msg);
    await expectPg(adminInsert(o.outletId, "on"), "42501", msg);
    await expectPg(adminInsert(o.outletId, "on:someone-else"), "42501", msg);
    await expect(adminInsert(o.outletId, "on:{id}")).resolves.toMatch(/^tb-/);
    // Pickup never needs the marker.
    await expect(adminInsert(o.outletId, null, "pickup")).resolves.toMatch(/^tb-/);
    const restaurant = await seed({ outletType: "restaurant", modes: ["pickup"] });
    await expectPg(adminInsert(restaurant.outletId, "on:{id}"), "42501", msg);
    // Switching an existing order to delivery is guarded too.
    const pickup = await adminInsert(o.outletId, null, "pickup");
    await expectPg(
      sql("update orders set fulfillment_mode='delivery' where id=$1", [pickup]),
      "42501",
      msg
    );
  });

  it("the booking clears the marker after its insert", async () => {
    const o = await seed();
    const body = payload(o, addDays(await localToday(o.timezone), 1));
    const client = await app.connect();
    try {
      await client.query("begin");
      await client.query("select app_private.tiffin_book($1,$2::jsonb)", [o.token, body]);
      const v = await client.query("select current_setting('app.tiffin_booking',true) v");
      expect(v.rows[0].v).toBe("");
      await client.query("commit");
    } catch (e) {
      await client.query("rollback");
      throw e;
    } finally {
      client.release();
    }
  });
});

describe("tiffin_bookings privileges and function security", () => {
  it("is not readable or writable by the app or worker roles", async () => {
    const worker = new Pool({ connectionString: process.env["WORKER_DATABASE_URL"], max: 1 });
    try {
      for (const pool of [app, worker]) {
        await expectPg(
          pool.query("select * from tiffin_bookings"),
          "42501",
          "permission denied for table tiffin_bookings"
        );
        await expectPg(
          pool.query("insert into tiffin_bookings(organization_id) values('x')"),
          "42501",
          "permission denied for table tiffin_bookings"
        );
      }
      await expectPg(
        worker.query("select app_private.tiffin_book('x','{}'::jsonb)"),
        "42501",
        "permission denied for function tiffin_book"
      );
      await expectPg(
        app.query("select app_private.tiffin_book_at('x','{}'::jsonb,now())"),
        "42501",
        "permission denied for function tiffin_book_at"
      );
    } finally {
      await worker.end();
    }
    const [t] = await sql(
      "select relrowsecurity from pg_class where oid='public.tiffin_bookings'::regclass"
    );
    expect(t).toEqual({ relrowsecurity: true });
  });

  it("pins SECURITY DEFINER, search_path and ACLs", async () => {
    const rows = await sql<{
      sig: string;
      owner: string;
      prosecdef: boolean;
      proconfig: string[];
      acl: string[];
    }>(
      `select p.oid::regprocedure::text sig,pg_get_userbyid(p.proowner) owner,p.prosecdef,p.proconfig,
         (select array_agg(a::text) from unnest(p.proacl) a) acl
       from pg_proc p where p.oid in ('app_private.tiffin_book(text,jsonb)'::regprocedure,
         'app_private.tiffin_book_at(text,jsonb,timestamptz)'::regprocedure,
         'app_private.orders_delivery_tiffin_booking_only()'::regprocedure)`
    );
    // Collation-independent: sort rows and ACL entries in JS (code-point order), never via SQL ORDER BY.
    const byCodePoint = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
    rows.sort((x, y) => byCodePoint(x.sig, y.sig));
    for (const row of rows) row.acl.sort(byCodePoint);
    const owner = rows[0]!.owner;
    const path = ["search_path=pg_catalog, public, pg_temp"];
    expect(rows).toEqual([
      {
        sig: "app_private.orders_delivery_tiffin_booking_only()",
        owner,
        prosecdef: false,
        proconfig: path,
        acl: [`${owner}=X/${owner}`],
      },
      {
        sig: "app_private.tiffin_book(text,jsonb)",
        owner,
        prosecdef: true,
        proconfig: path,
        acl: [`${owner}=X/${owner}`, `menuminute_app=X/${owner}`].sort(byCodePoint),
      },
      {
        sig: "app_private.tiffin_book_at(text,jsonb,timestamp with time zone)",
        owner,
        prosecdef: true,
        proconfig: path,
        acl: [`${owner}=X/${owner}`],
      },
    ]);
    const src = await readFile(`src/db/migrations/${MIGRATION_TAG}.sql`, "utf8");
    expect(src).not.toMatch(/\bEXECUTE\s+(format|'|\$|[a-z_]+\s*;)/i);
    expect(src).toMatch(/-- Rollback:/);
    expect(src).toMatch(/-- Lock order/);
    expect(src).toMatch(/^SET LOCAL lock_timeout = '3s';$/m);
  });

  it("is applied once: a second migrateDatabase leaves the ledger equal to the journal", async () => {
    await migrateDatabase(process.env["MIGRATION_DATABASE_URL"]!);
    await migrateDatabase(process.env["MIGRATION_DATABASE_URL"]!);
    const journal = JSON.parse(await readFile("src/db/migrations/meta/_journal.json", "utf8")) as {
      entries: { idx: number; tag: string; when: number; version: string }[];
    };
    const at = journal.entries.findIndex((e) => e.tag === MIGRATION_TAG);
    expect(journal.entries[at]).toMatchObject({ idx: 118, tag: MIGRATION_TAG, version: "7" });
    expect(journal.entries[at]!.when).toBeGreaterThan(journal.entries[at - 1]!.when);
    const names = (
      await sql<{ name: string }>("select name from drizzle.foundation_migrations")
    ).map((r) => r.name);
    expect(names.sort()).toEqual(journal.entries.map((e) => e.tag).sort());
  });
});
