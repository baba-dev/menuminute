import { sql, eq, asc, desc, and, inArray } from "drizzle-orm";
import { withPlanCap } from "@/modules/plans/store";
import { z } from "zod";
import {
  organizations,
  organizationMembers,
  restaurants,
  brands,
  brandOutlets,
  outletGrants,
  users,
  domainAudit,
  outboxEvents,
  domainProjections,
} from "@/db/schema";
import { withActor, type Actor } from "@/modules/tenancy/service";
import { verifyOutletTimezone } from "@/modules/timezones/service";
import { invalidateOutletMenuCaches } from "@/modules/menu-product/cache";
import {
  assertDeliveryOnlyForTiffin,
  assertOutletTypeAllowed,
  createRestaurantSchema,
  tiffinFulfillmentModes,
} from "@/modules/restaurants/service";
import { TIFFIN_OUTLET_TYPE } from "@/modules/tiffin/contracts";
import { FULFILLMENT_MODES } from "@/modules/orders/contracts";
import { AppError, ConflictError, ForbiddenError, ValidationError } from "@/lib/errors";
const id = z.string().min(1).max(128);
const name = z.string().trim().min(2).max(100);
const modes = z
  .array(z.enum(FULFILLMENT_MODES))
  .min(1)
  .max(3)
  .refine((v) => new Set(v).size === v.length);
const outletFields = createRestaurantSchema
  .omit({ description: true, city: true, menuSchedule: true, fulfillmentModes: true })
  .extend({ fulfillmentModes: modes });
const action = z.discriminatedUnion("action", [
  z.object({ action: z.literal("organization.rename"), data: z.object({ name }).strict() }),
  z.object({
    action: z.literal("organization.active"),
    data: z.object({ isActive: z.boolean() }).strict(),
  }),
  z.object({ action: z.literal("owner.transfer"), data: z.object({ memberId: id }).strict() }),
  z.object({
    action: z.literal("member.save"),
    data: z
      .object({
        email: z
          .email()
          .max(254)
          .transform((v) => v.toLowerCase()),
        role: z.enum(["admin", "member"]),
        isActive: z.boolean(),
      })
      .strict(),
  }),
  z.object({ action: z.literal("outlet.create"), data: outletFields.strict() }),
  z.object({
    action: z.literal("outlet.update"),
    data: outletFields.partial().extend({ outletId: id }).strict(),
  }),
  z.object({
    action: z.literal("outlet.roles"),
    data: z
      .object({
        outletId: id,
        memberId: id,
        roles: z
          .array(z.enum(["manager", "service", "kitchen", "menu_editor"]))
          .max(4)
          .refine((v) => new Set(v).size === v.length),
      })
      .strict(),
  }),
  z.object({ action: z.literal("brand.create"), data: z.object({ name }).strict() }),
  z.object({
    action: z.literal("brand.link"),
    data: z.object({ brandId: id, outletId: id, linked: z.boolean() }).strict(),
  }),
]);
export const organizationCommandSchema = z
  .object({ key: z.uuid(), expectedVersion: z.number().int().nonnegative(), command: action })
  .strict();
