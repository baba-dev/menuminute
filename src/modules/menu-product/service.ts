import { cache } from "react";
import { conciergeEnabledForOutlet, conciergeNvidiaReady } from "./concierge-feature";
import { sql, eq, desc, and } from "drizzle-orm";
import { z } from "zod";
import { menus, menuAssignments, menuOverrides, dishMedia, menuReleases } from "@/db/schema";
import { withActor, withOutlet, type Actor } from "@/modules/tenancy/service";
import { withPlanCap } from "@/modules/plans/store";
import { getPool, type Transaction } from "@/db";
import { getPublicMenu, getRestaurantById } from "@/modules/restaurants/service";
import { getFullMenu } from "@/modules/menus/service";
import { domainError } from "@/modules/organizations/service";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  PublishBlockedError,
  ValidationError,
} from "@/lib/errors";
import { publishBlockerFromMessage } from "./publish-blockers";
import { entityId, validateMenuCommand, menuDocumentSchema, type MenuDocument } from "./contracts";
import { organizationFromAuthorizedMenus } from "./dish-reuse";
import { artworkById } from "./dish-artwork";
import {
  getCachedPublicProduct,
  setCachedPublicProduct,
  invalidateOutletMenuCache,
  invalidateOutletMenuCaches,
  revokeCachedQrToken,
  primePublicMenuCacheToken,
} from "./cache";

export { invalidateOutletMenuCache };
import {
  applyMenuTranslation,
  menuLocaleSchema,
  menuTranslationDocumentSchema,
  sameTranslationShape,
  type MenuTranslation,
} from "./translations";
export async function listMenus(actor: Actor, outletId: string) {
  await getRestaurantById(actor, outletId);
  return withActor(actor, async (tx) => {
    const rows = await tx.select().from(menus).orderBy(desc(menus.updatedAt));
    const assigned = await tx
      .select()
      .from(menuAssignments)
      .where(eq(menuAssignments.outletId, outletId));
    return rows.filter((m) => m.outletId === outletId || assigned.some((a) => a.menuId === m.id));
  });
}
/**
 * Organization reuse: permission is checked independently for the target outlet, target
 * menu and every source menu by the database's menu_read RLS policy. Never return
 * prices, descriptions, dietary flags or source-outlet media.
 */
export async function listReusableDishes(actor: Actor, outletId: string, menuId: string) {
  entityId.parse(menuId);
  const outlet = await getRestaurantById(actor, outletId);
  if (!outlet) throw new NotFoundError("Outlet");
  const targetMenus = await listMenus(actor, outletId);
  if (!targetMenus.some((m) => m.id === menuId)) throw new NotFoundError("Menu");
  return withOutlet(actor, outletId, "menu.read", async (tx) => {
    const rows = await tx
      .select({
        id: menus.id,
        document: menus.document,
        updatedAt: menus.updatedAt,
      })
      .from(menus)
      .where(and(eq(menus.organizationId, outlet.organizationId), eq(menus.archived, false)))
      .orderBy(desc(menus.updatedAt))
      .limit(40);
    // RLS still gates each source row via app_private.menu_access('menu.read').
    return organizationFromAuthorizedMenus(rows.filter((row) => row.id !== menuId));
  });
}
export async function menuDetail(actor: Actor, id: string) {
  return withActor(actor, async (tx) => {
    const row = (await tx.select().from(menus).where(eq(menus.id, id)))[0];
    if (!row) throw new NotFoundError("Menu");
    const allowed = await tx.execute<{ allowed: boolean }>(
      sql`select app_private.menu_access(${id},'menu.write') as allowed`
    );
    const historicalRelease = await tx
      .select({ revision: menuReleases.revision, document: menuReleases.document })
      .from(menuReleases)
      .where(eq(menuReleases.menuId, id))
      .orderBy(desc(menuReleases.revision))
      .limit(1);
    const publishedRelease = row.publishedRevision
      ? (historicalRelease.find((release) => release.revision === row.publishedRevision) ??
        (
          await tx
            .select({ revision: menuReleases.revision, document: menuReleases.document })
            .from(menuReleases)
            .where(
              and(eq(menuReleases.menuId, id), eq(menuReleases.revision, row.publishedRevision))
            )
            .limit(1)
        )[0])
      : undefined;
    const assignments = await tx
      .select()
      .from(menuAssignments)
      .where(eq(menuAssignments.menuId, id));
    const overrides = await tx.select().from(menuOverrides).where(eq(menuOverrides.menuId, id));
    return {
      ...row,
      document: menuDocumentSchema.parse(row.document),
      canWrite: allowed.rows[0]?.allowed ?? false,
      everPublished: historicalRelease.length > 0,
      publishedDocument: publishedRelease
        ? menuDocumentSchema.parse(publishedRelease.document)
        : null,
      assignments,
      overrides,
      translations: await translationListInTransaction(tx, id),
    };
  });
}

