// Provisions (idempotently) the fixed public Tiffin demo tenant, then restores it to baseline (ADR 033).
// Operator-run with the isolated migration-owner URL after a verified backup; never web/worker credentials,
// never CI. Requires the public demo to be provisioned first (it creates the shared demo owner) and the
// documented production demo exception: ALLOW_DEMO_PROVISION=true. See docs/demo.md.
import { Pool } from "pg";
import { provisionDemoTiffin } from "../src/modules/demo/provision-tiffin";

if (process.env["ALLOW_DEMO_PROVISION"] !== "true")
  throw new Error("Demo provisioning requires explicit ALLOW_DEMO_PROVISION=true");
const url = process.env["MIGRATION_DATABASE_URL"];
if (!url) throw new Error("Explicit migration connection required");
const pool = new Pool({ connectionString: url, max: 1 });

async function main() {
  const c = await pool.connect();
  try {
    console.warn("Tiffin demo provisioned", await provisionDemoTiffin(c));
  } finally {
    c.release();
    await pool.end();
  }
}
main().catch((e) => {
  console.error("Tiffin demo provisioning failed:", e instanceof Error ? e.message : "unknown");
  process.exitCode = 1;
});
