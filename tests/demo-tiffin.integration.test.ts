import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { hashPassword } from "better-auth/crypto";
import { provisionDemo } from "../src/modules/demo/provision";
import { provisionDemoTiffin } from "../src/modules/demo/provision-tiffin";
import { resetDemoTiffinOutlet } from "../src/modules/demo/reset";
import { buildDemoTiffinBaseline } from "../src/modules/demo/tiffin-baseline";
import { demoPassword } from "../src/modules/demo/credential";
import { DEMO_IDS, DEMO_TIFFIN_IDS } from "../src/modules/demo/ids";
import { readJobCard } from "../src/modules/tiffin/job-cards";
import { bookTiffin } from "../src/modules/tiffin/booking";
import { clearDemoConsumerReceipts } from "./helpers/demo-receipts";

const owner = new Pool({ connectionString: process.env["MIGRATION_DATABASE_URL"]!, max: 2 });
const worker = new Pool({ connectionString: process.env["WORKER_DATABASE_URL"]!, max: 2 });
const secret = process.env["AUTH_SECRET"]!;
const o = DEMO_TIFFIN_IDS.outletId;
const org = DEMO_TIFFIN_IDS.organizationId;
const q = async <T extends Record<string, unknown>>(text: string, params: unknown[] = []) =>
  (await owner.query<T>(text, params)).rows;
const count = async (table: string, col = "outlet_id") =>
  Number(
    (await q<{ n: string }>(`select count(*)::text n from ${table} where ${col}=$1`, [o]))[0]!.n
  );

// Home Thali is offered Monday–Saturday at lunch. Pick a local date at least
// three days ahead, safely outside the previous-evening cutoff even near UTC midnight.
async function futureHomeThaliDate(): Promise<string> {
  const rows = await q<{ d: string }>(
    `select ((now() at time zone 'Asia/Kolkata')::date + offset_day)::text d
       from generate_series(3, 4) as offsets(offset_day)
      where extract(isodow from (now() at time zone 'Asia/Kolkata')::date + offset_day) <> 7
      order by offset_day limit 1`
  );
  return rows[0]!.d;
}

beforeAll(async () => {
  const c = await owner.connect();
  try {
    await clearDemoConsumerReceipts(c);
    await provisionDemo(c, await hashPassword(demoPassword(secret)));
    await provisionDemoTiffin(c);
  } finally {
    c.release();
  }
}, 90000);
beforeEach(() => vi.stubEnv("TIFFIN_ENABLED", "true"));
afterAll(async () => {
  vi.unstubAllEnvs();
  await owner.end();
  await worker.end();
});

