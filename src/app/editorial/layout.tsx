import Link from "next/link";
import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { editorialCan } from "@/modules/food-encyclopedia/roles";
import { AdminStepUpControl } from "@/app/admin/step-up-control";
import "@/app/admin/admin.css";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Atlas Editorial Workspace",
  robots: { index: false, follow: false },
};
export default async function EditorialLayout({ children }: { children: React.ReactNode }) {
  const actor = await verifyEditorialActor();
  return (
    <div className="min-h-screen bg-stone-50 text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      <header className="border-b border-stone-200 bg-white dark:border-stone-800 dark:bg-stone-900">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-5">
          <Link href="/editorial" className="font-display text-2xl font-bold">
            The Atlas <span className="text-orange-700 dark:text-orange-300">Studio</span>
          </Link>
          <nav
            aria-label="Editorial navigation"
            className="flex flex-wrap items-center gap-4 text-sm font-semibold"
          >
            <Link href="/editorial">Library</Link>
            <Link href="/editorial/research">Research</Link>
            {editorialCan(actor.roles, "create") && <Link href="/editorial/new">New guide</Link>}
            <Link href="/explore">Public Atlas</Link>
          </nav>
          <div className="text-sm">
            <strong>{actor.name}</strong>
            <p className="text-stone-600 capitalize dark:text-stone-400">
              {actor.roles.join(", ")}
            </p>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl space-y-6 p-5 sm:p-8">
        <div className="rounded-xl border border-orange-200 bg-orange-50 p-4 text-sm text-orange-950 dark:border-orange-800 dark:bg-orange-950 dark:text-orange-100">
          <AdminStepUpControl /> before changing a stored revision. Editorial access does not grant
          platform administration.
        </div>
        {children}
      </main>
    </div>
  );
}
