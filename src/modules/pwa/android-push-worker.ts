import type { Pool } from "pg";
import { createFcmSender, parseFcmSettings } from "./fcm";

type Lease = {
  id: string;
  installationId: string;
  registrationToken: string;
  lease: string;
  kind: "order.created" | "kitchen.changed";
};

/** Optional lane; never blocks canonical order processing or the existing VAPID worker. */
export function startAndroidPushDispatcher(pool: Pool) {
  let settings: ReturnType<typeof parseFcmSettings>;
  try {
    settings = parseFcmSettings(process.env);
  } catch {
    console.error("[android-push] Invalid configuration; native alerts disabled");
    return { close: async () => {} };
  }
  if (!settings) return { close: async () => {} };
  const send = createFcmSender(settings);
  let stopping = false;
  let pending: Promise<void> | undefined;
  let nextPrune = 0;
  const tick = () => {
    if (stopping || pending) return;
    pending = (async () => {
      // Drain in bounded concurrent batches so bursts are sent before the 10-minute expiry.
      const budgetEnd = Date.now() + 30_000;
      while (!stopping && Date.now() < budgetEnd) {
        const batch: Lease[] = [];
        for (let i = 0; i < 8; i++) {
          const claimed = await pool.query<{ data: Lease | null }>(
            "select app_private.android_push_claim($1::text[]) as data",
            [settings.outletIds]
          );
          const job = claimed.rows[0]?.data;
          if (!job) break;
          batch.push(job);
        }
        if (!batch.length) break;
        await Promise.all(
          batch.map(async (job) => {
            const outcome = await send(job.registrationToken, job.installationId, job.kind, job.id);
            await pool.query("select app_private.android_push_finish($1,$2,$3)", [
              job.id,
              job.lease,
              outcome,
            ]);
          })
        );
      }
      if (Date.now() >= nextPrune) {
        await pool.query("select app_private.android_push_prune()");
        nextPrune = Date.now() + 6 * 60 * 60 * 1000;
      }
    })()
      .catch(() => console.error("[android-push] Delivery lane unavailable; retrying safely"))
      .finally(() => {
        pending = undefined;
      });
  };
  const timer = setInterval(tick, 4000);
  tick();
  return {
    async close() {
      stopping = true;
      clearInterval(timer);
      await pending;
    },
  };
}
