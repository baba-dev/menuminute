import { describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { Pool } from "pg";
import { admin, fixture } from "./helpers";
import { insertOrderAsBooking } from "./tiffin-delivery-seed";
import { migrateDatabase } from "../scripts/migration-runner";

const MIGRATION_TAG = "0118_tiffin_delivery_mode";

async function asApp<T>(work: (pool: Pool) => Promise<T>) {
  const pool = new Pool({ connectionString: process.env["DATABASE_URL"], max: 1 });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

/** Runs `sql` as the restricted application role with the actor/outlet session context set. */
async function asStaff<T = Record<string, unknown>>(
  actorId: string,
  outletId: string,
  sql: string,
  params: unknown[]
) {
  return asApp(async (pool) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(
        "select set_config('app.actor_id',$1,true),set_config('app.outlet_id',$2,true)",
        [actorId, outletId]
      );
      const result = await client.query(sql, params);
      await client.query("commit");
      return result.rows[0] as T;
    } catch (e) {
      await client.query("rollback");
      throw e;
    } finally {
      client.release();
    }
  });
}

/** Asserts a PostgreSQL rejection by SQLSTATE and, when given, constraint name(s). */
async function expectPg(
  work: Promise<unknown>,
  code: string,
  constraint?: string | string[],
  message?: RegExp
) {
  let error: { code?: string; constraint?: string; message?: string } | undefined;
  try {
    await work;
  } catch (e) {
    error = e as { code?: string; constraint?: string; message?: string };
  }
  expect(error, "expected the statement to be rejected").toBeDefined();
  expect(error!.code).toBe(code);
  if (constraint) expect([constraint].flat()).toContain(error!.constraint);
  if (message) expect(error!.message).toMatch(message);
}

async function setOutlet(outletId: string, outletType: string, modes: string[]) {
  await admin(async (_db, pool) => {
    await pool.query(
      "update restaurants set outlet_type=$2,fulfillment_modes=$3::text[] where id=$1",
      [outletId, outletType, modes]
    );
  });
}

async function readModes(outletId: string) {
  return admin(async (_db, pool) => {
    const r = await pool.query<{ fulfillment_modes: string[] }>(
      "select fulfillment_modes from restaurants where id=$1",
      [outletId]
    );
    return r.rows[0]!.fulfillment_modes;
  });
}

let orderSeq = 0;
/** Inserts an order (admin SQL) and returns its id. */
async function insertOrder(outletId: string, mode: string, status = "ready") {
  orderSeq += 1;
  const id = `dm-${outletId}-${mode}-${orderSeq}`;
  await admin(async (_db, pool) => {
    await insertOrderAsBooking(
      pool,
      id,
      `insert into orders(id,restaurant_id,order_number,status,fulfillment_mode,payment_status,currency,
        total_minor,tracking_token)
       values($1,$2,$3,$4,$5,'unpaid','INR',1000,$6)`,
      [id, outletId, 5000 + orderSeq, status, mode, `trk-${id}`]
    );
  });
  return id;
}

