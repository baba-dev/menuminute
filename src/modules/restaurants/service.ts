import { cache } from "react";
import { scheduleSchema } from "@/modules/menu-product/contracts";
import { readWorkspacePreference } from "@/modules/organizations/workspace-preferences";
import { and, asc, eq, getTableColumns, sql } from "drizzle-orm";
import { nanoid } from "nanoid";
import { createHash } from "node:crypto";
import { z } from "zod";
import { ValidationError } from "@/lib/errors";
import { FULFILLMENT_MODES } from "@/modules/orders/contracts";
import { restaurantTables, restaurants, qrCodes } from "@/db/schema";
import { getPool } from "@/db";
import { withActor, withOutlet, type Actor } from "@/modules/tenancy/service";
import { generateMenuQrCode } from "@/modules/qr/service";
import { currencyExponent } from "@/lib/money";
import { canonicalOutletTimezone, isRuntimeTimezone } from "@/lib/outlet-timezones";
import { regions } from "@/modules/onboarding/locales";
import { verifyOutletTimezone } from "@/modules/timezones/service";
import { TIFFIN_OUTLET_TYPE, tiffinEnabled } from "@/modules/tiffin/contracts";
export const createRestaurantSchema = z.object({
  // `delivery` parses here but is only valid for tiffin outlets: see assertFulfillmentModesForOutletType.
  fulfillmentModes: z.array(z.enum(FULFILLMENT_MODES)).min(1).max(3).optional(),
  menuSchedule: scheduleSchema.nullable().optional(),
  // Business and service hours are separate from menu visibility.
  operatingHours: scheduleSchema.nullable().optional(),
  serviceHours: scheduleSchema.nullable().optional(),
  onboardingGoal: z.enum(["qr_menu", "ordering", "full_operations"]).optional(),
  operationsContactName: z.string().trim().max(120).optional().nullable(),
  operationsContactPhone: z.string().trim().max(40).optional().nullable(),
  operationsContactEmail: z.union([z.email().max(254), z.literal(""), z.null()]).optional(),
  name: z.string().trim().min(2).max(100),
  description: z.string().max(500).optional().nullable(),
  addressLine1: z.string().max(180).optional().nullable(),
  addressLine2: z.string().max(180).optional().nullable(),
  city: z.string().max(100).optional().nullable(),
  state: z.string().max(100).optional().nullable(),
  postalCode: z.string().max(24).optional().nullable(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .refine((code) => regions.includes(code), "Unsupported country"),
  latitude: z.number().min(-90).max(90).optional().nullable(),
  longitude: z.number().min(-180).max(180).optional().nullable(),
  phone: z.string().max(40).optional().nullable(),
  email: z.union([z.string().email().max(254), z.literal(""), z.null()]).optional(),
  website: z
    .union([
      z
        .string()
        .url()
        .max(512)
        .refine((value) => /^https?:\/\//i.test(value), "Use HTTP(S)"),
      z.literal(""),
      z.null(),
    ])
    .optional(),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .nullable(),
  secondaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional()
    .nullable(),
  currency: z.string().refine((v) => currencyExponent(v) !== null, "Unsupported currency"),
  timezone: z
    .string()
    .trim()
    .transform(canonicalOutletTimezone)
    .refine(isRuntimeTimezone, "Unsupported IANA restaurant timezone"),
  outletType: z.enum([
    "restaurant",
    "cafe",
    "takeout",
    "cloud_kitchen",
    "hotel",
    "mixed",
    "tiffin",
  ]),
  pickupLeadMinutes: z.number().int().min(0).max(240).optional(),
  pickupSlotMinutes: z.number().int().min(5).max(120).optional(),
  pickupAdvanceDays: z.number().int().min(1).max(30).optional(),
  tableCount: z.number().int().min(0).max(50).optional().nullable(),
});
/**
 * Mirrors the `delivery_only_tiffin` database CHECK: owner delivery exists only for tiffin outlets,
 * so any other type (or an omitted type, which defaults to a restaurant) is a validation error.
 */
export function assertDeliveryOnlyForTiffin(input: {
  outletType?: string | undefined;
  fulfillmentModes?: readonly string[] | undefined;
}) {
  if (input.outletType === TIFFIN_OUTLET_TYPE || !input.fulfillmentModes?.includes("delivery"))
    return;
  throw new ValidationError("Delivery is only available for tiffin outlets.", {
    fulfillmentModes: ["Delivery is only available for tiffin outlets."],
  });
}
const PICKUP_ONLY_OUTLET_TYPES = new Set(["takeout", "cloud_kitchen"]);
/**
 * Mirrors the `pickup_only_types` database CHECK so an impossible combination is rejected as a
 * validation error before any state is claimed. Omitted modes default to pickup-only in the DB.
 */
export function assertFulfillmentModesForOutletType(input: {
  outletType?: string | undefined;
  fulfillmentModes?: readonly string[] | undefined;
}) {
  assertDeliveryOnlyForTiffin(input);
  if (!input.outletType || !PICKUP_ONLY_OUTLET_TYPES.has(input.outletType)) return;
  const modes = input.fulfillmentModes;
  if (modes && !(modes.length === 1 && modes[0] === "pickup"))
    throw new ValidationError("Takeout and cloud kitchen outlets support pickup only.", {
      fulfillmentModes: ["Takeout and cloud kitchen outlets support pickup only."],
    });
}
export type CreateRestaurantInput = z.input<typeof createRestaurantSchema>;
/**
 * Server-side gate for every path that can set an outlet type. The provisioning SQL accepts
 * 'tiffin' unconditionally (outlet_type_valid), so this check is the only flag guard and must run
 * before any insert/update. It only evaluates the flag for tiffin, so other types never read env.
 */
export function assertOutletTypeAllowed(outletType: string | undefined): void {
  if (outletType === TIFFIN_OUTLET_TYPE && !tiffinEnabled()) {
    throw new ValidationError("Tiffin outlets are not available yet");
  }
}
/** UI-only: whether to offer the tiffin type. Fails closed (hidden) if the environment is invalid. */
export function tiffinTypeOffered(): boolean {
  try {
    return tiffinEnabled();
  } catch {
    return false;
  }
}
/**
 * A tiffin outlet offers a non-empty subset of pickup and owner delivery, never dine_in. Absent
 * modes default to pickup. The result is canonical (pickup before delivery, no duplicates).
 */
export function tiffinFulfillmentModes(
  modes: readonly string[] | undefined
): ("pickup" | "delivery")[] {
  if (modes === undefined) return ["pickup"];
  const wanted = new Set(modes);
  if (modes.length === 0 || [...wanted].some((mode) => mode !== "pickup" && mode !== "delivery")) {
    throw new ValidationError("Tiffin outlets support pickup and delivery only.");
  }
  return (["pickup", "delivery"] as const).filter((mode) => wanted.has(mode));
}
export const getRestaurantsByUserId = cache(async function getRestaurantsByUserId(userId: string) {
  return withActor({ userId }, (tx) =>
    tx.select().from(restaurants).where(eq(restaurants.isActive, true)).orderBy(asc(restaurants.id))
  );
});
/** Member-only selection: absent memberships return undefined, never a public demo. */
export const getDefaultOrActiveRestaurant = cache(async function getDefaultOrActiveRestaurant(
  userId?: string,
  activeOutletId?: string
) {
  if (!userId) return undefined;
  const outlets = await getRestaurantsByUserId(userId);
  const preference = await readWorkspacePreference(userId);
  // Database preference wins across devices; cookie is only a legacy fallback.
  // Match both fields against fresh tenant-scoped active outlets.
  return (
    outlets.find(
      (o) => o.id === preference?.outletId && o.organizationId === preference.organizationId
    ) ??
    (preference?.organizationId
      ? outlets.find((o) => o.organizationId === preference.organizationId)
      : undefined) ??
    (!preference ? outlets.find((o) => o.id === activeOutletId) : undefined) ??
    outlets[0]
  );
});
export async function getRestaurantById(actor: Actor, id: string) {
  return withOutlet(
    actor,
    id,
    "menu.read",
    async (tx) => (await tx.select().from(restaurants).where(eq(restaurants.id, id)))[0]
  );
}
export async function createRestaurant(
  ownerId: string,
  raw: CreateRestaurantInput,
  requestKey = nanoid(32)
) {
  const parsed = createRestaurantSchema.parse(raw);
  assertOutletTypeAllowed(parsed.outletType);
  assertDeliveryOnlyForTiffin(parsed);
  const input =
    parsed.outletType === TIFFIN_OUTLET_TYPE
      ? { ...parsed, fulfillmentModes: tiffinFulfillmentModes(parsed.fulfillmentModes) }
      : parsed;
  const id = createHash("sha256")
    .update(ownerId + ":" + requestKey)
    .digest("hex");
  const publicId = createHash("sha256")
    .update("public:" + ownerId + ":" + requestKey)
    .digest("hex")
    .slice(0, 32);
  const qr = await generateMenuQrCode(publicId);
  await withActor({ userId: ownerId }, async (tx) => {
    await verifyOutletTimezone(tx, input.timezone);
    await tx.execute(
      sql`select app_private.provision_organization(${id},${publicId},${JSON.stringify({ ...input, svgData: qr.svgData })}::jsonb)`
    );
  });
  const result = await getRestaurantById({ userId: ownerId }, id);
  if (!result) throw new Error("Provisioning failed");
  return result;
}
export async function getRestaurantQrCodes(actor: Actor, id: string) {
  return withOutlet(actor, id, "menu.read", (tx) =>
    tx
      .select({
        ...getTableColumns(qrCodes),
        pointLabel: restaurantTables.label,
      })
      .from(qrCodes)
      .leftJoin(
        restaurantTables,
        and(eq(qrCodes.tableId, restaurantTables.id), eq(restaurantTables.restaurantId, id))
      )
      .where(eq(qrCodes.restaurantId, id))
  );
}
export type PublicMenu = {
  restaurant: {
    id: string;
    publicId: string;
    name: string;
    description: string | null;
    phone: string | null;
    city: string | null;
    addressLine1: string | null;
    primaryColor: string | null;
    currency: string;
    isDemoData: boolean;
  };
  menu: Array<{
    category: { id: string; name: string; description: string | null };
    items: Array<{
      id: string;
      name: string;
      description: string | null;
      pricePaise: number;
      imageUrl: string | null;
      isVeg: boolean | null;
      isVegan: boolean | null;
      isGlutenFree: boolean | null;
      spiceLevel: number | null;
      isFeatured: boolean;
      isAvailable: boolean;
    }>;
  }>;
};
export async function getPublicMenu(token: string): Promise<PublicMenu | null> {
  if (token.length > 128) return null;
  const result = await getPool().query<{ projection: PublicMenu | null }>(
    "select app_private.public_menu($1) as projection",
    [token]
  );
  return result.rows[0]?.projection ?? null;
}