describe("public Tiffin demo outlet", () => {
  it("is a separate flagged tenant owned by the shared demo owner, with Ordering only", async () => {
    const r = (
      await q<Record<string, unknown>>(
        "select id,organization_id,public_id,outlet_type,is_demo_data,is_published,fulfillment_modes from restaurants where id=$1",
        [o]
      )
    )[0]!;
    expect(r).toMatchObject({
      organization_id: org,
      public_id: DEMO_TIFFIN_IDS.publicId,
      outlet_type: "tiffin",
      is_demo_data: true,
      is_published: true,
      fulfillment_modes: ["pickup", "delivery"],
    });
    expect(org).not.toBe(DEMO_IDS.organizationId);
    const members = await q<{ user_id: string; role: string }>(
      "select user_id,role from organization_members where organization_id=$1",
      [org]
    );
    expect(members).toEqual([{ user_id: DEMO_IDS.userId, role: "owner" }]);
    const caps = await q<{ capability: string }>(
      "select capability from entitlement_grants where organization_id=$1 and revoked_at is null order by 1",
      [org]
    );
    expect(caps.map((x) => x.capability)).toEqual(["ordering.new"]);
  });

  it("provisioning is idempotent and re-grants nothing", async () => {
    const c = await owner.connect();
    try {
      await provisionDemoTiffin(c);
    } finally {
      c.release();
    }
    const grants = await q("select 1 from entitlement_grants where organization_id=$1", [org]);
    expect(grants).toHaveLength(1);
  });

  it("restores the baseline menu, areas and sample bookings, and removes visitor state", async () => {
    const baseline = buildDemoTiffinBaseline();
    const first = await resetDemoTiffinOutlet(worker);
    expect(first).toMatchObject({ seededBookings: baseline.bookings.length });
    expect(await count("tiffin_slots")).toBe(2);
    expect(await count("tiffin_combos")).toBe(4);
    expect(await count("tiffin_areas")).toBe(3);
    expect(await count("tiffin_week_menus")).toBe(13);
    expect(await count("tiffin_bookings")).toBe(baseline.bookings.length);
    expect(await count("orders", "restaurant_id")).toBe(baseline.bookings.length);

    // A visitor edits the menu, adds an override and a share link, books, and renames the outlet.
    await owner.query(
      "update tiffin_combos set name='Vandalised',price_minor=1 where outlet_id=$1 and id=$2",
      [o, baseline.combos[0].id]
    );
    await owner.query("update restaurants set name='Hacked kitchen' where id=$1", [o]);
    const slot = (
      await q<{ id: string }>("select id from tiffin_slots where outlet_id=$1 and kind='lunch'", [
        o,
      ])
    )[0]!;
    await owner.query(
      "insert into tiffin_date_overrides(organization_id,outlet_id,slot_id,local_date,closed) values($1,$2,$3,current_date+20,true)",
      [org, o, slot.id]
    );
    await owner.query(
      `insert into tiffin_share_links(organization_id,outlet_id,slot_id,local_date,view,token_hash,expires_at)
       values($1,$2,$3,current_date+20,'prep',repeat('a',64),now()+interval '30 days')`,
      [org, o, slot.id]
    );
    // The vandalised price is 1 minor unit, so a visitor booking at that price goes through the real path.
    // Book the exact combo we repriced, not whichever seeded booking is farthest away.
    const date = await futureHomeThaliDate();
    const visitor = await bookTiffin(DEMO_TIFFIN_IDS.publicId, {
      clientSubmissionKey: crypto.randomUUID(),
      localDate: date,
      slotKind: "lunch",
      fulfillmentMode: "pickup",
      lines: [{ comboId: baseline.combos[0].id, quantity: 1 }],
      quotedTotalMinor: "1",
      customer: { name: "Visitor", phone: "+919800000999" },
    });
    expect(visitor.orderId).toBeTruthy();
    expect(await count("tiffin_bookings")).toBe(baseline.bookings.length + 1);

    await resetDemoTiffinOutlet(worker);
    const combo = (
      await q<{ name: string; price_minor: string }>(
        "select name,price_minor::text from tiffin_combos where id=$1",
        [baseline.combos[0].id]
      )
    )[0]!;
    expect(combo).toEqual({ name: "Home Thali", price_minor: "14000" });
    expect(
      (await q<{ name: string }>("select name from restaurants where id=$1", [o]))[0]!.name
    ).toBe("Annapurna Home Kitchen");
    expect(await count("tiffin_date_overrides")).toBe(0);
    expect(await count("tiffin_share_links")).toBe(0);
    expect(await count("tiffin_bookings")).toBe(baseline.bookings.length);
    expect(await count("orders", "restaurant_id")).toBe(baseline.bookings.length);
    expect(await count("tiffin_ledger_entries")).toBe(0);
  });

  it("seeds a usable job card, including the delivery route, for the Ordering-entitled demo owner", async () => {
    await resetDemoTiffinOutlet(worker);
    const rows = await q<{ d: string; k: string }>(
      "select local_date::text d,slot_kind k,count(*) from tiffin_bookings where outlet_id=$1 group by 1,2 order by count(*) desc limit 1",
      [o]
    );
    const card = await readJobCard({ userId: DEMO_IDS.userId, sessionId: "demo-test" }, o, {
      date: rows[0]!.d,
      slot: rows[0]!.k,
    });
    expect(card.meals).toBeGreaterThan(0);
    expect(card.prep.combos.length).toBeGreaterThan(0);
    expect(card.routeLocked).toBe(false);
    expect(card.packing.length).toBeGreaterThan(0);
    // Untouched sample data must not warn that a combo was edited after it was booked (migration 0131).
    expect(card.prepStale).toBe(false);
    // Every sample customer is made-up: reserved test-style numbers only.
    const phones = await q<{ customer_phone: string }>(
      "select customer_phone from orders where restaurant_id=$1",
      [o]
    );
    for (const p of phones) expect(p.customer_phone).toMatch(/^\+9198000001\d\d$/);
  });

  it("books through the real public path and the next reset removes the booking", async () => {
    await resetDemoTiffinOutlet(worker);
    const baseline = buildDemoTiffinBaseline();
    const day = await futureHomeThaliDate();
    const before = await count("tiffin_bookings");
    const combo = baseline.combos[0];
    const result = await bookTiffin(DEMO_TIFFIN_IDS.publicId, {
      clientSubmissionKey: crypto.randomUUID(),
      localDate: day,
      slotKind: "lunch",
      fulfillmentMode: "pickup",
      lines: [{ comboId: combo.id, quantity: 1 }],
      quotedTotalMinor: String(combo.priceMinor),
      customer: { name: "Demo Visitor", phone: "+919800000998" },
    });
    expect(result.orderId).toBeTruthy();
    expect(await count("tiffin_bookings")).toBe(before + 1);
    await resetDemoTiffinOutlet(worker);
    expect(await count("tiffin_bookings")).toBe(baseline.bookings.length);
    const left = await q(
      "select 1 from orders where restaurant_id=$1 and customer_phone='+919800000998'",
      [o]
    );
    expect(left).toHaveLength(0);
  });

  it("never touches the restaurant demo or other tenants", async () => {
    const before = await q<{ n: string }>(
      "select count(*)::text n from orders where restaurant_id=$1",
      [DEMO_IDS.outletId]
    );
    await resetDemoTiffinOutlet(worker);
    const after = await q<{ n: string }>(
      "select count(*)::text n from orders where restaurant_id=$1",
      [DEMO_IDS.outletId]
    );
    expect(after[0]!.n).toBe(before[0]!.n);
    const names = await q<{ name: string }>("select name from restaurants where id=$1", [
      DEMO_IDS.outletId,
    ]);
    expect(names[0]!.name).toBe("Spice Route Kitchen");
  });

  it("fails loudly instead of deleting if the demo ever holds customers or ledger rows", async () => {
    await owner.query(
      "insert into tiffin_customers(id,organization_id,outlet_id,name,phone) values('demo-intruder',$1,$2,'Intruder','+919800000990')",
      [org, o]
    );
    await expect(resetDemoTiffinOutlet(worker)).rejects.toThrow(/must not hold customers/);
    await owner.query("delete from tiffin_customers where id='demo-intruder'");
    await expect(resetDemoTiffinOutlet(worker)).resolves.toBeTruthy();
  });

  it("is executable by the worker only, and provisioning by the migration owner only", async () => {
    const acl = await q<{
      proc: string;
      app: boolean;
      worker: boolean;
      billing: boolean;
      pub: boolean;
    }>(
      `select p.proname proc,has_function_privilege('menuminute_app',p.oid,'execute') app,
        has_function_privilege('menuminute_worker',p.oid,'execute') worker,
        has_function_privilege('menuminute_billing',p.oid,'execute') billing,
        has_function_privilege('public',p.oid,'execute') pub
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='app_private' and p.proname in ('reset_demo_tiffin_outlet','provision_demo_tiffin')`
    );
    const by = Object.fromEntries(acl.map((x) => [x.proc, x]));
    expect(by["reset_demo_tiffin_outlet"]).toMatchObject({
      app: false,
      worker: true,
      billing: false,
      pub: false,
    });
    expect(by["provision_demo_tiffin"]).toMatchObject({
      app: false,
      worker: false,
      billing: false,
      pub: false,
    });
  });

  it("treats a not-yet-provisioned outlet as nothing to do, but surfaces real failures", async () => {
    const notProvisioned = {
      connect: async () => ({
        query: async (text: string) => {
          if (/reset_demo_tiffin_outlet/.test(text))
            throw new Error("Demo tiffin outlet is not provisioned");
          return { rows: [] };
        },
        release: () => undefined,
      }),
    };
    await expect(resetDemoTiffinOutlet(notProvisioned as never)).resolves.toBeNull();
    const broken = {
      connect: async () => ({
        query: async (text: string) => {
          if (/reset_demo_tiffin_outlet/.test(text)) throw new Error("boom");
          return { rows: [] };
        },
        release: () => undefined,
      }),
    };
    await expect(resetDemoTiffinOutlet(broken as never)).rejects.toThrow("boom");
  });
});
