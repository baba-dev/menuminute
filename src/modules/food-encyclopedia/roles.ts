import { z } from "zod";

export const editorialRoles = [
  "researcher",
  "author",
  "reviewer",
  "publisher",
  "administrator",
] as const;
export const EditorialRoleSchema = z.enum(editorialRoles);
export type EditorialRole = z.infer<typeof EditorialRoleSchema>;
export function editorialCan(roles: readonly EditorialRole[], action: string) {
  if (action === "read") return roles.length > 0;
  const role =
    action === "research"
      ? "researcher"
      : ["create", "save", "submit", "import"].includes(action)
        ? "author"
        : ["approve", "media.approve"].includes(action)
          ? "reviewer"
          : ["publish", "unpublish", "restore"].includes(action)
            ? "publisher"
            : null;
  return role !== null && (roles.includes("administrator") || roles.includes(role));
}
