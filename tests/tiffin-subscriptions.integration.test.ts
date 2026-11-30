import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { afterAll } from "vitest";
import {
  addLedgerEntry,
  archiveCustomer,
  issueCustomerLink,
  readDues,
  revokeCustomerLink,
  saveCustomer,
} from "../src/modules/tiffin/customers";
import {
  listSubscriptions,
  readSubscriber,
  saveSubscription,
  setSubscription,
  skipSubscriptionDate,
  subscriberPause,
  subscriberSkip,
} from "../src/modules/tiffin/subscriptions";
import { addDays, localToday, seed, sql, type Seed } from "./helpers/tiffin-booking-seed";

const worker = new Pool({ connectionString: process.env["WORKER_DATABASE_URL"], max: 4 });
afterAll(async () => {
  await worker.end();
});
beforeEach(() => vi.stubEnv("TIFFIN_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

const phone = () => `+9197${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const dow = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

/** A subscription for Veg Thali + Extra roti x2 (26000) on one weekday, with the clock injected two days earlier. */
async function setup(
  opts: {
    paid?: boolean;
    slot?: { cutoff?: number; capacity?: number | null };
    topUp?: string;
    delivery?: boolean;
  } = {}
) {
  const o = await seed({ paid: opts.paid ?? true, slot: opts.slot });
  const D = addDays(await localToday(o.timezone), 3);
  const customerBody = {
    name: "Meera Iyer",
    phone: phone(),
    ...(opts.delivery ? { areaId: o.area, address: "4 Hill Road" } : {}),
  };
  // A Free outlet cannot create customers through the API; insert one directly to test the gates.
  const customer =
    opts.paid === false
      ? (
          await sql<{ id: string }>(
            "insert into tiffin_customers(organization_id,outlet_id,name,phone) values($1,$2,$3,$4) returning id",
            [o.org, o.outletId, customerBody.name, customerBody.phone]
          )
        )[0]!
      : await saveCustomer(o.actor, o.outletId, customerBody);
  if (opts.topUp)
    await addLedgerEntry(o.actor, o.outletId, {
      customerId: customer.id,
      kind: "top_up",
      amountMinor: opts.topUp,
      reasonCode: "upi",
      idempotencyKey: crypto.randomUUID(),
    });
  const sub =
    (opts.paid ?? true)
      ? await saveSubscription(o.actor, o.outletId, {
          customerId: customer.id,
          slotKind: "lunch",
          weekdays: [dow(D)],
          comboId: o.thali,
          addonIds: [o.extraRoti],
          quantity: 2,
          fulfillmentMode: opts.delivery ? "delivery" : "pickup",
          startDate: addDays(D, -10),
        })
      : null;
  return { o, D, customer, sub: sub! };
}
const materialize = async (o: Seed, D: string, horizon = 3, pool: "owner" | "worker" = "owner") => {
  const q =
    "select app_private.tiffin_materialize(($1::date-2)::timestamp + interval '8 hours' at time zone $2,$3) r";
  const params = [D, o.timezone, horizon, o.outletId];
  // `at time zone` binds to the interval expression only when parenthesised, so build the instant explicitly.
  const text =
    "select app_private.tiffin_materialize((((($1::date-2)::timestamp + interval '8 hours') at time zone $2)),$3,$4) r";
  void q;
  return pool === "worker"
    ? (await worker.query<{ r: Record<string, number> }>(text, params)).rows[0]!.r
    : (await sql<{ r: Record<string, number> }>(text, params))[0]!.r;
};
const balance = async (o: Seed, customerId: string) =>
  (
    await sql<{ s: string }>(
      "select coalesce(sum(amount_minor),0)::text s from tiffin_ledger_entries where outlet_id=$1 and customer_id=$2",
      [o.outletId, customerId]
    )
  )[0]!.s;
const meals = (subId: string) =>
  sql<{ status: string; local_date: string; order_id: string }>(
    "select status,local_date::text,order_id from tiffin_subscription_meals where subscription_id=$1 order by local_date",
    [subId]
  );

describe("tiffin subscription materialization", () => {
  it("books one accepted order, the booking link and the meal deduction in one go", async () => {
    const { o, D, customer, sub } = await setup({ topUp: "100000" });
    const out = await materialize(o, D);
    expect(out["booked"]).toBe(1);
    const rows = await sql<Record<string, unknown>>(
      `select o.status,o.total_minor,o.customer_name,o.customer_phone,o.fulfillment_mode,bk.customer_id,bk.subscription_id,
        bk.local_date::text d,bk.meals from tiffin_bookings bk join orders o on o.restaurant_id=bk.outlet_id and o.id=bk.order_id
       where bk.outlet_id=$1`,
      [o.outletId]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "accepted",
      total_minor: 26000,
      customer_name: "Meera Iyer",
      fulfillment_mode: "pickup",
      customer_id: customer.id,
      subscription_id: sub.id,
      d: D,
      meals: "2",
    });
    expect(await balance(o, customer.id)).toBe("74000");
    expect((await meals(sub.id)).map((m) => m.status)).toEqual(["booked"]);
    const items = await sql<{ item_name: string; quantity: number; notes: string }>(
      "select item_name,quantity,notes from order_items where order_id=$1",
      [rows[0] ? (await meals(sub.id))[0]!.order_id : ""]
    );
    expect(items[0]).toMatchObject({
      item_name: "Veg Thali",
      quantity: 2,
      notes: "Dal x1, Roti x4",
    });
  });

  it("is idempotent: a second run and concurrent runs add nothing", async () => {
    const { o, D, customer } = await setup({ topUp: "100000" });
    await Promise.all([materialize(o, D), materialize(o, D, 3, "worker"), materialize(o, D)]);
    const again = await materialize(o, D);
    expect(again["booked"] ?? 0).toBe(0);
    const n = await sql<{ n: string }>(
      "select count(*)::text n from tiffin_bookings where outlet_id=$1",
      [o.outletId]
    );
    expect(n[0]!.n).toBe("1");
    expect(await balance(o, customer.id)).toBe("74000");
  });

  it("still prepares the meal on a low balance and lists the customer as owing", async () => {
    const { o, D, customer } = await setup();
    expect((await materialize(o, D))["booked"]).toBe(1);
    expect(await balance(o, customer.id)).toBe("-26000");
    expect(await readDues(o.actor, o.outletId)).toEqual([
      expect.objectContaining({ customerId: customer.id, balanceMinor: "-26000" }),
    ]);
  });

  it("delivery meals copy the customer's area and address; a missing address books nothing", async () => {
    const { o, D } = await setup({ delivery: true });
    await materialize(o, D);
    const r = await sql<{
      delivery_address: string;
      delivery_area_id: string;
      fulfillment_mode: string;
    }>(
      `select bk.delivery_address,bk.delivery_area_id,o.fulfillment_mode from tiffin_bookings bk
       join orders o on o.restaurant_id=bk.outlet_id and o.id=bk.order_id where bk.outlet_id=$1`,
      [o.outletId]
    );
    expect(r[0]).toMatchObject({
      delivery_address: "4 Hill Road",
      delivery_area_id: o.area,
      fulfillment_mode: "delivery",
    });
    const b = await setup({ delivery: true });
    await sql("update tiffin_customers set address=null where id=$1", [b.customer.id]);
    expect((await materialize(b.o, b.D))["no_address"]).toBe(1);
    const n = await sql<{ n: string }>(
      "select count(*)::text n from tiffin_bookings where outlet_id=$1",
      [b.o.outletId]
    );
    expect(n[0]!.n).toBe("0");
  });

  it("books nothing when the slot is closed, sold out, not offered, paused, skipped or the plan lapsed", async () => {
    const closed = await setup({ slot: { cutoff: 10080 } });
    expect((await materialize(closed.o, closed.D))["closed"]).toBe(1);
    const full = await setup({ slot: { capacity: 1 } });
    expect((await materialize(full.o, full.D))["sold_out"]).toBe(1);
    const off = await setup();
    await sql(
      `insert into tiffin_date_overrides(organization_id,outlet_id,slot_id,local_date,closed) values($1,$2,$3,$4,true)`,
      [off.o.org, off.o.outletId, off.o.lunch, off.D]
    );
    expect((await materialize(off.o, off.D))["not_offered"]).toBe(1);
    const sk = await setup();
    await skipSubscriptionDate(sk.o.actor, sk.o.outletId, {
      id: sk.sub.id,
      date: sk.D,
      skip: true,
    });
    expect((await materialize(sk.o, sk.D))["skipped"]).toBe(1);
    const ps = await setup();
    await setSubscription(ps.o.actor, ps.o.outletId, { id: ps.sub.id, action: "pause" });
    expect((await materialize(ps.o, ps.D))["not_due"] ?? 0).toBe(0);
    for (const s of [closed, full, off, sk, ps]) {
      const n = await sql<{ n: string }>(
        "select count(*)::text n from tiffin_bookings where outlet_id=$1",
        [s.o.outletId]
      );
      expect(n[0]!.n).toBe("0");
    }
    // A lapsed (or never granted) Ordering plan stops materialization.
    const free = await setup({ paid: false });
    await sql(
      `insert into tiffin_subscriptions(organization_id,outlet_id,customer_id,slot_kind,weekdays,combo_id,quantity,fulfillment_mode,start_date)
       values($1,$2,$3,'lunch',$4::smallint[],$5,1,'pickup',$6)`,
      [
        free.o.org,
        free.o.outletId,
        free.customer.id,
        [dow(free.D)],
        free.o.thali,
        addDays(free.D, -5),
      ]
    );
    expect((await materialize(free.o, free.D))["not_entitled"]).toBeGreaterThan(0);
    const none = await sql<{ n: string }>(
      "select count(*)::text n from tiffin_bookings where outlet_id=$1",
      [free.o.outletId]
    );
    expect(none[0]!.n).toBe("0");
  });

  it("skipping before the cutoff cancels the order and reverses the deduction exactly once; restoring rebooks", async () => {
    const { o, D, customer, sub } = await setup({ topUp: "100000" });
    await materialize(o, D);
    await skipSubscriptionDate(o.actor, o.outletId, { id: sub.id, date: D, skip: true });
    await skipSubscriptionDate(o.actor, o.outletId, { id: sub.id, date: D, skip: true });
    expect(await balance(o, customer.id)).toBe("100000");
    const st = await sql<{ status: string }>(
      "select o.status from tiffin_bookings bk join orders o on o.restaurant_id=bk.outlet_id and o.id=bk.order_id where bk.outlet_id=$1",
      [o.outletId]
    );
    expect(st.map((x) => x.status)).toEqual(["cancelled"]);
    const rev = await sql<{ n: string }>(
      "select count(*)::text n from tiffin_ledger_entries where outlet_id=$1 and kind='reversal'",
      [o.outletId]
    );
    expect(rev[0]!.n).toBe("1");
    expect((await meals(sub.id)).map((m) => m.status)).toEqual(["skipped"]);
    expect((await materialize(o, D))["skipped"]).toBe(1);
    await skipSubscriptionDate(o.actor, o.outletId, { id: sub.id, date: D, skip: false });
    expect((await materialize(o, D))["booked"]).toBe(1);
    expect(await balance(o, customer.id)).toBe("74000");
    expect((await meals(sub.id)).map((m) => m.status)).toEqual(["booked"]);
  });

  it("refuses to skip or restore a meal after its cutoff", async () => {
    const { o, sub } = await setup({ slot: { cutoff: 10080 } });
    const tomorrow = addDays(await localToday(o.timezone), 1);
    await expect(
      skipSubscriptionDate(o.actor, o.outletId, { id: sub.id, date: tomorrow, skip: true })
    ).rejects.toThrow("This meal has closed");
    await expect(
      skipSubscriptionDate(o.actor, o.outletId, { id: sub.id, date: tomorrow, skip: false })
    ).rejects.toThrow("This meal has closed");
  });

  it("pausing releases future booked meals and stops booking; resuming books again; ending stops for good", async () => {
    const { o, D, customer, sub } = await setup({ topUp: "100000" });
    await materialize(o, D);
    await setSubscription(o.actor, o.outletId, { id: sub.id, action: "pause" });
    expect(await balance(o, customer.id)).toBe("100000");
    await materialize(o, D);
    expect((await meals(sub.id)).map((m) => m.status)).toEqual(["skipped"]);
    await setSubscription(o.actor, o.outletId, { id: sub.id, action: "resume" });
    expect((await materialize(o, D))["booked"]).toBe(1);
    await setSubscription(o.actor, o.outletId, { id: sub.id, action: "end" });
    expect(await balance(o, customer.id)).toBe("100000");
    expect((await materialize(o, D))["booked"] ?? 0).toBe(0);
    expect((await listSubscriptions(o.actor, o.outletId))[0]).toMatchObject({ status: "ended" });
  });

  it("editing a subscription releases booked future meals so they are rebooked under the new pattern", async () => {
    const { o, D, customer, sub } = await setup({ topUp: "100000" });
    await materialize(o, D);
    await saveSubscription(o.actor, o.outletId, {
      id: sub.id,
      customerId: customer.id,
      slotKind: "lunch",
      weekdays: [dow(D)],
      comboId: o.snack,
      quantity: 1,
      fulfillmentMode: "pickup",
      startDate: addDays(D, -10),
    });
    expect(await balance(o, customer.id)).toBe("100000");
    await materialize(o, D);
    expect(await balance(o, customer.id)).toBe("92000");
  });

  it("a worker restart mid-run cannot duplicate: a rolled-back run leaves nothing and the next run books once", async () => {
    const { o, D, customer, sub } = await setup({ topUp: "100000" });
    const c = await worker.connect();
    try {
      await c.query("begin");
      await c.query(
        "select app_private.tiffin_materialize((($1::date-2)::timestamp + interval '8 hours') at time zone $2,3,$3)",
        [D, o.timezone, o.outletId]
      );
      await c.query("rollback");
    } finally {
      c.release();
    }
    expect((await meals(sub.id)).length).toBe(0);
    expect(await balance(o, customer.id)).toBe("100000");
    await materialize(o, D, 3, "worker");
    await materialize(o, D, 3, "worker");
    expect(await balance(o, customer.id)).toBe("74000");
  });
});

describe("tiffin subscription authoring", () => {
  it("validates input, the combo, add-ons, customer and delivery address", async () => {
    const { o, D, customer } = await setup();
    const base = {
      customerId: customer.id,
      slotKind: "lunch",
      weekdays: [1],
      comboId: o.thali,
      quantity: 1,
      fulfillmentMode: "pickup",
      startDate: D,
    } as const;
    await expect(
      saveSubscription(o.actor, o.outletId, { ...base, weekdays: [] })
    ).rejects.toThrow();
    await expect(
      saveSubscription(o.actor, o.outletId, { ...base, weekdays: [1, 1] })
    ).rejects.toThrow();
    await expect(
      saveSubscription(o.actor, o.outletId, { ...base, weekdays: [7] })
    ).rejects.toThrow();
    await expect(saveSubscription(o.actor, o.outletId, { ...base, quantity: 0 })).rejects.toThrow();
    await expect(
      saveSubscription(o.actor, o.outletId, { ...base, endDate: addDays(D, -1) })
    ).rejects.toThrow();
    await expect(
      saveSubscription(o.actor, o.outletId, { ...base, fulfillmentMode: "delivery" })
    ).rejects.toThrow();
    await expect(
      saveSubscription(o.actor, o.outletId, { ...base, addonIds: ["nope"] })
    ).rejects.toThrow();
    await expect(
      saveSubscription(o.actor, o.outletId, { ...base, comboId: "nope" })
    ).rejects.toThrow();
    await expect(
      saveSubscription(o.actor, o.outletId, { ...base, extra: 1 } as never)
    ).rejects.toThrow();
    const other = await seed({ paid: true });
    await expect(
      saveSubscription(o.actor, o.outletId, { ...base, comboId: other.thali })
    ).rejects.toThrow();
  });

  it("needs the Ordering plan and denies other tenants", async () => {
    const free = await setup({ paid: false });
    await expect(
      saveSubscription(free.o.actor, free.o.outletId, {
        customerId: free.customer.id,
        slotKind: "lunch",
        weekdays: [1],
        comboId: free.o.thali,
        quantity: 1,
        fulfillmentMode: "pickup",
        startDate: free.D,
      })
    ).rejects.toThrow();
    const { o, sub } = await setup();
    const other = await seed({ paid: true });
    await expect(listSubscriptions(other.actor, o.outletId)).rejects.toThrow();
    await expect(
      setSubscription(other.actor, o.outletId, { id: sub.id, action: "pause" })
    ).rejects.toThrow();
    await expect(
      setSubscription(other.actor, other.outletId, { id: sub.id, action: "pause" })
    ).rejects.toThrow("Subscription not allowed");
    await expect(
      skipSubscriptionDate(other.actor, other.outletId, {
        id: sub.id,
        date: addDays(sub.startDate, 20),
        skip: true,
      })
    ).rejects.toThrow();
  });
});

describe("tiffin subscriber private link", () => {
  it("reads the subscriber's own plan and balance with no contact details and a first name only", async () => {
    const { o, D, customer, sub } = await setup({ topUp: "50000" });
    await materialize(o, D);
    const { token } = await issueCustomerLink(o.actor, o.outletId, { id: customer.id });
    const view = (await readSubscriber(token))!;
    expect(view).toMatchObject({
      firstName: "Meera",
      currency: "INR",
      balanceMinor: "24000",
      owed: false,
    });
    expect(view.subscriptions[0]).toMatchObject({
      id: sub.id,
      comboName: "Veg Thali",
      quantity: 2,
    });
    expect(view.upcoming.some((u) => u.date === D && u.state === "booked")).toBe(true);
    const text = JSON.stringify(view);
    expect(text).not.toMatch(/Iyer|\+97|organization|reason|ledger/i);
  });

  it("skips, restores and pauses through the link before the cutoff", async () => {
    const { o, D, customer, sub } = await setup({ topUp: "50000" });
    await materialize(o, D);
    const { token } = await issueCustomerLink(o.actor, o.outletId, { id: customer.id });
    expect(await subscriberSkip(token, { id: sub.id, date: D, skip: true })).toMatchObject({
      skipped: true,
    });
    expect(await balance(o, customer.id)).toBe("50000");
    expect((await readSubscriber(token))!.upcoming.find((u) => u.date === D)!.state).toBe(
      "skipped"
    );
    await subscriberSkip(token, { id: sub.id, date: D, skip: false });
    expect(await subscriberPause(token, { id: sub.id, paused: true })).toMatchObject({
      paused: true,
    });
    expect((await readSubscriber(token))!.subscriptions[0]!.paused).toBe(true);
  });

  it("refuses a skip after the cutoff", async () => {
    const { o, customer, sub } = await setup({ slot: { cutoff: 10080 } });
    const { token } = await issueCustomerLink(o.actor, o.outletId, { id: customer.id });
    await expect(
      subscriberSkip(token, {
        id: sub.id,
        date: addDays(await localToday(o.timezone), 1),
        skip: true,
      })
    ).rejects.toThrow("This meal has closed");
  });

  it("returns null for every non-match and never crosses customers", async () => {
    const { o, customer, sub } = await setup({ topUp: "50000" });
    const { token } = await issueCustomerLink(o.actor, o.outletId, { id: customer.id });
    expect(await readSubscriber("0".repeat(64))).toBeNull();
    expect(await readSubscriber("short")).toBeNull();
    const second = await saveCustomer(o.actor, o.outletId, {
      name: "Other Person",
      phone: phone(),
    });
    const t2 = await issueCustomerLink(o.actor, o.outletId, { id: second.id });
    expect(
      await subscriberSkip(t2.token, { id: sub.id, date: addDays(sub.startDate, 12), skip: true })
    ).toBeNull();
    expect(await subscriberPause(t2.token, { id: sub.id, paused: true })).toBeNull();
    expect((await readSubscriber(t2.token))!.subscriptions).toEqual([]);
    await revokeCustomerLink(o.actor, o.outletId, { id: customer.id });
    expect(await readSubscriber(token)).toBeNull();
    const t3 = await issueCustomerLink(o.actor, o.outletId, { id: customer.id });
    await archiveCustomer(o.actor, o.outletId, { id: customer.id, archived: true });
    expect(await readSubscriber(t3.token)).toBeNull();
    vi.stubEnv("TIFFIN_ENABLED", "false");
    expect(await readSubscriber(t2.token)).toBeNull();
  });
});

describe("tiffin subscription privileges", () => {
  it("materializer: worker only; subscriber and owner functions: app only; internals: nobody", async () => {
    const r = await sql<{ proc: string; app: boolean; worker: boolean; pub: boolean }>(
      `select p.proname proc,has_function_privilege('menuminute_app',p.oid,'execute') app,
        has_function_privilege('menuminute_worker',p.oid,'execute') worker,
        has_function_privilege('public',p.oid,'execute') pub
       from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='app_private' and p.proname like any
        (array['tiffin_subscri%','tiffin_materialize%','tiffin_sub\\_%','tiffin_cancel_order','tiffin_org_entitled'])`
    );
    const by = Object.fromEntries(r.map((x) => [x.proc, x]));
    expect(by["tiffin_materialize"]).toMatchObject({ app: false, worker: true, pub: false });
    for (const f of [
      "tiffin_subscription_save",
      "tiffin_subscription_set",
      "tiffin_subscription_skip",
      "tiffin_subscription_list",
      "tiffin_subscriber_read",
      "tiffin_subscriber_skip",
      "tiffin_subscriber_pause",
    ])
      expect(by[f], f).toMatchObject({ app: true, worker: false, pub: false });
    for (const f of [
      "tiffin_materialize_meal",
      "tiffin_sub_release_meal",
      "tiffin_sub_release_future",
      "tiffin_sub_skip_core",
      "tiffin_sub_pause_core",
      "tiffin_sub_cutoff",
      "tiffin_cancel_order",
      "tiffin_org_entitled",
      "tiffin_subscriber_ctx",
    ])
      expect(by[f], f).toMatchObject({ app: false, worker: false, pub: false });
    const t = await sql<{ any: boolean }>(
      `select bool_or(has_table_privilege(r,t,'select,insert,update,delete')) any from
        unnest(array['menuminute_app','menuminute_worker','public']) r,
        unnest(array['tiffin_subscriptions','tiffin_subscription_skips','tiffin_subscription_meals','tiffin_customers']) t`
    );
    expect(t[0]!.any).toBe(false);
  });
});
