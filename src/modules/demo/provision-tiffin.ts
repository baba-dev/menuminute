import type { PoolClient } from "pg";
import { generateMenuQrCode } from "@/modules/qr/service";
import { DEMO_IDS, DEMO_TIFFIN_IDS } from "./ids";
import { buildDemoTiffinBaseline } from "./tiffin-baseline";

/**
 * Idempotent. Needs the migration-owner connection; call only from operator scripts and tests.
 * Creates the fixed Tiffin demo tenant (organization, outlet, QR) for the shared demo owner, grants it
 * Ordering, then restores the baseline. The demo-owner user must already exist (provisionDemo creates it).
 */
export async function provisionDemoTiffin(c: PoolClient): Promise<Record<string, number>> {
  const qr = await generateMenuQrCode(DEMO_TIFFIN_IDS.publicId);
  await c.query("begin");
  try {
    await c.query("select pg_advisory_xact_lock(60312104)");
    const owner = await c.query("select 1 from users where id=$1 and is_demo_data", [
      DEMO_IDS.userId,
    ]);
    if (owner.rowCount !== 1)
      throw new Error("Provision the public demo first (it creates the shared demo owner)");
    await c.query("select set_config('app.actor_id',$1,true)", [DEMO_IDS.userId]);
    await c.query("select app_private.provision_organization($1,$2,$3::jsonb)", [
      DEMO_TIFFIN_IDS.outletId,
      DEMO_TIFFIN_IDS.publicId,
      JSON.stringify({
        name: "Annapurna Home Kitchen",
        country: "IN",
        currency: "INR",
        timezone: "Asia/Kolkata",
        outletType: "tiffin",
        fulfillmentModes: ["pickup", "delivery"],
        svgData: qr.svgData,
      }),
    ]);
    await c.query(
      "update restaurants set is_demo_data=true,is_published=true,city='Bengaluru' where id=$1",
      [DEMO_TIFFIN_IDS.outletId]
    );
    await c.query("select app_private.provision_demo_tiffin()");
    await c.query("commit");
  } catch (e) {
    await c.query("rollback").catch(() => undefined);
    throw e;
  }
  const { rows } = await c.query("select app_private.reset_demo_tiffin_outlet($1::jsonb) as s", [
    JSON.stringify(buildDemoTiffinBaseline()),
  ]);
  return rows[0].s;
}
