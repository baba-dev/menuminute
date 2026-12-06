import { getPool } from "@/db";
import type { PublicProduct } from "@/modules/menu-product/service";

export function atlasMenuOptIn(
  outletId: string,
  configured = process.env["FOOD_ATLAS_MENU_OUTLETS"] ?? ""
) {
  return configured
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean)
    .includes(outletId);
}

export async function publicMenuAtlasLinks(data: PublicProduct): Promise<Record<string, string>> {
  // Explicit operator allowlist reflecting merchant approval. No links in ordering or checkout.
  if (data.outlet.orderingEnabled || data.outlet.isDemoData) return {};
  const selfService = process.env["FOOD_ATLAS_MENU_SELF_SERVICE_ENABLED"] === "true";
  const operatorOptIn = atlasMenuOptIn(data.outlet.id);
  if (!selfService && !operatorOptIn) return {};
  const dishes = data.menus
    .flatMap((menu) => menu.document.categories.flatMap((category) => category.items))
    .slice(0, 100);
  if (!dishes.length) return {};
  try {
    const preference = await getPool().query<{ enabled: boolean | null }>(
      "select app_private.food_menu_preference_public($1) as enabled",
      [data.outlet.id]
    );
    const explicit = preference.rows[0]?.enabled;
    if (explicit === false || !(operatorOptIn || (selfService && explicit === true))) return {};
    const { rows } = await getPool().query<{ name: string; slug: string }>(
      "select * from app_private.food_public_menu_matches($1::text[])",
      [dishes.map((dish) => dish.name)]
    );
    const matches = new Map(rows.map((row) => [row.name, row.slug]));
    return Object.fromEntries(
      dishes.flatMap((dish) => {
        const slug = matches.get(dish.name.trim().toLowerCase());
        return slug && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
          ? [[dish.id, "/explore/dishes/" + slug]]
          : [];
      })
    );
  } catch {
    return {};
  }
}
