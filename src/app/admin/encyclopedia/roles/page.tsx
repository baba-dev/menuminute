import Link from "next/link";
import { verifySuperAdmin } from "@/lib/admin-guard";
import { listEditorialRoleGrants } from "@/modules/food-encyclopedia/role-service";
import { editorialRoles } from "@/modules/food-encyclopedia/roles";
import { setEditorialRole } from "./actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Editorial access", robots: { index: false, follow: false } };
const field =
  "w-full rounded-xl border border-stone-300 bg-white p-3 dark:border-stone-700 dark:bg-stone-950";
export default async function EditorialRoleAdmin({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const actor = await verifySuperAdmin();
  const { error } = await searchParams;
  const grants = await listEditorialRoleGrants(actor);
  return (
    <div className="space-y-6">
      <Link href="/admin/encyclopedia" className="text-sm underline">
        Editorial Studio
      </Link>
      <h1 className="font-display text-3xl font-bold">Editorial access</h1>
      <p className="max-w-2xl text-sm">
        Grant scoped access to an existing verified, MFA-enrolled account. This never grants
        platform administration or merchant access. Confirm step-up before each change.
      </p>
      {error && (
        <p role="alert">Role change rejected. Check the account, MFA enrollment and step-up.</p>
      )}
      <form
        action={setEditorialRole}
        className="grid gap-4 rounded-2xl border border-stone-200 p-5 sm:grid-cols-2 dark:border-stone-800"
      >
        <label>
          Email
          <input name="email" type="email" className={field} required maxLength={254} />
        </label>
        <label>
          Role
          <select name="role" className={field}>
            {editorialRoles.map((role) => (
              <option key={role}>{role}</option>
            ))}
          </select>
        </label>
        <button
          name="mode"
          value="grant"
          className="rounded-xl bg-orange-700 p-3 font-semibold text-white"
        >
          Grant role
        </button>
        <button
          name="mode"
          value="revoke"
          className="rounded-xl border border-stone-300 p-3 font-semibold dark:border-stone-700"
        >
          Revoke role
        </button>
      </form>
      <section className="space-y-2">
        <h2 className="text-xl font-bold">Active grants</h2>
        {grants.length === 0 && <p>No delegated accounts.</p>}
        {grants.map((grant) => (
          <div
            key={grant.userId + grant.role}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 p-4 dark:border-stone-800"
          >
            <div>
              <strong>{grant.name}</strong>
              <p className="text-sm">{grant.email}</p>
            </div>
            <span className="capitalize">{grant.role}</span>
          </div>
        ))}
      </section>
      <Link href="/editorial" className="text-sm font-semibold underline">
        Open scoped editorial workspace
      </Link>
    </div>
  );
}
