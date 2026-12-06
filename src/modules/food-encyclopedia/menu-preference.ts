import { sql } from "drizzle-orm";
import { z } from "zod";
import { withOutlet, type Actor } from "@/modules/tenancy/service";

export const atlasPreferenceSchema = z.object({
  enabled: z.boolean(),
  version: z.number().int().nonnegative(),
});
export type AtlasPreference = z.infer<typeof atlasPreferenceSchema>;

export function atlasSelfServiceEnabled() {
  return process.env["FOOD_ATLAS_MENU_SELF_SERVICE_ENABLED"] === "true";
}
export async function getAtlasPreference(actor: Actor, outlet: string) {
  return withOutlet(actor, outlet, "outlet.manage", async (tx) => {
    const response = await tx.execute<{ item: unknown }>(
      sql`select app_private.food_menu_preference_get(${outlet}) as item`
    );
    return atlasPreferenceSchema.parse(response.rows[0]?.item);
  });
}
export async function setAtlasPreference(actor: Actor, outlet: string, input: AtlasPreference) {
  const parsed = atlasPreferenceSchema.parse(input);
  if (parsed.enabled && !atlasSelfServiceEnabled()) throw new Error("Atlas rollout disabled");
  return withOutlet(actor, outlet, "outlet.manage", async (tx) => {
    const response = await tx.execute<{ version: number }>(
      sql`select app_private.food_menu_preference_set(${outlet},${parsed.version},${parsed.enabled}) as version`
    );
    if (!response.rows[0]) throw new Error("Missing preference receipt");
    return { enabled: parsed.enabled, version: response.rows[0].version };
  });
}
