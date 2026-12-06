import Link from "next/link";
import { verifySuperAdmin } from "@/lib/admin-guard";
import { launchBriefs } from "@/modules/food-encyclopedia/launch-briefs";
import { listEditorialEntries } from "@/modules/food-encyclopedia/editorial-service";
import { foodKinds } from "@/modules/food-encyclopedia/contracts";

export const dynamic = "force-dynamic";
export const metadata = { title: "Launch library", robots: { index: false, follow: false } };

export default async function LaunchLibrary() {
  const actor = await verifySuperAdmin();
  const entries = await listEditorialEntries(actor).catch(() => null);
  const byKey = new Map((entries ?? []).map((entry) => [entry.kind + "/" + entry.slug, entry]));
  return (
    <div className="space-y-7">
      <Link href="/admin/encyclopedia" className="text-sm underline">
        All guides
      </Link>
      <header>
        <p className="text-xs font-bold tracking-widest text-orange-700 uppercase dark:text-orange-300">
          Atlas / First edition
        </p>
        <h1 className="font-display mt-2 text-3xl font-bold">
          30 stories ready for editorial review.
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-stone-600 dark:text-stone-400">
          These source-linked candidate drafts are not approved articles. Check every claim against
          the original sources, verify rights and obtain independent review before publishing.
        </p>
      </header>
      {!entries && (
        <p role="alert">Editorial storage unavailable; no publication status is known.</p>
      )}
      {foodKinds.map((kind) => (
        <section key={kind} className="space-y-3">
          <h2 className="text-xl font-bold capitalize">{kind}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {launchBriefs
              .filter((brief) => brief.kind === kind)
              .map((brief) => {
                const entry = byKey.get(brief.kind + "/" + brief.slug);
                return (
                  <article
                    key={brief.slug}
                    className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-stone-950"
                  >
                    <p className="text-xs font-medium text-stone-600 dark:text-stone-400">
                      {entry ? entry.status.replace("_", " ") : "Source-linked candidate"}
                    </p>
                    <h3 className="mt-2 text-lg font-bold">{brief.title}</h3>
                    <p className="my-3 text-sm leading-relaxed">{brief.research}</p>
                    <Link
                      className="text-sm font-semibold text-orange-700 underline dark:text-orange-300"
                      href={
                        entry
                          ? "/admin/encyclopedia/" + entry.id
                          : "/admin/encyclopedia/new?brief=" + brief.slug
                      }
                    >
                      Open draft and citations
                    </Link>
                  </article>
                );
              })}
          </div>
        </section>
      ))}
    </div>
  );
}
