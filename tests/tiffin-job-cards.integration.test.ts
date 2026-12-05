import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Pool } from "pg";

const mocks = vi.hoisted(() => ({ session: null as null | { userId: string } }));
vi.mock("@/lib/auth", () => ({
  auth: async () =>
    mocks.session
      ? { user: { id: mocks.session.userId, emailVerified: true }, session: { id: "test-session" } }
      : null,
}));

import { admin, fixture } from "./helpers";
import { env } from "../src/lib/config/env";
import { readJobCard, type JobCard } from "../src/modules/tiffin/job-cards";
import { GET as jobCardGET } from "../src/app/api/tiffin/[outletId]/job-cards/route";
import { addDays, localToday, seed, sql, type Seed } from "./helpers/tiffin-booking-seed";

const app = new Pool({ connectionString: process.env["DATABASE_URL"], max: 4 });
afterAll(async () => {
  await app.end();
});
beforeEach(() => {
  vi.stubEnv("TIFFIN_ENABLED", "true");
  mocks.session = null;
});
afterEach(() => vi.unstubAllEnvs());

type Line = { comboId: string; addonIds?: string[]; quantity: number };
type Opts = {
  lines?: Line[];
  total?: number;
  mode?: "pickup" | "delivery";
  name?: string;
  phone?: string;
  address?: string;
  notes?: string;
  area?: string | null;
};
/**
 * Books through tiffin_book_at with an injected clock 8 days ago so a booking for tomorrow is accepted
 * even when the slot's cutoff (below) has already passed by the real clock.
 */
async function book(o: Seed, date: string, opts: Opts = {}) {
  const mode = opts.mode ?? "pickup";
  const body: Record<string, unknown> = {
    clientSubmissionKey: crypto.randomUUID(),
    localDate: date,
    slotKind: "lunch",
    fulfillmentMode: mode,
    lines: opts.lines ?? [{ comboId: o.thali, addonIds: [o.extraRoti], quantity: 3 }],
    quotedTotalMinor: String(opts.total ?? 39000),
    customerName: opts.name ?? "Asha Rao",
    customerPhone: opts.phone ?? "+919876543210",
  };
  if (opts.notes) body["notes"] = opts.notes;
  if (mode === "delivery") {
    body["deliveryAreaId"] = opts.area === undefined ? o.area : opts.area;
    body["deliveryAddress"] = opts.address ?? "12 Rose Lane";
  }
  body["requestHash"] = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const now = new Date(Date.now() - 8 * 86400_000).toISOString();
  const r = await sql<{ b: { orderId: string; bookingId: string } }>(
    "select app_private.tiffin_book_at($1,$2::jsonb,$3::timestamptz) b",
    [o.token, body, now]
  );
  return r[0]!.b;
}
const setStatus = (orderId: string, status: string) =>
  sql("update orders set status=$2 where id=$1", [orderId, status]);

async function member(o: Seed, roles: string[]) {
  const userId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  await admin(async (_db, pool) => {
    await pool.query("insert into users(id,name,email,email_verified) values($1,'Staff',$2,true)", [
      userId,
      `${userId}@tiffin.invalid`,
    ]);
    await pool.query(
      "insert into organization_members(id,organization_id,user_id,role,is_active) values($1,$2,$3,'member',true)",
      [memberId, o.org, userId]
    );
    await pool.query(
      "insert into outlet_grants(organization_id,member_id,outlet_id,roles) values($1,$2,$3,$4::text[])",
      [o.org, memberId, o.outletId, roles]
    );
  });
  return { userId };
}

/** A seed whose lunch cutoff (a week) has passed for tomorrow; `tomorrow` is the outlet-local date. */
async function seedPast(opts: { paid?: boolean } = {}) {
  const o = await seed({ paid: opts.paid, slot: { cutoff: 10080 } });
  const tomorrow = addDays(await localToday(o.timezone), 1);
  return { o, tomorrow };
}
const card = (o: Seed, date: string, actor = o.actor, slot = "lunch") =>
  readJobCard(actor, o.outletId, { date, slot });