describe("0118 tiffin delivery mode — restaurant constraints", () => {
  it("pins the widened fulfillment_valid and the new delivery_only_tiffin definitions", async () => {
    await admin(async (_db, pool) => {
      const r = await pool.query<{ conname: string; def: string; convalidated: boolean }>(
        `select conname,pg_get_constraintdef(oid) def,convalidated from pg_constraint
         where conrelid='restaurants'::regclass
           and conname in ('fulfillment_valid','delivery_only_tiffin','pickup_only_types')
         order by conname`
      );
      expect(r.rows).toEqual([
        {
          conname: "delivery_only_tiffin",
          def: "CHECK (((outlet_type = 'tiffin'::text) OR (NOT ('delivery'::text = ANY (fulfillment_modes)))))",
          convalidated: true,
        },
        {
          conname: "fulfillment_valid",
          def: "CHECK (((cardinality(fulfillment_modes) > 0) AND (fulfillment_modes <@ ARRAY['dine_in'::text, 'pickup'::text, 'delivery'::text])))",
          convalidated: true,
        },
        {
          conname: "pickup_only_types",
          def: "CHECK (((outlet_type <> ALL (ARRAY['takeout'::text, 'cloud_kitchen'::text])) OR (fulfillment_modes = ARRAY['pickup'::text])))",
          convalidated: true,
        },
      ]);
    });
  });

  it("lets a tiffin outlet store pickup+delivery, delivery only, and pickup only", async () => {
    const f = await fixture();
    await setOutlet(f.outlet.id, "tiffin", ["pickup", "delivery"]);
    expect(await readModes(f.outlet.id)).toEqual(["pickup", "delivery"]);
    await setOutlet(f.outlet.id, "tiffin", ["delivery"]);
    expect(await readModes(f.outlet.id)).toEqual(["delivery"]);
    await setOutlet(f.outlet.id, "tiffin", ["pickup"]);
    expect(await readModes(f.outlet.id)).toEqual(["pickup"]);
  });

  it.each(["restaurant", "cafe", "hotel", "mixed"])(
    "rejects delivery for a %s outlet with delivery_only_tiffin",
    async (outletType) => {
      const f = await fixture();
      await setOutlet(f.outlet.id, outletType, ["dine_in"]);
      await expectPg(
        setOutlet(f.outlet.id, outletType, ["dine_in", "pickup", "delivery"]),
        "23514",
        "delivery_only_tiffin"
      );
      await expectPg(
        setOutlet(f.outlet.id, outletType, ["delivery"]),
        "23514",
        "delivery_only_tiffin"
      );
      expect(await readModes(f.outlet.id)).toEqual(["dine_in"]);
    }
  );

  it.each(["takeout", "cloud_kitchen"])(
    "rejects delivery for a %s outlet (pickup-only types stay pickup-only)",
    async (outletType) => {
      const f = await fixture();
      await setOutlet(f.outlet.id, outletType, ["pickup"]);
      await expectPg(setOutlet(f.outlet.id, outletType, ["pickup", "delivery"]), "23514", [
        "delivery_only_tiffin",
        "pickup_only_types",
      ]);
      await expectPg(setOutlet(f.outlet.id, outletType, ["delivery"]), "23514", [
        "delivery_only_tiffin",
        "pickup_only_types",
      ]);
      // Unchanged 0003 rule: a pickup-only type cannot add dine-in.
      await expectPg(
        setOutlet(f.outlet.id, outletType, ["pickup", "dine_in"]),
        "23514",
        "pickup_only_types"
      );
      expect(await readModes(f.outlet.id)).toEqual(["pickup"]);
    }
  );

  it("refuses to turn a delivering tiffin outlet into a restaurant", async () => {
    const f = await fixture();
    await setOutlet(f.outlet.id, "tiffin", ["pickup", "delivery"]);
    await expectPg(
      setOutlet(f.outlet.id, "restaurant", ["pickup", "delivery"]),
      "23514",
      "delivery_only_tiffin"
    );
  });

  it("keeps existing modes valid and still rejects unknown or empty mode lists", async () => {
    const f = await fixture();
    await setOutlet(f.outlet.id, "restaurant", ["dine_in", "pickup"]);
    expect(await readModes(f.outlet.id)).toEqual(["dine_in", "pickup"]);
    await setOutlet(f.outlet.id, "restaurant", ["pickup"]);
    await setOutlet(f.outlet.id, "cafe", ["dine_in", "pickup"]);
    await expectPg(
      setOutlet(f.outlet.id, "restaurant", ["drive_thru"]),
      "23514",
      "fulfillment_valid"
    );
    await expectPg(setOutlet(f.outlet.id, "tiffin", ["courier"]), "23514", "fulfillment_valid");
    await expectPg(setOutlet(f.outlet.id, "tiffin", []), "23514", "fulfillment_valid");
  });

  it("manage_organization outlet.update relies on the constraints: tiffin may deliver, a restaurant may not", async () => {
    const f = await fixture();
    await setOutlet(f.outlet.id, "tiffin", ["pickup"]);
    const version = async () =>
      admin(async (_db, pool) => {
        const r = await pool.query<{ version: number }>(
          "select version from organizations where id=$1",
          [f.outlet.organizationId]
        );
        return r.rows[0]!.version;
      });
    const update = async (modes: string[]) =>
      asStaff(
        f.actor.userId,
        f.outlet.id,
        "select app_private.manage_organization($1,'outlet.update',$2::jsonb,$3,$4) as result",
        [
          f.outlet.organizationId,
          JSON.stringify({ outletId: f.outlet.id, fulfillmentModes: modes }),
          crypto.randomUUID(),
          await version(),
        ]
      );
    await update(["pickup", "delivery"]);
    expect(await readModes(f.outlet.id)).toEqual(["pickup", "delivery"]);

    const r = await fixture();
    await expectPg(
      asStaff(
        r.actor.userId,
        r.outlet.id,
        "select app_private.manage_organization($1,'outlet.update',$2::jsonb,$3,$4) as result",
        [
          r.outlet.organizationId,
          JSON.stringify({ outletId: r.outlet.id, fulfillmentModes: ["dine_in", "delivery"] }),
          crypto.randomUUID(),
          await admin(async (_db, pool) => {
            const v = await pool.query<{ version: number }>(
              "select version from organizations where id=$1",
              [r.outlet.organizationId]
            );
            return v.rows[0]!.version;
          }),
        ]
      ),
      "23514",
      "delivery_only_tiffin"
    );
    expect(await readModes(r.outlet.id)).toEqual(["dine_in"]);
  });
});

