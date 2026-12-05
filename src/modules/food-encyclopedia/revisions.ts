import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AdminActor } from "@/lib/admin-guard";
import { withActor } from "@/modules/tenancy/service";
import { FoodDraftSchema } from "./editorial-contracts";

const revisionSchema = z.object({
  id: z.uuid(),
  version: z.number().int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  content: FoodDraftSchema,
  approved: z.boolean(),
  createdAt: z.string(),
});

export async function getStoredRevision(actor: AdminActor, entryId: string, revisionId: string) {
  return withActor({ userId: actor.id, sessionId: actor.sessionId }, async (tx) => {
    const response = await tx.execute<{ item: unknown }>(
      sql`select app_private.food_editorial_revision(${entryId},${revisionId}) as item`
    );
    const parsed = revisionSchema.safeParse(response.rows[0]?.item);
    return parsed.success ? parsed.data : null;
  });
}
