import type { SQL } from "drizzle-orm";
import { withOutlet, type Actor } from "@/modules/tenancy/service";
import { mapTiffinError } from "./service";

/** Runs one owner-side SQL function call as the actor; database failures become safe application errors. */
export async function ownerRun<T>(
  actor: Actor,
  outletId: string,
  query: SQL,
  permission: "menu.read" | "menu.write" = "menu.write"
): Promise<T> {
  try {
    return await withOutlet(actor, outletId, permission, async (tx) => {
      const result = await tx.execute<{ r: T }>(query);
      return result.rows[0]!.r;
    });
  } catch (error) {
    mapTiffinError(error);
  }
}