describe("0118 tiffin delivery mode — orders", () => {
  it("stores an orders row with fulfillment_mode delivery for a tiffin outlet", async () => {
    const f = await fixture();
    await setOutlet(f.outlet.id, "tiffin", ["pickup", "delivery"]);
    const id = await insertOrder(f.outlet.id, "delivery", "pending");
    const mode = await admin(async (_db, pool) => {
      const r = await pool.query<{ fulfillment_mode: string }>(
        "select fulfillment_mode from orders where id=$1",
        [id]
      );
      return r.rows[0]!.fulfillment_mode;
    });
    expect(mode).toBe("delivery");
  });

  it("guest submit for a restaurant asking for delivery still fails (submit_guest_order unchanged)", async () => {
    const f = await fixture();
    await admin(async (_db, pool) => {
      await pool.query(
        "update restaurants set is_published=true,fulfillment_modes=ARRAY['dine_in','pickup'] where id=$1",
        [f.outlet.id]
      );
      await pool.query(
        `insert into entitlement_grants(id,organization_id,capability,billing_currency,starts_at,ends_at,
           operator,reason,request_key)
         values($1,$2,'ordering.new','INR',clock_timestamp()-interval '1 day',
           clock_timestamp()+interval '10 days','ops','delivery-mode test',$3)`,
        [crypto.randomUUID(), f.outlet.organizationId, crypto.randomUUID()]
      );
    });
    const before = await admin(async (_db, pool) => {
      const r = await pool.query<{ n: number }>(
        "select count(*)::int n from orders where restaurant_id=$1",
        [f.outlet.id]
      );
      return r.rows[0]!.n;
    });
    await expectPg(
      asApp((pool) =>
        pool.query("select app_private.submit_guest_order($1,$2::jsonb)", [
          f.outlet.publicId,
          JSON.stringify({
            clientSubmissionKey: crypto.randomUUID(),
            requestHash: "a".repeat(64),
            fulfillmentMode: "delivery",
            subtotalMinor: 1000,
            items: [],
          }),
        ])
      ),
      "22023",
      undefined,
      /^Unsupported fulfillment mode$/
    );
    const after = await admin(async (_db, pool) => {
      const r = await pool.query<{ n: number }>(
        "select count(*)::int n from orders where restaurant_id=$1",
        [f.outlet.id]
      );
      return r.rows[0]!.n;
    });
    expect(after).toBe(before);
  });
});

