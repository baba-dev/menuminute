import { admin, fixture } from "../helpers";
import { applyEntitlement } from "../../src/modules/billing/operator";

/** Test-only seeding for the public tiffin booking suites (real PostgreSQL, owner connection). */
export const sql = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
  admin(async (_db, pool) => (await pool.query(text, params)).rows as T[]);

async function grantOrdering(org: string) {
  await admin(async (_db, pool) => {
    await applyEntitlement(pool, {
      key: crypto.randomUUID(),
      organizationId: org,
      operator: "tiffin-booking-test",
      reason: "Tiffin booking test",
      action: "grant",
      capability: "ordering.new",
      billingCurrency: "USD",
      startsAt: new Date(Date.now() - 60000).toISOString(),
      endsAt: new Date(Date.now() + 3600000).toISOString(),
    });
  });
}

export type SlotOpts = { start?: number; end?: number; cutoff?: number; capacity?: number | null };
export type Seed = {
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

/** A published tiffin outlet with a lunch slot offering Veg Thali (+Extra roti, 12000 + 1000) and Snack Box. */
export async function seed(
  opts: { timezone?: string; paid?: boolean; slot?: SlotOpts } = {}
): Promise<Seed> {
  const timezone = opts.timezone ?? "Asia/Kolkata";
  const f = await fixture();
  const org = f.outlet.organizationId;
  const outletId = f.outlet.id;
  const s = opts.slot ?? {};
  const ids = await admin(async (_db, pool) => {
    await pool.query(
      "update restaurants set outlet_type='tiffin',is_published=true,timezone=$2,fulfillment_modes=$3::text[] where id=$1",
      [outletId, timezone, ["pickup", "delivery"]]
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

export async function localToday(timezone: string) {
  return (
    await sql<{ d: string }>("select ((clock_timestamp() at time zone $1)::date)::text d", [
      timezone,
    ])
  )[0]!.d;
}

export const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** A valid pickup booking body for the seeded outlet: 3 x (Veg Thali + Extra roti) = 39000. */
export function bookingBody(o: Seed, date: string, extra: Record<string, unknown> = {}) {
  return {
    clientSubmissionKey: crypto.randomUUID(),
    localDate: date,
    slotKind: "lunch",
    fulfillmentMode: "pickup",
    lines: [{ comboId: o.thali, addonIds: [o.extraRoti], quantity: 3 }],
    quotedTotalMinor: "39000",
    customer: { name: "Asha Rao", phone: "+919876543210" },
    ...extra,
  };
}
