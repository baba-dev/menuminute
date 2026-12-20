"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { editorialCan } from "@/modules/food-encyclopedia/roles";
import { setPublicationSchedule } from "@/modules/food-encyclopedia/scheduling";

const input = z
  .object({
    id: z.uuid(),
    version: z.number().int().positive(),
    due: z.iso.datetime().nullable(),
    key: z.uuid(),
  })
  .strict();

export async function schedulePublication(raw: z.infer<typeof input>) {
  const actor = await verifyEditorialActor();
  const parsed = input.safeParse(raw);
  if (!parsed.success || !editorialCan(actor.roles, "publish")) {
    return { ok: false, message: "Scheduling is not permitted." };
  }
  const { id, version, due, key } = parsed.data;
  try {
    await setPublicationSchedule(actor, id, version, due, key);
  } catch {
    return { ok: false, message: "Schedule rejected. Check step-up, revision and date." };
  }
  revalidatePath("/editorial/" + id);
  revalidatePath("/admin/encyclopedia/" + id);
  return { ok: true, message: due ? "Publication scheduled." : "Schedule cancelled." };
}
