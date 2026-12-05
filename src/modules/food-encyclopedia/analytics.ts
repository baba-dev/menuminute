import { getPool } from "@/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withActor, type Actor } from "@/modules/tenancy/service";
import type { FoodKind } from "./contracts";

export function atlasAnalyticsEnabled() {
  return process.env["FOOD_ATLAS_ANALYTICS_ENABLED"] === "true";
}

export async function countAtlasEvent(
  event: "article_view" | "signup_click",
  kind: FoodKind,
  slug: string
) {
  if (!atlasAnalyticsEnabled()) return;
  await getPool().query("select app_private.food_atlas_count($1,$2,$3)", [event, kind, slug]);
}

export async function recordAtlasAccount(actor: Actor) {
  if (!atlasAnalyticsEnabled() || !actor.sessionId) return;
  await withActor(actor, (tx) => tx.execute(sql`select app_private.food_atlas_new_account()`));
}

const counts = z.object({
  views: z.number().nonnegative(),
  clicks: z.number().nonnegative(),
  accounts: z.number().nonnegative(),
});
export async function getAtlasAnalytics(actor: Actor) {
  return withActor(actor, async (tx) => {
    const response = await tx.execute<{ item: unknown }>(
      sql`select app_private.food_atlas_analytics() as item`
    );
    return counts.parse(response.rows[0]?.item);
  });
}