async function translationListInTransaction(tx: Transaction, menuId: string) {
  const rows = await tx.execute<{ result: MenuTranslation[] }>(
    sql`select app_private.menu_translation_list(${menuId}) as result`
  );
  return rows.rows[0]?.result ?? [];
}

export async function listMenuTranslations(actor: Actor, menuId: string) {
  entityId.parse(menuId);
  return withActor(actor, (tx) => translationListInTransaction(tx, menuId));
}

export async function saveMenuTranslation(
  actor: Actor,
  outletId: string,
  menuId: string,
  raw: unknown
) {
  entityId.parse(menuId);
  const input = z
    .object({
      key: z.uuid(),
      locale: menuLocaleSchema,
      sourceRevision: z.number().int().positive(),
      expectedRevision: z.number().int().nonnegative(),
      reviewConfirmed: z.literal(true),
      document: menuTranslationDocumentSchema,
    })
    .strict()
    .parse(raw);
  const detail = await menuDetail(actor, menuId);
  if (!detail.publishedRevision || detail.publishedRevision !== input.sourceRevision)
    throw new ConflictError("The published source changed. Refresh the translation before review.");
  const release = await withActor(actor, async (tx) => {
    const rows = await tx
      .select({ document: menuReleases.document })
      .from(menuReleases)
      .where(and(eq(menuReleases.menuId, menuId), eq(menuReleases.revision, input.sourceRevision)))
      .limit(1);
    return rows[0]?.document;
  });
  const canonical = menuDocumentSchema.parse(release);
  if (!sameTranslationShape(canonical, input.document))
    throw new ValidationError(
      "Translation structure no longer matches the published menu. Refresh and translate again."
    );
  try {
    const mutation = await withActor(actor, async (tx) => {
      const rows = await tx.execute<{ result: MenuTranslation }>(
        sql`select app_private.menu_translation_command(
          ${outletId},${menuId},${input.locale},${input.sourceRevision},${input.expectedRevision},
          ${JSON.stringify(input.document)}::jsonb,${input.key}) as result`
      );
      const assigned = await tx.execute<{ outlet_id: string }>(
        sql`select outlet_id from menu_assignments where menu_id=${menuId}`
      );
      return { value: rows.rows[0]!.result, affected: assigned.rows.map((row) => row.outlet_id) };
    });
    await invalidateOutletMenuCaches([outletId, ...mutation.affected]);
    return mutation.value;
  } catch (error) {
    domainError(error);
  }
}
export async function commandMenu(actor: Actor, outletId: string, id: string, raw: unknown) {
  entityId.parse(id);
  const input = validateMenuCommand(raw);
  if (input.action === "save" || input.action === "create") {
    const doc = input.data.document as MenuDocument;
    for (const category of doc.categories)
      for (const dish of category.items) {
        if (dish.artworkId && !artworkById(dish.artworkId))
          throw new ValidationError("Unknown curated dish illustration");
      }
  }
  try {
    const mutation = await withActor(actor, async (tx) => {
      // Capture BOTH sides of assignment mutations while the transaction is open.
      const before = await tx.execute<{ outlet_id: string }>(
        sql`select outlet_id from menu_assignments where menu_id=${id}`
      );
      // Only actions that can add dishes to an outlet are plan-guarded; assignment also
      // grows the target outlet. Edits that shrink or keep the count are never blocked.
      const growsDishes = ["create", "save", "assign", "restore"].includes(input.action);
      const guarded = [outletId];
      if (input.action === "assign") guarded.push((input.data as { outletId: string }).outletId);
      const run = async () =>
        tx.execute<{ result: { menuId: string; revision: number } }>(
          sql`select app_private.menu_command(${outletId},${id},${input.action},${JSON.stringify(input.data)}::jsonb,${input.key},${input.expectedRevision}) as result`
        );
      const rows = growsDishes ? await withPlanCap(tx, guarded, "dishes", run) : await run();
      const after = await tx.execute<{ outlet_id: string }>(
        sql`select outlet_id from menu_assignments where menu_id=${id}`
      );
      // First publish by an organization owner may start the one-time automatic trial. The database
      // function never raises and is a no-op unless the owner switch is on, so publishing is unaffected.
      if (input.action === "publish")
        await tx.execute(sql`select app_private.claim_auto_trial(${outletId})`);
      return {
        value: rows.rows[0]!.result,
        affected: [...before.rows, ...after.rows].map((row) => row.outlet_id),
      };
    });
    await invalidateOutletMenuCaches([outletId, ...mutation.affected]);
    return mutation.value;
  } catch (e) {
    const inner = e instanceof Error && e.cause ? e.cause : e;
    if (
      inner instanceof Error &&
      [
        "Variant prices cannot use a local base-price override",
        "Clear local base-price overrides before adding variants",
      ].includes(inner.message)
    )
      throw new ValidationError(inner.message);
    if (input.action === "publish") {
      const blocker = publishBlockerFromMessage(inner instanceof Error ? inner.message : "");
      if (blocker) throw new PublishBlockedError(blocker.title, blocker.id);
    }
    domainError(e);
  }
}
export async function defaultDocument(actor: Actor, outletId: string): Promise<MenuDocument> {
  const outlet = await getRestaurantById(actor, outletId);
  if (!outlet) throw new NotFoundError("Outlet");
  const old = await getFullMenu(actor, outletId);
  return menuDocumentSchema.parse({
    name: "Our menu",
    currency: outlet.currency,
    categories: old.map(({ category, items }) => ({
      id: category.id,
      name: category.name,
      description: category.description ?? "",
      items: items.map((i) => ({
        id: i.id,
        name: i.name,
        description: i.description ?? "",
        priceMinor: i.pricePaise,
        soldOut: !i.isAvailable,
        dietary: [
          ...(i.isVeg ? ["vegetarian"] : []),
          ...(i.isVegan ? ["vegan"] : []),
          ...(i.isGlutenFree ? ["gluten_free"] : []),
        ],
      })),
    })),
  });
}
export async function qrCommand(actor: Actor, outletId: string, raw: unknown) {
  const input = z
    .object({
      key: z.uuid(),
      action: z.enum(["create", "revoke", "regenerate"]),
      data: z
        .object({
          qrId: entityId.optional(),
          label: z.string().trim().min(1).max(80).optional(),
          pointLabel: z.string().trim().min(1).max(80).optional(),
        })
        .strict(),
    })
    .strict()
    .parse(raw);
  if (input.action !== "create" && !input.data.qrId)
    throw new ForbiddenError("QR identity is required");
  try {
    const mutation = await withActor(actor, async (tx) => {
      const oldToken =
        input.action === "create"
          ? null
          : (
              await tx.execute<{ destination_token: string }>(
                sql`select destination_token from qr_codes where id=${input.data.qrId} and restaurant_id=${outletId}`
              )
            ).rows[0]?.destination_token;
      const runQr = async () =>
        tx.execute<{ result: { id: string; token?: string; revoked?: boolean } }>(
          sql`select app_private.qr_command(${outletId},${input.action},${JSON.stringify(input.data)}::jsonb,${input.key}) as result`
        );
      const rows =
        input.action === "revoke"
          ? await runQr()
          : await withPlanCap(tx, [outletId], "qrCodes", runQr);
      return { value: rows.rows[0]!.result, oldToken };
    });
    if (mutation.oldToken) await revokeCachedQrToken(outletId, mutation.oldToken);
    else await invalidateOutletMenuCache(outletId);
    // Association only, after the committed QR mutation and invalidation.
    // A first public read now has a generation fence before loading menus.
    if (input.action !== "revoke" && mutation.value.token) {
      await primePublicMenuCacheToken(outletId, mutation.value.token);
    }
    return mutation.value;
  } catch (e) {
    domainError(e);
  }
}
export async function mediaList(actor: Actor, outletId: string) {
  await getRestaurantById(actor, outletId);
  return withActor(actor, (tx) =>
    tx
      .select({
        id: dishMedia.id,
        status: dishMedia.status,
        approvedAt: dishMedia.approvedAt,
        lastError: dishMedia.lastError,
        width: dishMedia.width,
        height: dishMedia.height,
        createdAt: dishMedia.createdAt,
      })
      .from(dishMedia)
      .where(eq(dishMedia.outletId, outletId))
      .orderBy(desc(dishMedia.createdAt))
      .limit(100)
  );
}
/** Deliberately bounded guest-facing fields; never expose operational contacts. */
export type PublicOutletProfile = {
  description: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  addressLine1: string | null;
  addressLine2: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  latitude: number | null;
  longitude: number | null;
  primaryColor: string | null;
  secondaryColor: string | null;
};

