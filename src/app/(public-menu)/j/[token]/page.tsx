import type { Metadata } from "next";
import { headers } from "next/headers";
import { isIP } from "node:net";
import { notFound } from "next/navigation";
import { JobCardView } from "@/app/(dashboard)/dashboard/tiffin/job-cards/job-card";
import { reserveTiffinPublicSource, reserveTiffinPublicToken } from "@/modules/tiffin/rate-limit";
import { readSharedJobCard } from "@/modules/tiffin/share-links";
import "@/app/(dashboard)/dashboard/tiffin/tiffin.css";
import "@/app/(dashboard)/dashboard/tiffin/job-cards/print.css";

// A shared job card is private operational data behind a bearer link: never indexed, never cached.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Job card",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

const VIEW_LABEL = { prep: "Prep", packing: "Packing", route: "Delivery route" } as const;

export default async function SharedJobCardPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  // Pages see the proxy's x-real-ip (same trust as the public menu SSR admission); anything else
  // shares one strict bucket.
  const ip = (await headers()).get("x-real-ip");
  const source = ip && isIP(ip) !== 0 ? ip : "unknown";
  let allowed: boolean;
  try {
    allowed =
      (await reserveTiffinPublicSource("job", source)) &&
      (/^[0-9a-f]{64}$/.test(token) ? await reserveTiffinPublicToken("job", source, token) : true);
  } catch {
    // The limiter fails closed.
    return (
      <main className="tiffin-shell">
        <p role="alert">This job card is temporarily unavailable. Try again shortly.</p>
      </main>
    );
  }
  if (!allowed) {
    return (
      <main className="tiffin-shell">
        <p role="alert">Too many requests. Please try again in a minute.</p>
      </main>
    );
  }
  const shared = await readSharedJobCard(token);
  if (!shared) notFound();
  const card = {
    date: shared.date,
    slotKind: shared.slotKind,
    locked: shared.locked,
    cutoffAt: shared.cutoffAt,
    pendingCount: shared.pendingCount,
    meals: shared.meals,
    bookingCount: shared.bookingCount,
    truncated: shared.truncated,
    prepStale: shared.prepStale,
    prep: shared.prep ?? { combos: [], dishes: [], addons: [] },
    packing: (shared.packing ?? []).map((row) => ({ ...row, status: "", notes: null })),
    route: shared.route ?? null,
    routeLocked: false,
    routeRestricted: false,
  };
  return (
    <main className="tiffin-shell">
      <h1 className="tiffin-noprint">{shared.outletName}</h1>
      <JobCardView
        card={card}
        view={shared.view}
        currency={shared.currency}
        title={`${VIEW_LABEL[shared.view]} · ${shared.slotKind === "lunch" ? "Lunch" : "Dinner"} · ${shared.date}`}
      />
      <p className="tiffin-hint tiffin-noprint">
        Read-only link from {shared.outletName}. It stops working after the meal or when the owner
        revokes it. Do not forward it: it may show customer details.
      </p>
    </main>
  );
}
