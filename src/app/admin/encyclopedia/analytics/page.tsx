import Link from "next/link";
import { verifySuperAdmin } from "@/lib/admin-guard";
import { getEditorialMetrics } from "@/modules/food-encyclopedia/metrics";

export const dynamic = "force-dynamic";
export const metadata = { title: "Atlas analytics", robots: { index: false, follow: false } };
export default async function AtlasAnalytics() {
  const actor = await verifySuperAdmin();
  const metrics = await getEditorialMetrics(actor).catch(() => null);
  return (
    <div className="space-y-6">
      <Link href="/admin/encyclopedia" className="text-sm font-semibold underline">
        Editorial Studio
      </Link>
      <header>
        <p className="text-xs font-bold tracking-widest text-orange-700 uppercase dark:text-orange-300">
          Atlas / Operations
        </p>
        <h1 className="font-display mt-2 text-3xl font-bold">Editorial intelligence</h1>
        <p className="mt-2 text-sm text-stone-600 dark:text-stone-400">
          Live library and research pipeline counts. No visitor tracking or invented conversion
          statistics.
        </p>
      </header>
      {!metrics ? (
        <p role="alert">Editorial metrics are temporarily unavailable.</p>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Drafts", metrics.drafts],
            ["In review", metrics.inReview],
            ["Approved", metrics.approved],
            ["Public guides", metrics.published],
            ["Review due (365 days)", metrics.stale],
            ["Research completed", metrics.researchCompleted],
            ["Research pending", metrics.researchPending],
            ["Research failed", metrics.researchFailed],
          ].map(([label, value]) => (
            <section
              key={label}
              className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-stone-950"
            >
              <h2 className="text-sm font-semibold text-stone-600 dark:text-stone-400">{label}</h2>
              <p className="mt-3 text-3xl font-bold tabular-nums">{value}</p>
            </section>
          ))}
        </div>
      )}
      <section className="rounded-2xl border border-stone-200 p-5 dark:border-stone-800">
        <h2 className="text-lg font-bold">Search visibility</h2>
        <p className="mt-2 text-sm">
          Search Console is not connected. Verify the domain and submit the Atlas sitemap in Search
          Console before reporting search metrics.
        </p>
        <Link href="/explore/sitemap.xml" className="mt-3 inline-block text-sm underline">
          Inspect published-only sitemap
        </Link>
      </section>
    </div>
  );
}
