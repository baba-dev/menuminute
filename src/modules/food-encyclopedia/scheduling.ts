import { sql } from "drizzle-orm";
import type { AdminActor } from "@/lib/admin-guard";
import { withActor } from "@/modules/tenancy/service";

export type PublicationSchedule = {
  id: string;
  dueAt: string;
  status: "pending" | "published" | "cancelled" | "invalidated";
  version: number;
};

export async function getPublicationSchedule(actor: AdminActor, id: string) {
  return withActor({ userId: actor.id, sessionId: actor.sessionId }, async (tx) => {
    const result = await tx.execute<{ item: PublicationSchedule | null }>(
      sql`select app_private.food_publication_schedule_get(${id}) as item`
    );
    return result.rows[0]?.item ?? null;
  });
}

export async function setPublicationSchedule(
  actor: AdminActor,
  id: string,
  version: number,
  due: string | null,
  key: string
) {
  return withActor({ userId: actor.id, sessionId: actor.sessionId }, async (tx) => {
    await tx.execute(
      sql`select app_private.food_publication_schedule_set(${id},${version},${due}::timestamptz,${key})`
    );
  });
}