export type OrganizationCommand = z.input<typeof organizationCommandSchema>;
export function domainError(error: unknown): never {
  const inner = error instanceof Error && error.cause ? error.cause : error;
  const code =
    typeof inner === "object" && inner !== null && "code" in inner ? inner.code : undefined;
  if (code === "42501") throw new ForbiddenError();
  if (code === "40001" || code === "23505")
    throw new ConflictError("Organization changed or request key reused. Refresh and try again.");
  if (code === "23503" || code === "22023" || code === "23514" || code === "23502")
    throw new ValidationError(
      "Invalid domain change. Check the account, scope and settings; currency changes with existing prices require repricing."
    );
  if (code === "P3001")
    throw new AppError(
      "The free account limit is three owned organizations. Contact support for a higher limit.",
      "PROVISIONING_LIMIT",
      409
    );
  if (code === "P3002")
    throw new AppError(
      "This organization has reached its invitation or member capacity.",
      "MEMBER_LIMIT",
      409
    );
  if (code === "54000")
    throw new AppError(
      "Photo uploads are temporarily limited. Your existing photos are safe.",
      "MEDIA_LIMIT",
      503
    );
  if (code === "53000")
    throw new AppError("Background processing is behind. Try again later.", "BACKLOG", 503);
  throw error;
}
export async function manageOrganization(actor: Actor, organizationId: string, raw: unknown) {
  const input = organizationCommandSchema.parse(raw);
  id.parse(organizationId);
  // Reject before any SQL: the database accepts 'tiffin', so the flag is guarded only here.
  const tiffinData =
    input.command.action === "outlet.create" || input.command.action === "outlet.update"
      ? input.command.data
      : undefined;
  // Creates are fully gated. Updates are gated below, only when the stored type is not already tiffin.
  if (input.command.action === "outlet.create") {
    assertOutletTypeAllowed(tiffinData?.outletType);
    assertDeliveryOnlyForTiffin(tiffinData ?? {});
  }
  try {
    const mutation = await withActor(actor, async (tx) => {
      const before = await tx.execute<{ id: string }>(
        sql`select id from restaurants where organization_id=${organizationId}`
      );
      // Pass the validated canonical identifier to the SQL command, not the
      // original legacy alias (e.g. Asia/Calcutta) supplied by an API client.
      const commandData: Record<string, unknown> = { ...input.command.data };
      if (
        input.command.action === "outlet.update" &&
        (tiffinData?.outletType === TIFFIN_OUTLET_TYPE || tiffinData?.fulfillmentModes)
      ) {
        // Kill switch for new exposure only: an outlet that is already tiffin stays editable.
        // The current type is read in this tenant-scoped transaction, never from the client.
        const stored = await tx.execute<{ outlet_type: string }>(
          sql`select outlet_type from restaurants where id=${input.command.data.outletId} and organization_id=${organizationId}`
        );
        const storedType = stored.rows[0]?.outlet_type;
        if (tiffinData?.outletType === TIFFIN_OUTLET_TYPE && storedType !== TIFFIN_OUTLET_TYPE)
          assertOutletTypeAllowed(TIFFIN_OUTLET_TYPE);
        // Effective type is the requested one, else the stored one: tiffin never gets dine-in.
        const effectiveType = tiffinData?.outletType ?? storedType;
        if (effectiveType === TIFFIN_OUTLET_TYPE) {
          // Omitted modes keep the stored ones, except when a non-tiffin outlet becomes tiffin
          // (default pickup), so a rename never switches owner delivery off.
          if (tiffinData?.fulfillmentModes !== undefined || storedType !== TIFFIN_OUTLET_TYPE)
            commandData.fulfillmentModes = tiffinFulfillmentModes(tiffinData?.fulfillmentModes);
        } else {
          assertDeliveryOnlyForTiffin({
            outletType: effectiveType,
            fulfillmentModes: tiffinData?.fulfillmentModes,
          });
        }
      }
      if (
        input.command.action === "outlet.create" &&
        tiffinData?.outletType === TIFFIN_OUTLET_TYPE
      ) {
        commandData.fulfillmentModes = tiffinFulfillmentModes(tiffinData.fulfillmentModes);
      }
      if (
        (input.command.action === "outlet.create" || input.command.action === "outlet.update") &&
        input.command.data.timezone
      ) {
        commandData.timezone = await verifyOutletTimezone(tx, input.command.data.timezone);
      }
      const run = () =>
        tx.execute<{ result: Record<string, string | number> }>(
          sql`select app_private.manage_organization(${organizationId},${input.command.action},${JSON.stringify(commandData)}::jsonb,${input.key},${input.expectedVersion}) as result`
        );
      // Adding an outlet is capped by plan (no-op unless PLAN_LIMITS_ENFORCED). The first outlet of an
      // organization is created at sign-up, never here, so an existing outlet always anchors the check.
      const r =
        input.command.action === "outlet.create" && before.rows[0]
          ? await withPlanCap(tx, [before.rows[0].id], "outlets", run)
          : await run();
      const after = await tx.execute<{ id: string }>(
        sql`select id from restaurants where organization_id=${organizationId}`
      );
      return {
        value: r.rows[0]!.result,
        affected: [...before.rows, ...after.rows].map((row) => row.id),
      };
    });
    if (
      ["organization.active", "outlet.create", "outlet.update", "brand.link"].includes(
        input.command.action
      )
    ) {
      await invalidateOutletMenuCaches(mutation.affected);
    }
    return mutation.value;
  } catch (e) {
    domainError(e);
  }
}
export async function listOrganizations(actor: Actor) {
  return withActor(actor, (tx) =>
    tx
      .select({
        id: organizations.id,
        name: organizations.name,
        isActive: organizations.isActive,
        version: organizations.version,
        role: organizationMembers.role,
      })
      .from(organizations)
      .innerJoin(organizationMembers, eq(organizationMembers.organizationId, organizations.id))
      .where(eq(organizationMembers.userId, actor.userId))
      .orderBy(asc(organizations.name))
  );
}
export async function organizationDetail(actor: Actor, organizationId: string) {
  return withActor(actor, async (tx) => {
    const permission = await tx.execute<{ allowed: boolean }>(
      sql`select app_private.org_admin(${organizationId},false,true) as allowed`
    );
    if (!permission.rows[0]?.allowed) {
      const visible = await tx
        .select()
        .from(restaurants)
        .where(
          and(
            eq(restaurants.organizationId, organizationId),
            sql`app_private.can_outlet(${restaurants.id},'outlet.manage')`
          )
        );
      if (!visible.length) throw new ForbiddenError();
      const organization = (
        await tx.select().from(organizations).where(eq(organizations.id, organizationId))
      )[0]!;
      const directory = await tx.execute<{
        members: { id: string; name: string; email: string; role: string; isActive: boolean }[];
      }>(sql`select app_private.scoped_member_directory(${organizationId}) as members`);
      const grants = await tx
        .select()
        .from(outletGrants)
        .where(
          and(
            eq(outletGrants.organizationId, organizationId),
            inArray(
              outletGrants.outletId,
              visible.map((o) => o.id)
            )
          )
        );
      return {
        organization,
        members: directory.rows[0]!.members,
        outlets: visible,
        brands: [],
        links: [],
        grants,
        audit: [],
        jobs: [],
        projection: null,
      };
    }
    const organization = (
      await tx.select().from(organizations).where(eq(organizations.id, organizationId))
    )[0]!;
    const members = await tx
      .select({
        id: organizationMembers.id,
        name: users.name,
        email: users.email,
        role: organizationMembers.role,
        isActive: organizationMembers.isActive,
      })
      .from(organizationMembers)
      .innerJoin(users, eq(users.id, organizationMembers.userId))
      .where(eq(organizationMembers.organizationId, organizationId));
    const outlets = await tx
      .select()
      .from(restaurants)
      .where(eq(restaurants.organizationId, organizationId));
    const brandList = await tx
      .select()
      .from(brands)
      .where(eq(brands.organizationId, organizationId));
    const links = await tx
      .select()
      .from(brandOutlets)
      .where(eq(brandOutlets.organizationId, organizationId));
    const grants = await tx
      .select()
      .from(outletGrants)
      .where(eq(outletGrants.organizationId, organizationId));
    const audit = await tx
      .select()
      .from(domainAudit)
      .where(eq(domainAudit.organizationId, organizationId))
      .orderBy(desc(domainAudit.createdAt))
      .limit(30);
    const jobs = await tx
      .select({
        id: outboxEvents.id,
        status: outboxEvents.status,
        attempts: outboxEvents.attempts,
        lastError: outboxEvents.lastError,
        createdAt: outboxEvents.createdAt,
      })
      .from(outboxEvents)
      .where(eq(outboxEvents.organizationId, organizationId))
      .orderBy(desc(outboxEvents.createdAt))
      .limit(30);
    const projection =
      (
        await tx
          .select()
          .from(domainProjections)
          .where(eq(domainProjections.organizationId, organizationId))
      )[0] ?? null;
    return {
      organization,
      members,
      outlets,
      brands: brandList,
      links,
      grants,
      audit,
      jobs,
      projection,
    };
  });
}
/** A bounded, organization-scoped history of completed domain operations. */
export async function organizationActivity(
  actor: Actor,
  organizationId: string,
  requestedPage = 1
) {
  id.parse(organizationId);
  const pageInput = z.number().int().min(1).max(10000).parse(requestedPage);
  const pageSize = 5;
  return withActor(actor, async (tx) => {
    const permission = await tx.execute<{ allowed: boolean }>(
      sql`select app_private.org_admin(${organizationId},false,true) as allowed`
    );
    if (!permission.rows[0]?.allowed) throw new ForbiddenError();

    const [countRow] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(domainAudit)
      .where(eq(domainAudit.organizationId, organizationId));
    const total = countRow?.total ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(pageInput, totalPages);
    const rows = await tx
      .select({
        id: domainAudit.id,
        action: domainAudit.action,
        actorId: domainAudit.actorId,
        actorName: users.name,
        createdAt: domainAudit.createdAt,
      })
      .from(domainAudit)
      .leftJoin(users, eq(users.id, domainAudit.actorId))
      .where(eq(domainAudit.organizationId, organizationId))
      .orderBy(desc(domainAudit.createdAt), desc(domainAudit.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    return {
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        actorName: row.actorId ? (row.actorName ?? "Former member") : "System",
        createdAt: row.createdAt.toISOString(),
      })),
      page,
      pageSize,
      total,
      totalPages,
    };
  });
}
export async function retryEvent(actor: Actor, organizationId: string, eventId: string) {
  z.uuid().parse(eventId);
  try {
    await withActor(actor, (tx) =>
      tx.execute(sql`select app_private.retry_event(${organizationId},${eventId})`)
    );
  } catch (e) {
    domainError(e);
  }
}