describe("0118 tiffin delivery mode — transition_order (redefined: delivery follows the pickup lifecycle)", () => {
  /** Calls transition_order as staff with the order's live version. */
  const transition = async (
    f: Awaited<ReturnType<typeof fixture>>,
    orderId: string,
    target: string
  ) => {
    const version = await admin(async (_db, pool) => {
      const r = await pool.query<{ version: number }>("select version from orders where id=$1", [
        orderId,
      ]);
      return r.rows[0]!.version;
    });
    return asStaff<{ result: Record<string, unknown> }>(
      f.actor.userId,
      f.outlet.id,
      "select app_private.transition_order($1,$2,$3,$4,null) as result",
      [f.outlet.id, orderId, target, version]
    );
  };

  it("moves a ready delivery ticket to collected and refuses served", async () => {
    const f = await fixture();
    await setOutlet(f.outlet.id, "tiffin", ["pickup", "delivery"]);
    const refused = await insertOrder(f.outlet.id, "delivery");
    await expectPg(
      transition(f, refused, "served"),
      "22023",
      undefined,
      /Invalid order transition/
    );
    const id = await insertOrder(f.outlet.id, "delivery");
    const result = await transition(f, id, "collected");
    expect(result.result).toMatchObject({
      success: true,
      previousStatus: "ready",
      currentStatus: "collected",
      version: 2,
    });
  });

  it("walks a delivery ticket through the full pickup lifecycle", async () => {
    const f = await fixture();
    await setOutlet(f.outlet.id, "tiffin", ["delivery"]);
    const id = await insertOrder(f.outlet.id, "delivery", "pending");
    await admin(async (_db, pool) => {
      await pool.query(
        "update orders set expires_at=clock_timestamp()+interval '1 hour' where id=$1",
        [id]
      );
    });
    for (const target of ["accepted", "preparing", "ready", "collected"]) {
      const r = await transition(f, id, target);
      expect(r.result).toMatchObject({ success: true, currentStatus: target });
    }
  });

  it("leaves pickup and dine-in completions exactly as before", async () => {
    const f = await fixture();
    await setOutlet(f.outlet.id, "restaurant", ["dine_in", "pickup"]);
    const pickupServed = await insertOrder(f.outlet.id, "pickup");
    await expectPg(
      transition(f, pickupServed, "served"),
      "22023",
      undefined,
      /Invalid order transition/
    );
    const dineCollected = await insertOrder(f.outlet.id, "dine_in");
    await expectPg(
      transition(f, dineCollected, "collected"),
      "22023",
      undefined,
      /Invalid order transition/
    );
    const pickup = await insertOrder(f.outlet.id, "pickup");
    expect((await transition(f, pickup, "collected")).result).toMatchObject({
      currentStatus: "collected",
    });
    const dine = await insertOrder(f.outlet.id, "dine_in");
    expect((await transition(f, dine, "served")).result).toMatchObject({
      currentStatus: "served",
    });
    const cancelled = await insertOrder(f.outlet.id, "dine_in");
    expect((await transition(f, cancelled, "cancelled")).result).toMatchObject({
      currentStatus: "cancelled",
    });
  });
});

describe("0118 tiffin delivery mode — kitchen reads", () => {
  /** A mixed fixture: one completed kitchen work unit per mode, plus the outlet owner. */
  async function kitchenFixture() {
    const f = await fixture();
    await setOutlet(f.outlet.id, "tiffin", ["pickup", "delivery"]);
    const stationId = `st-${f.outlet.id}`;
    const orders: Record<string, string> = {};
    await admin(async (_db, pool) => {
      await pool.query(
        "insert into kitchen_stations(id,outlet_id,name) values($1,$2,'Delivery line')",
        [stationId, f.outlet.id]
      );
    });
    for (const [mode, minutes] of [
      ["dine_in", 5],
      ["pickup", 15],
      ["delivery", 30],
    ] as const) {
      // dine_in rows predate the tiffin switch in real life; the check is on restaurants only.
      const id = await insertOrder(f.outlet.id, mode, "accepted");
      orders[mode] = id;
      await admin(async (_db, pool) => {
        await pool.query(
          `insert into order_items(id,order_id,restaurant_id,dish_id,item_name,unit_price_paise,total_paise)
           values($1,$2,$3,'plate','Thali',0,0)`,
          [`item-${id}`, id, f.outlet.id]
        );
        await pool.query(
          `insert into kitchen_work(id,outlet_id,order_id,order_item_id,station_id,rule_version,status,
             created_at,updated_at)
           values($1,$2,$3,$4,$5,1,'complete',now()-make_interval(mins=>$6),now())`,
          [`work-${id}`, f.outlet.id, id, `item-${id}`, stationId, minutes]
        );
      });
    }
    return { ...f, stationId, orders };
  }

  const snapshot = (f: Awaited<ReturnType<typeof fixture>>, mode: string) =>
    asStaff<{
      result: { available: boolean; totalTickets: number; summary: { work_units: number } };
    }>(
      f.actor.userId,
      f.outlet.id,
      "select app_private.reports_kitchen_snapshot($1,current_date-1,current_date+1,$2) as result",
      [f.outlet.id, mode]
    );

  it("reports_kitchen_snapshot (redefined) accepts the delivery filter and counts only delivery work", async () => {
    const f = await kitchenFixture();
    const delivery = await snapshot(f, "delivery");
    expect(delivery.result.available).toBe(true);
    expect(delivery.result.totalTickets).toBe(1);
    expect(delivery.result.summary.work_units).toBe(1);
  });

  it("reports_kitchen_snapshot keeps all/dine_in/pickup results and still rejects unknown modes", async () => {
    const f = await kitchenFixture();
    expect((await snapshot(f, "all")).result.totalTickets).toBe(3);
    expect((await snapshot(f, "dine_in")).result.totalTickets).toBe(1);
    expect((await snapshot(f, "pickup")).result.totalTickets).toBe(1);
    await expectPg(snapshot(f, "courier"), "42501", undefined, /Invalid kitchen reporting scope/);
  });

  it("kitchen_snapshot (unchanged) already carries delivery work with its mode", async () => {
    const f = await kitchenFixture();
    // Re-open the delivery work so the live board shows it.
    await admin(async (_db, pool) => {
      await pool.query("update kitchen_work set status='queued' where order_id=$1", [
        f.orders["delivery"],
      ]);
    });
    const r = await asStaff<{ result: { work: { orderId: string; fulfillmentMode: string }[] } }>(
      f.actor.userId,
      f.outlet.id,
      "select app_private.kitchen_snapshot($1) as result",
      [f.outlet.id]
    );
    const work = r.result.work.find((w) => w.orderId === f.orders["delivery"]);
    expect(work?.fulfillmentMode).toBe("delivery");
  });
});

