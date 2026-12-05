import { sql } from "drizzle-orm";
import type { AdminActor } from "@/lib/admin-guard";
import { withActor } from "@/modules/tenancy/service";
import { FoodDraftSchema } from "./editorial-contracts";
import { ResearchInput } from "./research-contracts";
import { getResearchConfig } from "./research-config";

export async function enqueueResearch(actor: AdminActor, input: unknown, key: string) {
  if (!getResearchConfig()) throw new Error("Research disabled");
  const parsed = ResearchInput.parse(input);
  return withActor({ userId: actor.id, sessionId: actor.sessionId }, async (tx) => {
    const response = await tx.execute<{ id: string }>(
      sql`select app_private.food_research_enqueue(${JSON.stringify(parsed)}::jsonb,${key}) as id`
    );
    if (!response.rows[0]) throw new Error("Missing research receipt");
    return response.rows[0].id;
  });
}
export async function listResearch(actor: AdminActor) {
  return withActor({ userId: actor.id, sessionId: actor.sessionId }, async (tx) => {
    const response = await tx.execute<{
      item: { id: string; title: string; status: string; createdAt: string };
    }>(sql`select item from app_private.food_research_list()`);
    return response.rows.map((row) => row.item);
  });
}
export async function getResearchDraft(actor: AdminActor, id: string) {
  return withActor({ userId: actor.id, sessionId: actor.sessionId }, async (tx) => {
    const response = await tx.execute<{ result: unknown }>(
      sql`select app_private.food_research_result(${id}) as result`
    );
    const parsed = FoodDraftSchema.safeParse(response.rows[0]?.result);
    return parsed.success ? parsed.data : null;
  });
}
