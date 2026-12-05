import { z } from "zod";
import { sql } from "drizzle-orm";
import type { AdminActor } from "@/lib/admin-guard";
import { withActor } from "@/modules/tenancy/service";

const count = z.number().int().nonnegative();
const metricsSchema = z.object({
  drafts: count,
  inReview: count,
  approved: count,
  published: count,
  stale: count,
  researchCompleted: count,
  researchFailed: count,
  researchPending: count,
});
export async function getEditorialMetrics(actor: AdminActor) {
  return withActor({ userId: actor.id, sessionId: actor.sessionId }, async (tx) => {
    const result = await tx.execute<{ metrics: unknown }>(
      sql`select app_private.food_editorial_metrics() as metrics`
    );
    return metricsSchema.parse(result.rows[0]?.metrics);
  });
}