describe("tiffin job card: worked example and totals", () => {
  it("sums prep for Veg Thali x3 (+Extra roti) and a second combo x1", async () => {
    const { o, tomorrow } = await seedPast();
    await book(o, tomorrow);
    await book(o, tomorrow, {
      lines: [{ comboId: o.snack, quantity: 1 }],
      total: 8000,
      name: "Ben",
    });
    const c = await card(o, tomorrow);
    expect(c.meals).toBe(4);
    expect(c.bookingCount).toBe(2);
    expect(c.truncated).toBe(false);
    expect(c.prep.combos).toEqual([
      { id: o.snack, name: "Snack Box", quantity: 1 },
      { id: o.thali, name: "Veg Thali", quantity: 3 },
    ]);
    expect(c.prep.dishes).toEqual([
      { label: "Dal", quantity: 3 },
      { label: "Roti", quantity: 12 },
      { label: "Samosa", quantity: 2 },
    ]);
    expect(c.prep.addons).toEqual([{ label: "Extra roti", quantity: 3 }]);
    expect(c.packing.map((p) => p.customerName)).toEqual(["Asha Rao", "Ben"]);
    expect(c.packing[0]!.lines).toEqual([
      {
        comboId: o.thali,
        name: "Veg Thali",
        quantity: 3,
        summary: "Dal x1, Roti x4",
        addons: ["Extra roti"],
      },
    ]);
    expect(c.slotKind).toBe("lunch");
    expect(c.date).toBe(tomorrow);
  });

  it("excludes rejected, cancelled and expired orders everywhere and counts pending", async () => {
    const { o, tomorrow } = await seedPast();
    await book(o, tomorrow, { name: "Keep" });
    const rej = await book(o, tomorrow, { name: "Rej" });
    const can = await book(o, tomorrow, { name: "Can" });
    const exp = await book(o, tomorrow, { name: "Exp", mode: "delivery" });
    await setStatus(rej.orderId, "rejected");
    await setStatus(can.orderId, "cancelled");
    await setStatus(exp.orderId, "expired");
    const c = await card(o, tomorrow);
    expect(c.meals).toBe(3);
    expect(c.bookingCount).toBe(1);
    expect(c.pendingCount).toBe(1);
    expect(c.prep.combos).toEqual([{ id: o.thali, name: "Veg Thali", quantity: 3 }]);
    expect(c.packing.map((p) => p.customerName)).toEqual(["Keep"]);
    expect(c.packing[0]!.pending).toBe(true);
    expect(c.route).toEqual([]);
    expect(JSON.stringify(c)).not.toMatch(/Rej|Can"|Exp"/);
  });

  it("flags pending vs accepted and keeps both in prep", async () => {
    const { o, tomorrow } = await seedPast();
    const a = await book(o, tomorrow, { name: "Accepted" });
    await book(o, tomorrow, { name: "Pending" });
    await setStatus(a.orderId, "accepted");
    const c = await card(o, tomorrow);
    expect(c.pendingCount).toBe(1);
    expect(c.meals).toBe(6);
    expect(c.packing.map((p) => [p.customerName, p.status, p.pending])).toEqual([
      ["Accepted", "accepted", false],
      ["Pending", "pending", true],
    ]);
  });

  it("does not mix other dates or slots", async () => {
    const { o, tomorrow } = await seedPast();
    await book(o, tomorrow);
    await book(o, addDays(tomorrow, 1));
    expect((await card(o, tomorrow)).bookingCount).toBe(1);
    await expect(card(o, tomorrow, o.actor, "dinner")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("tiffin job card: route", () => {
  it("groups by area with a No-area group last and exposes payment fields", async () => {
    const { o, tomorrow } = await seedPast();
    const zone = (
      await sql<{ id: string }>(
        "insert into tiffin_areas(organization_id,outlet_id,name) values($1,$2,'Alpha Park') returning id",
        [o.org, o.outletId]
      )
    )[0]!.id;
    await book(o, tomorrow, { mode: "delivery", name: "S5", area: o.area, address: "1 Main" });
    await book(o, tomorrow, {
      mode: "delivery",
      name: "AP",
      area: zone,
      address: "2 Main",
      notes: "x",
    });
    const gone = await book(o, tomorrow, { mode: "delivery", name: "Orphan", address: "3 Main" });
    await book(o, tomorrow, { name: "Pickup" });
    // Deleting an area leaves the booking with no area (ON DELETE SET NULL on the booking's area).
    await sql("update tiffin_bookings set delivery_area_id=null where id=$1", [gone.bookingId]);
    const paid = await book(o, tomorrow, {
      mode: "delivery",
      name: "Paid",
      area: o.area,
      address: "4 Main",
    });
    await sql("update orders set payment_status='paid' where id=$1", [paid.orderId]);
    const c = await card(o, tomorrow);
    expect(c.routeLocked).toBe(false);
    expect(c.route!.map((g) => g.areaName)).toEqual(["Alpha Park", "Sector 5", null]);
    expect(c.route![0]!.stops).toEqual([
      {
        orderNumber: expect.any(Number),
        customerName: "AP",
        customerPhone: "+919876543210",
        address: "2 Main",
        notes: null,
        amountDueMinor: "39000",
        paymentStatus: "unpaid",
      },
    ]);
    expect(
      c.route![1]!.stops.map((s) => [s.customerName, s.amountDueMinor, s.paymentStatus])
    ).toEqual([
      ["S5", "39000", "unpaid"],
      ["Paid", "0", "paid"],
    ]);
    expect(c.route![2]!.stops.map((s) => s.customerName)).toEqual(["Orphan"]);
    expect(c.route!.flatMap((g) => g.stops).some((s) => s.customerName === "Pickup")).toBe(false);
  });

  it("Free outlet gets prep and packing but a locked route", async () => {
    const { o, tomorrow } = await seedPast();
    await book(o, tomorrow, { mode: "delivery" });
    const entitled = await card(o, tomorrow);
    expect(entitled.routeLocked).toBe(false);
    expect(entitled.route).not.toBeNull();
    // The entitlement lapses (revoked): the same outlet is now Free.
    await sql(
      "update entitlement_grants set revoked_at=clock_timestamp() where organization_id=$1",
      [o.org]
    );
    const free = await card(o, tomorrow);
    expect(free.routeLocked).toBe(true);
    expect(free.routeRestricted).toBe(false);
    expect(free.route).toBeNull();
    expect(free.prep.combos).toEqual([{ id: o.thali, name: "Veg Thali", quantity: 3 }]);
    expect(free.packing).toHaveLength(1);
    expect(JSON.stringify(free)).not.toMatch(/9876543210|Rose Lane/);
  });

  it("only roles that can read orders get the route; any grant gets prep and packing", async () => {
    const { o, tomorrow } = await seedPast();
    await book(o, tomorrow, { mode: "delivery" });
    for (const role of ["service", "kitchen", "manager"]) {
      const c = await card(o, tomorrow, await member(o, [role]));
      expect(c.route).not.toBeNull();
      expect(c.routeRestricted).toBe(false);
    }
    const editor = await card(o, tomorrow, await member(o, ["menu_editor"]));
    expect(editor.route).toBeNull();
    expect(editor.routeRestricted).toBe(true);
    expect(editor.routeLocked).toBe(false);
    expect(editor.packing).toHaveLength(1);
    expect(JSON.stringify(editor)).not.toMatch(/9876543210|Rose Lane/);
  });
});

describe("tiffin job card: locked at the cutoff instant", () => {
  it("flips exactly at cutoff in the clock-injected variant and via the real clock", async () => {
    const o = await seed({ slot: { start: 720, cutoff: 120 } });
    const date = addDays(await localToday(o.timezone), 3);
    const cutoff = (
      await sql<{ c: string }>(
        "select (((($1::date)::timestamp+make_interval(mins=>720)) at time zone 'Asia/Kolkata')-make_interval(mins=>120))::text c",
        [date]
      )
    )[0]!.c;
    const at = async (offsetMicros: number) =>
      await admin(async (_db, pool) => {
        const cl = await pool.connect();
        try {
          await cl.query("begin");
          await cl.query(
            "select set_config('app.actor_id',$1,true),set_config('app.outlet_id',$2,true)",
            [o.actor.userId, o.outletId]
          );
          const r = await cl.query(
            "select app_private.tiffin_job_card_at($1,$2::date,'lunch',$3::timestamptz+make_interval(secs=>$4)) c",
            [o.outletId, date, cutoff, offsetMicros / 1e6]
          );
          await cl.query("rollback");
          return r.rows[0].c as JobCard;
        } finally {
          cl.release();
        }
      });
    const before = await at(-1);
    const exact = await at(0);
    expect(before.locked).toBe(false);
    expect(exact.locked).toBe(true);
    expect((await at(1)).locked).toBe(true);
    expect(new Date(exact.cutoffAt).getTime()).toBe(new Date(cutoff).getTime());
    // Real clock: far future unlocked, a week-long cutoff for tomorrow locked.
    expect((await card(o, addDays(date, 30))).locked).toBe(false);
    const past = await seedPast();
    expect((await card(past.o, past.tomorrow)).locked).toBe(true);
  });
});

describe("tiffin job card: authorization and validation", () => {
  it("denies cross-tenant users, non-tiffin outlets and unknown outlets", async () => {
    const { o, tomorrow } = await seedPast();
    const other = await fixture();
    await expect(card(o, tomorrow, other.actor)).rejects.toMatchObject({ statusCode: 403 });
    const rest = await fixture();
    await expect(
      readJobCard(rest.actor, rest.outlet.id, { date: tomorrow, slot: "lunch" })
    ).rejects.toMatchObject({ statusCode: 403 });
    await expect(
      readJobCard(o.actor, "does-not-exist", { date: tomorrow, slot: "lunch" })
    ).rejects.toMatchObject({ statusCode: 403 });
    // Selecting the other tenant's outlet with this actor is also denied.
    await expect(
      readJobCard(other.actor, o.outletId, { date: tomorrow, slot: "lunch" })
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("denies the function directly when the session outlet does not match", async () => {
    const { o, tomorrow } = await seedPast();
    const c = await app.connect();
    try {
      await c.query("begin");
      await c.query("select set_config('app.actor_id',$1,true)", [o.actor.userId]);
      await expect(
        c.query("select app_private.tiffin_job_card($1,$2::date,'lunch')", [o.outletId, tomorrow])
      ).rejects.toMatchObject({ code: "42501" });
      await c.query("rollback");
    } finally {
      c.release();
    }
  });

  it("validates date and slot and the flag", async () => {
    const { o } = await seedPast();
    for (const raw of [
      { date: "2026-02-30", slot: "lunch" },
      { date: "2026-2-3", slot: "lunch" },
      { date: undefined, slot: "lunch" },
      { date: "2026-03-01", slot: "brunch" },
      { date: "2026-03-01", slot: undefined },
    ])
      await expect(readJobCard(o.actor, o.outletId, raw)).rejects.toMatchObject({
        statusCode: 422,
      });
    vi.stubEnv("TIFFIN_ENABLED", "false");
    await expect(card(o, "2026-03-01")).rejects.toMatchObject({ statusCode: 404 });
  });
});

describe("tiffin job card: privileges", () => {
  it("keeps direct table access revoked for the app role", async () => {
    await expect(app.query("select 1 from tiffin_bookings limit 1")).rejects.toMatchObject({
      code: "42501",
    });
    await expect(app.query("select 1 from tiffin_slots limit 1")).rejects.toMatchObject({
      code: "42501",
    });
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
       from pg_proc p where p.oid in ('app_private.tiffin_job_card(text,date,text)'::regprocedure,
        'app_private.tiffin_job_card_at(text,date,text,timestamptz)'::regprocedure)`
    );
    const cp = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0);
    rows.sort((x, y) => cp(x.sig, y.sig));
    for (const r of rows) r.acl.sort(cp);
    const owner = rows[0]!.owner;
    const path = ["search_path=pg_catalog, public, pg_temp"];
    expect(rows).toEqual([
      {
        sig: "app_private.tiffin_job_card(text,date,text)",
        owner,
        prosecdef: true,
        proconfig: path,
        acl: [`${owner}=X/${owner}`, `menuminute_app=X/${owner}`].sort(cp),
      },
      {
        sig: "app_private.tiffin_job_card_at(text,date,text,timestamp with time zone)",
        owner,
        prosecdef: true,
        proconfig: path,
        acl: [`${owner}=X/${owner}`],
      },
    ]);
    const src = await readFile("src/db/migrations/0121_tiffin_job_cards.sql", "utf8");
    expect(src).not.toMatch(/\bEXECUTE\s+(format|'|\$|[a-z_]+\s*;)/i);
    expect(src).toMatch(/-- Rollback:/);
  });
});

describe("tiffin job card: route handler", () => {
  const origin = new URL(env.APP_URL).origin;
  const ctx = (id: string) => ({ params: Promise.resolve({ outletId: id }) });
  const get = (id: string, qs: string) =>
    jobCardGET(new Request(`${origin}/api/tiffin/${id}/job-cards${qs}`), ctx(id));

  it("401 without a session, 404 with the flag off, both no-store", async () => {
    const { o, tomorrow } = await seedPast();
    const unauth = await get(o.outletId, `?date=${tomorrow}&slot=lunch`);
    expect(unauth.status).toBe(401);
    expect(unauth.headers.get("cache-control")).toContain("no-store");
    vi.stubEnv("TIFFIN_ENABLED", "false");
    const off = await get(o.outletId, `?date=${tomorrow}&slot=lunch`);
    expect(off.status).toBe(404);
    expect(off.headers.get("cache-control")).toContain("no-store");
  });

  it("returns the card with no-store, and 422/403 shapes", async () => {
    const { o, tomorrow } = await seedPast();
    await book(o, tomorrow, { mode: "delivery" });
    mocks.session = { userId: o.actor.userId };
    const ok = await get(o.outletId, `?date=${tomorrow}&slot=lunch`);
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toContain("no-store");
    const body = (await ok.json()) as JobCard;
    expect(body.meals).toBe(3);
    expect(body.route![0]!.stops[0]!.address).toBe("12 Rose Lane");
    const bad = await get(o.outletId, "?date=2026-02-30&slot=lunch");
    expect(bad.status).toBe(422);
    expect(bad.headers.get("cache-control")).toContain("no-store");
    const missing = await get(o.outletId, "");
    expect(missing.status).toBe(422);
    mocks.session = { userId: (await fixture()).actor.userId };
    const denied = await get(o.outletId, `?date=${tomorrow}&slot=lunch`);
    expect(denied.status).toBe(403);
    expect(await denied.text()).not.toMatch(/Rose Lane|9876543210/);
  });
});

describe("tiffin job card: booked summary and stale prep", () => {
  it("returns the booked summary per packing line and flags dish totals after a combo edit", async () => {
    const { o, tomorrow } = await seedPast();
    await book(o, tomorrow);
    const before = await card(o, tomorrow);
    expect(before.prepStale).toBe(false);
    expect(before.packing[0]!.lines[0]!.summary).toBe("Dal x1, Roti x4");
    await sql(
      "update tiffin_combos set updated_at=clock_timestamp()+interval '1 minute' where id=$1",
      [o.thali]
    );
    const after = await card(o, tomorrow);
    expect(after.prepStale).toBe(true);
    // Combo counts stay the booked figures; only dish totals can drift.
    expect(after.prep.combos).toEqual(before.prep.combos);
  });
});
