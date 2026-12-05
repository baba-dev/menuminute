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
  if (data.outlet.orderingEnabled || !atlasMenuOptIn(data.outlet.id)) return {};
  const dishes = data.menus
    .flatMap((menu) => menu.document.categories.flatMap((category) => category.items))
    .slice(0, 100);
  if (!dishes.length) return {};
  try {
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
