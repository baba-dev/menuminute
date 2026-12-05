import Link from "next/link";
import { verifySuperAdmin } from "@/lib/admin-guard";
import { atlasAnalyticsEnabled, getAtlasAnalytics } from "@/modules/food-encyclopedia/analytics";
import {
  getSearchConsoleReport,
  searchConsoleConfigured,
} from "@/modules/food-encyclopedia/search-console";
import { getEditorialMetrics } from "@/modules/food-encyclopedia/metrics";

export const dynamic = "force-dynamic";
export const metadata = { title: "Atlas analytics", robots: { index: false, follow: false } };
export default async function AtlasAnalytics() {
  const actor = await verifySuperAdmin();
  const metrics = await getEditorialMetrics(actor).catch(() => null);
  const [traffic, searchConsole] = await Promise.all([
    getAtlasAnalytics({ userId: actor.id, sessionId: actor.sessionId }).catch(() => null),
    getSearchConsoleReport(),
  ]);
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
          Live library and research pipeline counts, alongside optional aggregate Atlas events.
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
      <section className="space-y-4 rounded-2xl border border-stone-200 p-5 dark:border-stone-800">
        <h2 className="text-lg font-bold">Atlas traffic and acquisition · last 28 days UTC</h2>
        {!atlasAnalyticsEnabled() && (
          <p className="text-sm">
            Collection disabled. Historical totals, if present, are retained.
          </p>
        )}
        {traffic ? (
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ["Article view events", traffic.views],
              ["Registration link clicks", traffic.clicks],
              ["Atlas-tagged new account landings", traffic.accounts],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-stone-100 p-4 dark:bg-stone-900">
                <p className="text-sm">{label}</p>
                <strong className="text-2xl tabular-nums">{value}</strong>
              </div>
            ))}
          </div>
        ) : (
          <p role="alert">Aggregate event storage unavailable.</p>
        )}
        <p className="text-xs text-stone-500">
          Events are approximate, not unique visitors or verified causal conversions. The account
          metric requires an authenticated account created in the preceding 24 hours and is
          deduplicated.
        </p>
      </section>
      <section className="rounded-2xl border border-stone-200 p-5 dark:border-stone-800">
        <h2 className="text-lg font-bold">Search visibility</h2>
        {searchConsole ? (
          <div className="mt-4 space-y-4">
            <p className="text-sm">
              {searchConsole.startDate} – {searchConsole.endDate} · Google Search final data, Atlas
              URLs only
            </p>
            <div className="grid gap-3 sm:grid-cols-4">
              {[
                ["Clicks", searchConsole.clicks.toLocaleString("en-US")],
                ["Impressions", searchConsole.impressions.toLocaleString("en-US")],
                ["CTR", (searchConsole.ctr * 100).toFixed(2) + "%"],
                ["Average position", searchConsole.position?.toFixed(1) ?? "—"],
              ].map(([label, value]) => (
                <div key={label} className="rounded-xl bg-stone-100 p-4 dark:bg-stone-900">
                  <p className="text-sm">{label}</p>
                  <strong className="text-2xl tabular-nums">{value}</strong>
                </div>
              ))}
            </div>
            <div className="max-h-64 overflow-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr>
                    <th className="p-2">Date</th>
                    <th className="p-2">Clicks</th>
                    <th className="p-2">Impressions</th>
                  </tr>
                </thead>
                <tbody>
                  {searchConsole.days.map((row) => (
                    <tr
                      key={row.keys[0]}
                      className="border-t border-stone-200 dark:border-stone-800"
                    >
                      <td className="p-2">{row.keys[0]}</td>
                      <td className="p-2">{row.clicks}</td>
                      <td className="p-2">{row.impressions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-sm">
            {searchConsoleConfigured()
              ? "Search Console could not be read. Check the verified property's read-only access and provider status."
              : "Search Console is not configured. Verify the property and grant a dedicated read-only service account access before enabling."}
          </p>
        )}
        <Link href="/explore/sitemap-index.xml" className="mt-3 inline-block text-sm underline">
          Inspect published-only sitemap
        </Link>
      </section>
    </div>
  );
}
