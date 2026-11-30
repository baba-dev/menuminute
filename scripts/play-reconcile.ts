import crypto from "node:crypto";
import { env } from "../src/lib/config/env";
import { billingQuery } from "../src/modules/billing/razorpay";
import { isPlausiblePurchaseToken, reconcilePlayPurchase } from "../src/modules/billing/play";

// Run from a restricted billing-capable process, not the ordinary job worker.
// The DB lease permits overlapping invocations without selecting the same row.
async function main() {
  if (!env.PLAY_BILLING_ENABLED || env.COMMUNITY_EDITION) return;
  const deadline = Date.now() + 90_000;
  for (let i = 0; i < 20 && Date.now() < deadline; i++) {
    const { job } = await billingQuery<{ job: { token: string; lease: string } | null }>(
      "SELECT app_private.claim_play_reconciliation() AS job",
      []
    );
    if (!job) break;
    if (!isPlausiblePurchaseToken(job.token)) throw new Error("Invalid recovery lease");
    let ok = false;
    try {
      const result = await reconcilePlayPurchase({
        eventId: "sweep:" + crypto.randomUUID(),
        token: job.token,
      });
      ok = true;
      if (result.state === "conflict")
        console.warn("[play-reconcile] A verified purchase needs operator review");
    } catch {
      console.error("[play-reconcile] Provider reconciliation unavailable");
    }
    await billingQuery("SELECT app_private.finish_play_reconciliation($1,$2,$3) AS finished", [
      job.token,
      job.lease,
      ok,
    ]);
  }
}

main().then(
  () => process.exit(0),
  () => {
    console.error("[play-reconcile] Recovery sweep failed");
    process.exit(1);
  }
);
