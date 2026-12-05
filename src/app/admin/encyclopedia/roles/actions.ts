"use server";

import { z } from "zod";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { verifySuperAdmin } from "@/lib/admin-guard";
import { changeEditorialRole } from "@/modules/food-encyclopedia/role-service";
import { EditorialRoleSchema } from "@/modules/food-encyclopedia/roles";

export async function setEditorialRole(form: FormData) {
  const actor = await verifySuperAdmin();
  const parsed = z
    .object({
      email: z.string().email().max(254),
      role: EditorialRoleSchema,
      mode: z.enum(["grant", "revoke"]),
    })
    .safeParse({ email: form.get("email"), role: form.get("role"), mode: form.get("mode") });
  if (!parsed.success) redirect("/admin/encyclopedia/roles?error=1");
  try {
    await changeEditorialRole(
      actor,
      parsed.data.email,
      parsed.data.role,
      parsed.data.mode === "grant"
    );
  } catch {
    redirect("/admin/encyclopedia/roles?error=1");
  }
  revalidatePath("/admin/encyclopedia/roles");
  redirect("/admin/encyclopedia/roles");
}