export type PublicProduct = {
  outlet: {
    id: string;
    name: string;
    currency: string;
    orderingEnabled?: boolean;
    timezone: string;
    outletType: string;
    fulfillmentModes: string[];
    pickupLeadMinutes?: number;
    pickupSlotMinutes?: number;
    pickupAdvanceDays?: number;
    isDemoData: boolean;
    versioned: boolean;
    /** Optional for rolling deploys and historical preview fixtures. */
    profile?: PublicOutletProfile | null;
  };
  point: string | null;
  catalogFingerprint: string;
  conciergeEnabled?: boolean;
  now: string;
  locale?: string | null;
  availableLocales?: string[];
  menus: {
    id: string;
    revision: number;
    brand: string | null;
    document: MenuDocument;
    overrides: { dishId: string; priceMinor: number | null; soldOut: boolean | null }[];
  }[];
};
export const publicProduct = cache(
  async (token: string, requestedLocale?: string | null): Promise<PublicProduct | null> => {
    if (!z.string().min(1).max(128).safeParse(token).success) return null;
    const parsedLocale = requestedLocale ? menuLocaleSchema.safeParse(requestedLocale) : null;
    const locale = parsedLocale?.success ? parsedLocale.data : null;

    const cached = await getCachedPublicProduct(token, locale);
    if (cached.data && cached.fence) {
      // PostgreSQL remains the authority for QR revocation, outlet publication
      // and organization status even when Redis invalidation is unavailable.
      // This deliberately cheap gate avoids materializing the large menu JSON.
      const live = await getPool().query<{ active: boolean }>(
        "select app_private.public_menu_cache_token_active($1,$2) as active",
        [token, cached.fence.outletId]
      );
      if (live.rows[0]?.active)
        return {
          ...cached.data,
          conciergeEnabled:
            conciergeEnabledForOutlet(cached.data.outlet.id) && conciergeNvidiaReady(),
        };
      return null;
    }

    const r = await getPool().query<{
      data: PublicProduct | null;
      fingerprint: string | null;
      ordering_enabled: boolean;
      pickup_settings: {
        leadMinutes: number;
        slotMinutes: number;
        advanceDays: number;
      } | null;
      locales: string[] | null;
      translations: Array<{
        menuId: string;
        sourceRevision: number;
        document: unknown;
      }> | null;
    }>(
      `with p as (select app_private.free_menu_public($1) as data)
     select data, md5((data->'menus')::text) as fingerprint,
       app_private.public_ordering_enabled($1) as ordering_enabled,
       app_private.public_pickup_settings($1) as pickup_settings,
       app_private.public_menu_locales($1) as locales,
       app_private.public_menu_translations($1,$2) as translations
     from p`,
      [token, locale]
    );
    const data = r.rows[0]?.data;
    if (data) {
      data.catalogFingerprint = r.rows[0]?.fingerprint ?? "";
      data.outlet.orderingEnabled = r.rows[0]?.ordering_enabled ?? false;
      data.outlet.pickupLeadMinutes = r.rows[0]?.pickup_settings?.leadMinutes ?? 15;
      data.outlet.pickupSlotMinutes = r.rows[0]?.pickup_settings?.slotMinutes ?? 15;
      data.outlet.pickupAdvanceDays = r.rows[0]?.pickup_settings?.advanceDays ?? 7;
      data.availableLocales = r.rows[0]?.locales ?? [];
      data.locale = locale && data.availableLocales.includes(locale) ? locale : null;
    }
    if (!data) return null;
    data.conciergeEnabled = conciergeEnabledForOutlet(data.outlet.id) && conciergeNvidiaReady();
    if (!data.outlet.versioned) {
      const legacy = await getPublicMenu(token);
      if (!legacy) return null;
      data.menus = [
        {
          id: "legacy",
          revision: 0,
          brand: null,
          overrides: [],
          document: menuDocumentSchema.parse({
            name: "Menu",
            currency: data.outlet.currency,
            categories: legacy.menu.map(({ category, items }) => ({
              id: category.id,
              name: category.name,
              description: category.description ?? "",
              items: items.map((i) => ({
                id: i.id,
                name: i.name,
                description: i.description ?? "",
                priceMinor: i.pricePaise,
                soldOut: !i.isAvailable,
                dietary: [
                  ...(i.isVeg ? ["vegetarian"] : []),
                  ...(i.isVegan ? ["vegan"] : []),
                  ...(i.isGlutenFree ? ["gluten_free"] : []),
                ],
              })),
            })),
          }),
        },
      ];
    } else
      data.menus = data.menus.map((m) => ({
        ...m,
        document: menuDocumentSchema.parse(m.document),
      }));
    if (data.locale) {
      const translations = new Map(
        (r.rows[0]?.translations ?? []).map((translation) => [translation.menuId, translation])
      );
      data.menus = data.menus.map((menu) => {
        const translation = translations.get(menu.id);
        if (!translation || translation.sourceRevision !== menu.revision) return menu;
        const parsed = menuTranslationDocumentSchema.safeParse(translation.document);
        return parsed.success
          ? { ...menu, document: applyMenuTranslation(menu.document, parsed.data) }
          : menu;
      });
    }
    // Public payload contains display data only; opaque identities remain internal to API/DOM as needed.
    data.menus = data.menus.map((m) => ({
      ...m,
      document: {
        ...m.document,
        categories: m.document.categories
          .filter((c) => !c.archived)
          .map((c) => ({ ...c, items: c.items.filter((i) => !i.archived) })),
      },
    }));
    if (data) {
      await setCachedPublicProduct(token, locale, data, cached.fence);
    }
    return data;
  }
);
