"use server";

import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { editorialCan } from "@/modules/food-encyclopedia/roles";
import { enqueueResearch } from "@/modules/food-encyclopedia/research-service";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

export async function requestResearch(base: "/admin/encyclopedia" | "/editorial", form: FormData) {
  const actor = await verifyEditorialActor();
  const basePath = base === "/editorial" ? base : "/admin/encyclopedia";
  if (!editorialCan(actor.roles, "research")) redirect(basePath + "/research?error=1");
  try {
    await enqueueResearch(
      actor,
      {
        title: form.get("title"),
        slug: form.get("slug"),
        kind: form.get("kind"),
        ...(form.get("mode") === "discover"
          ? { mode: "discover" }
          : {
              evidence: [1, 2].map((i) => ({
                url: form.get("url" + i),
                notes: form.get("notes" + i),
              })),
            }),
      },
      crypto.randomUUID()
    );
  } catch {
    redirect(basePath + "/research?error=1");
  }
  revalidatePath(basePath + "/research");
  redirect(basePath + "/research");
}