describe("0118 tiffin delivery mode — function boundaries and ledger", () => {
  it("keeps security, search_path, owner and grants of the redefined functions", async () => {
    await admin(async (_db, pool) => {
      const r = await pool.query<{
        sig: string;
        owner: string;
        prosecdef: boolean;
        provolatile: string;
        proconfig: string[];
        acl: string[];
      }>(
        `select p.oid::regprocedure::text sig,pg_get_userbyid(p.proowner) owner,p.prosecdef,p.provolatile,
           p.proconfig,(select array_agg(a::text order by a::text) from unnest(p.proacl) a) acl
         from pg_proc p
         where p.oid in ('app_private.transition_order(text,text,text,integer,text)'::regprocedure,
                         'app_private.reports_kitchen_snapshot(text,date,date,text)'::regprocedure)
         order by 1`
      );
      const owner = r.rows[0]!.owner;
      expect(r.rows).toEqual([
        {
          sig: "app_private.reports_kitchen_snapshot(text,date,date,text)",
          owner,
          prosecdef: true,
          provolatile: "s",
          proconfig: ["search_path=pg_catalog, public, pg_temp"],
          acl: [`${owner}=X/${owner}`, `menuminute_app=X/${owner}`].sort(),
        },
        {
          sig: "app_private.transition_order(text,text,text,integer,text)",
          owner,
          prosecdef: true,
          provolatile: "v",
          proconfig: ["search_path=pg_catalog, public, pg_temp"],
          acl: [`${owner}=X/${owner}`, `menuminute_app=X/${owner}`].sort(),
        },
      ]);
    });
  });

  it("leaves the guest and POS submit paths without delivery", async () => {
    await admin(async (_db, pool) => {
      const r = await pool.query<{ sig: string; src: string }>(
        `select p.oid::regprocedure::text sig,p.prosrc src from pg_proc p
         where p.oid in ('app_private.submit_guest_order(text,jsonb)'::regprocedure,
           'app_private.submit_guest_order_before_live_tax_0107(text,jsonb)'::regprocedure,
           'app_private.pos_submit_order(text,text,text,jsonb)'::regprocedure,
           'app_private.pos_submit_order_before_live_tax_0107(text,text,text,jsonb)'::regprocedure)`
      );
      expect(r.rows).toHaveLength(4);
      for (const row of r.rows) expect(row.src).not.toContain("delivery");
      const pos = r.rows.find(
        (row) =>
          row.sig === "app_private.pos_submit_order_before_live_tax_0107(text,text,text,jsonb)"
      );
      expect(pos!.src).toContain("NOT IN ('dine_in','pickup')");
    });
  });

  it("is applied once: a second migrateDatabase leaves the ledger equal to the journal", async () => {
    await migrateDatabase(process.env["MIGRATION_DATABASE_URL"]!);
    await migrateDatabase(process.env["MIGRATION_DATABASE_URL"]!);
    await admin(async (_db, pool) => {
      const journal = JSON.parse(
        await readFile("src/db/migrations/meta/_journal.json", "utf8")
      ) as { entries: { idx: number; tag: string; when: number; version: string }[] };
      const at = journal.entries.findIndex((e) => e.tag === MIGRATION_TAG);
      expect(journal.entries[at]).toMatchObject({ idx: 117, tag: MIGRATION_TAG, version: "7" });
      expect(journal.entries[at]!.when).toBeGreaterThan(journal.entries[at - 1]!.when);
      const names = (
        await pool.query<{ name: string }>("select name from drizzle.foundation_migrations")
      ).rows.map((row) => row.name);
      expect(names.sort()).toEqual(journal.entries.map((e) => e.tag).sort());
    });
  });
});
