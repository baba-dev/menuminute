import { auth } from "@/lib/auth";
import { notFound, redirect } from "next/navigation";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AdminActor } from "@/lib/admin-guard";
import { withActor } from "@/modules/tenancy/service";
import { EditorialRoleSchema, type EditorialRole } from "./roles";

export type EditorialActor = AdminActor & { roles: EditorialRole[] };

export async function verifyEditorialActor(): Promise<EditorialActor> {
  const session = await auth();
  if (!session?.user?.id) redirect("/login?next=/editorial");
  const actor = { userId: session.user.id, sessionId: session.session.id };
  const roles = await withActor(actor, async (tx) => {
    const response = await tx.execute<{ roles: unknown }>(
      sql`select app_private.food_editorial_current_roles() as roles`
    );
    return z.array(EditorialRoleSchema).parse(response.rows[0]?.roles);
  }).catch(() => []);
  if (!roles.length) notFound();
  return {
    id: actor.userId,
    sessionId: actor.sessionId,
    email: session.user.email,
    name: session.user.name,
    twoFactorEnabled: true,
    roles,
  };
}
export async function listEditorialRoleGrants(actor: AdminActor) {
  return withActor({ userId: actor.id, sessionId: actor.sessionId }, async (tx) => {
    const response = await tx.execute<{
      item: { userId: string; email: string; name: string; role: EditorialRole };
    }>(sql`select item from app_private.food_editorial_role_list()`);
    return response.rows.map((row) => row.item);
  });
}
export async function changeEditorialRole(
  actor: AdminActor,
  email: string,
  role: EditorialRole,
  enabled: boolean
) {
  return withActor({ userId: actor.id, sessionId: actor.sessionId }, async (tx) => {
    await tx.execute(
      sql`select app_private.food_editorial_role_set(${email},${role},${enabled},${crypto.randomUUID()})`
    );
  });
}
