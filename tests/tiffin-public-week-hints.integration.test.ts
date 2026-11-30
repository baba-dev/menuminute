import { afterAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { Pool } from "pg";
import { addDays, localToday, seed, sql, type Seed } from "./helpers/tiffin-booking-seed";
import type { PublicWeek } from "../src/modules/tiffin/service";

const app = new Pool({ connectionString: process.env["DATABASE_URL"], max: 2 });
afterAll(async () => {
  await app.end();
});

const weekAt = async (token: string, from: string | null, days: number, now?: string) =>
  (
    await sql<{ r: PublicWeek | null }>(
      "select app_private.tiffin_public_week_at($1,$2::date,$3,coalesce($4::timestamptz,now())) r",
      [token, from, days, now ?? null]
    )
  )[0]!.r!;
const lunchOf = (w: PublicWeek, date: string) =>
  w.days.find((d) => d.localDate === date)!.slots.lunch!;

function payload(o: Seed, date: string, extra: Record<string, unknown> = {}) {
  const base: Record<string, unknown> = {
    clientSubmissionKey: crypto.randomUUID(),
    localDate: date,
    slotKind: "lunch",
    fulfillmentMode: "pickup",
    lines: [{ comboId: o.snack, quantity: 1 }],
    quotedTotalMinor: "8000",
    customerName: "Asha Rao",
    customerPhone: "+919876543210",
    ...extra,
  };
  base["requestHash"] = createHash("sha256").update(JSON.stringify(base)).digest("hex");
  return base;
}
const bookAt = async (o: Seed, body: unknown, now: string) =>
  (
    await sql<{ b: { orderId: string } }>(
      "select app_private.tiffin_book_at($1,$2::jsonb,$3::timestamptz) b",
      [o.token, body, now]
    )
  )[0]!.b;

describe("tiffin_public_week booking hints (0120): fulfillment modes and areas", () => {
  it("offers pickup and delivery with the active areas, and nothing else about them", async () => {
    const o = await seed();
    const w = await weekAt(o.token, null, 1);
    expect(w.outlet.fulfillmentModes).toEqual(["pickup", "delivery"]);
    expect(w.outlet.deliveryAreas).toEqual([{ id: o.area, name: "Sector 5" }]);
  });

  it("hides delivery without an area, and never offers a mode the outlet does not have", async () => {
    const o = await seed();
    await sql("delete from tiffin_areas where outlet_id=$1", [o.outletId]);
    let w = await weekAt(o.token, null, 1);
    expect(w.outlet.fulfillmentModes).toEqual(["pickup"]);
    expect(w.outlet.deliveryAreas).toEqual([]);
    await sql(
      "insert into tiffin_areas(organization_id,outlet_id,name) values($1,$2,'Zed'),($1,$2,'alpha')",
      [o.org, o.outletId]
    );
    await sql("update restaurants set fulfillment_modes=array['dine_in','delivery'] where id=$1", [
      o.outletId,
    ]);
    w = await weekAt(o.token, null, 1);
    expect(w.outlet.fulfillmentModes).toEqual(["delivery"]);
    expect(w.outlet.deliveryAreas.map((a) => a.name)).toEqual(["alpha", "Zed"]);
    await sql("update restaurants set fulfillment_modes=array['pickup'] where id=$1", [o.outletId]);
    w = await weekAt(o.token, null, 1);
    expect(w.outlet.fulfillmentModes).toEqual(["pickup"]);
    // Areas exist but the outlet does not offer delivery: they are not exposed.
    expect(w.outlet.deliveryAreas).toEqual([]);
  });

  it("caps the area list at 100", async () => {
    const o = await seed();
    await sql(
      `insert into tiffin_areas(organization_id,outlet_id,name)
       select $1,$2,'Area '||lpad(g::text,3,'0') from generate_series(1,130) g`,
      [o.org, o.outletId]
    );
    const w = await weekAt(o.token, null, 1);
    expect(w.outlet.deliveryAreas).toHaveLength(100);
  });

  it("does not show another outlet's areas", async () => {
    const a = await seed();
    const b = await seed();
    const w = await weekAt(a.token, null, 1);
    expect(w.outlet.deliveryAreas.map((x) => x.id)).toEqual([a.area]);
    expect(JSON.stringify(w)).not.toContain(b.area);
  });
});

describe("tiffin_public_week booking hints (0120): cutoffAt equals what tiffin_book enforces", () => {
  async function boundary(timezone: string, date: string, slot: { start: number; cutoff: number }) {
    const o = await seed({
      timezone,
      slot: { start: slot.start, end: slot.start + 120, cutoff: slot.cutoff },
    });
    const cutoffAt = lunchOf(await weekAt(o.token, date, 1, `${date}T00:00:00Z`), date).cutoffAt;
    const cutoff = new Date(cutoffAt).getTime();
    expect(cutoffAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    // One second before the advertised cutoff books; at the cutoff it is refused.
    await expect(
      bookAt(o, payload(o, date), new Date(cutoff - 1000).toISOString())
    ).resolves.toMatchObject({});
    await expect(bookAt(o, payload(o, date), new Date(cutoff).toISOString())).rejects.toMatchObject(
      {
        code: "22023",
        message: "Booking for this meal has closed",
      }
    );
    return cutoffAt;
  }

  it("Asia/Kolkata", async () => {
    const date = addDays(await localToday("Asia/Kolkata"), 3);
    const at = await boundary("Asia/Kolkata", date, { start: 720, cutoff: 120 });
    expect(at).toBe(`${date}T04:30:00Z`);
  });

  it("Europe/London across the 2026-03-29 DST change (real instant, not wall clock)", async () => {
    expect(await boundary("Europe/London", "2026-03-29", { start: 480, cutoff: 480 })).toBe(
      "2026-03-28T23:00:00Z"
    );
  });

  it("America/New_York on the 2026-11-01 fall-back day", async () => {
    expect(await boundary("America/New_York", "2026-11-01", { start: 720, cutoff: 720 })).toBe(
      "2026-11-01T05:00:00Z"
    );
  });
});

describe("tiffin_public_week booking hints (0120): soldOut flips when tiffin_book would refuse", () => {
  const live = ["pending", "accepted", "preparing", "ready", "collected"];
  const gone = ["rejected", "cancelled", "expired"];

  it("is false without a capacity, however many meals are booked", async () => {
    const o = await seed();
    const date = addDays(await localToday(o.timezone), 1);
    await bookAt(
      o,
      payload(o, date, { lines: [{ comboId: o.snack, quantity: 50 }], quotedTotalMinor: "400000" }),
      new Date().toISOString()
    );
    expect(lunchOf(await weekAt(o.token, date, 1), date).soldOut).toBe(false);
  });

  it("counts live meals, releases cancelled orders and is per slot-day", async () => {
    const o = await seed({ slot: { capacity: 3 } });
    const today = await localToday(o.timezone);
    const date = addDays(today, 1);
    const now = new Date().toISOString();
    const state = async () => {
      const w = await weekAt(o.token, date, 2);
      return [lunchOf(w, date).soldOut, lunchOf(w, addDays(date, 1)).soldOut];
    };
    expect(await state()).toEqual([false, false]);
    const two = await bookAt(
      o,
      payload(o, date, { lines: [{ comboId: o.snack, quantity: 2 }], quotedTotalMinor: "16000" }),
      now
    );
    expect(await state()).toEqual([false, false]);
    const one = await bookAt(o, payload(o, date), now);
    expect(await state()).toEqual([true, false]);
    // tiffin_book refuses exactly now.
    await expect(bookAt(o, payload(o, date), now)).rejects.toMatchObject({
      message: "This meal is sold out",
    });
    for (const status of gone) {
      await sql("update orders set status=$2 where id=$1", [one.orderId, status]);
      expect(await state()).toEqual([false, false]);
    }
    for (const status of live) {
      await sql("update orders set status=$2 where id=$1", [one.orderId, status]);
      expect(await state()).toEqual([true, false]);
    }
    await sql("update orders set status='cancelled' where id in ($1,$2)", [
      one.orderId,
      two.orderId,
    ]);
    expect(await state()).toEqual([false, false]);
  });

  it("is true for capacity reached exactly by one booking", async () => {
    const o = await seed({ slot: { capacity: 2 } });
    const date = addDays(await localToday(o.timezone), 1);
    await bookAt(
      o,
      payload(o, date, { lines: [{ comboId: o.snack, quantity: 2 }], quotedTotalMinor: "16000" }),
      new Date().toISOString()
    );
    expect(lunchOf(await weekAt(o.token, date, 1), date).soldOut).toBe(true);
  });
});

describe("tiffin_public_week booking hints (0120): payload discipline", () => {
  it("exposes no counts, capacity, organization ids or customer data", async () => {
    const o = await seed({ slot: { capacity: 7 } });
    const date = addDays(await localToday(o.timezone), 1);
    await bookAt(
      o,
      payload(o, date, { customerName: "Zaphod Beeblebrox", customerPhone: "+919811122233" }),
      new Date().toISOString()
    );
    const text = JSON.stringify(await weekAt(o.token, date, 7));
    for (const secret of [
      o.org,
      "Zaphod",
      "9811122233",
      '"capacity"',
      '"meals"',
      '"used"',
      "organization",
    ])
      expect(text).not.toContain(secret);
    const slot = lunchOf(await weekAt(o.token, date, 1), date);
    expect(Object.keys(slot).sort()).toEqual(
      [
        "closed",
        "comboIds",
        "cutoffAt",
        "endMinute",
        "kind",
        "open",
        "soldOut",
        "startMinute",
      ].sort()
    );
  });

  it("keeps a 7-day window with 100 areas and 40 combos small, and still bounded by combos", async () => {
    const o = await seed();
    await sql(
      `insert into tiffin_areas(organization_id,outlet_id,name)
       select $1,$2,'Delivery area number '||lpad(g::text,3,'0') from generate_series(1,150) g`,
      [o.org, o.outletId]
    );
    const w = await weekAt(o.token, null, 7);
    const size = JSON.stringify(w).length;
    expect(w.outlet.deliveryAreas).toHaveLength(100);
    expect(size).toBeLessThan(40_000);
    const slotBytes = JSON.stringify(w.days[0]!.slots.lunch).length;
    expect(slotBytes).toBeLessThan(400);
  });

  it("answers the unknown-token case with null and leaves the grants unchanged", async () => {
    expect(
      (
        await sql<{ r: unknown }>("select app_private.tiffin_public_week_at('nope',null,1,now()) r")
      )[0]!.r
    ).toBeNull();
    const o = await seed();
    const r = await app.query("select app_private.tiffin_public_week($1,null,7) w", [o.token]);
    expect(r.rows[0].w.outlet.fulfillmentModes).toContain("pickup");
    await expect(
      app.query("select app_private.tiffin_public_week_at($1,null,7,now())", [o.token])
    ).rejects.toMatchObject({ code: "42501" });
    const [p] = await sql<{
      acl: string[];
      prosecdef: boolean;
      provolatile: string;
      proconfig: string[];
    }>(
      `select (select array_agg(a::text order by a::text) from unnest(proacl) a) acl,prosecdef,provolatile,proconfig
       from pg_proc where oid='app_private.tiffin_public_week_at(text,date,integer,timestamptz)'::regprocedure`
    );
    expect(p!.prosecdef).toBe(true);
    expect(p!.provolatile).toBe("s");
    expect(p!.proconfig).toEqual(["search_path=pg_catalog, public, pg_temp"]);
    expect(p!.acl).toHaveLength(1);
    expect(p!.acl[0]).toMatch(/^[^=]+=X\/[^=]+$/);
  });
});
