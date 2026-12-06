"use server";

import { auth } from "@/lib/auth";
import { getDefaultOrActiveRestaurant } from "@/modules/restaurants/service";
import {
  setAtlasPreference,
  atlasPreferenceSchema,
} from "@/modules/food-encyclopedia/menu-preference";
import { revalidatePath } from "next/cache";
import { z } from "zod";

export async function saveAtlasPreference(raw: unknown) {
  const session = await auth();
  if (!session?.user.id) return { ok: false as const, message: "Sign in again." };
  const parsed = atlasPreferenceSchema
    .extend({ outletId: z.string().min(1).max(128) })
    .strict()
    .safeParse(raw);
  if (!parsed.success) return { ok: false as const, message: "Invalid preference." };
  const outlet = await getDefaultOrActiveRestaurant(session.user.id, session.activeOutletId);
  if (!outlet || outlet.id !== parsed.data.outletId)
    return { ok: false as const, message: "Outlet changed. Reload before saving." };
  try {
    const preference = await setAtlasPreference(
      { userId: session.user.id, sessionId: session.session.id },
      outlet.id,
      parsed.data
    );
    revalidatePath("/dashboard/settings/atlas");
    return { ok: true as const, preference };
  } catch {
    return {
      ok: false as const,
      message:
        "Preference rejected. Check permissions, rollout or reload to get the latest version.",
    };
  }
}
