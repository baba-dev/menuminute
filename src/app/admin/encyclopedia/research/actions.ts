"use server";

import { verifySuperAdmin } from "@/lib/admin-guard";
import { enqueueResearch } from "@/modules/food-encyclopedia/research-service";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

export async function requestResearch(form: FormData) {
  const actor = await verifySuperAdmin();
  try {
    await enqueueResearch(
      actor,
      {
        title: form.get("title"),
        slug: form.get("slug"),
        kind: form.get("kind"),
        evidence: [1, 2].map((i) => ({ url: form.get("url" + i), notes: form.get("notes" + i) })),
      },
      crypto.randomUUID()
    );
  } catch {
    redirect("/admin/encyclopedia/research?error=1");
  }
  revalidatePath("/admin/encyclopedia/research");
  redirect("/admin/encyclopedia/research");
}
