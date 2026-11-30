import type { Metadata } from "next";
import { headers } from "next/headers";
import { isIP } from "node:net";
import { notFound } from "next/navigation";
import { reserveTiffinPublicSource, reserveTiffinPublicToken } from "@/modules/tiffin/rate-limit";
import { readSubscriber } from "@/modules/tiffin/subscriptions";
import { SubscriberPage } from "./subscriber-view";
import "@/app/(dashboard)/dashboard/tiffin/tiffin.css";

// A private link to one subscriber's meals: never indexed, cached or sent as a referrer.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your meals",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

export default async function SubscriberRoute({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // SSR pages see the proxy's x-real-ip (the trust level of the public menu pages); other values share a strict bucket.
  const ip = (await headers()).get("x-real-ip");
  const source = ip && isIP(ip) !== 0 ? ip : "unknown";
  let allowed: boolean;
  try {
    allowed =
      (await reserveTiffinPublicSource("sub", source)) &&
      (/^[0-9a-f]{64}$/.test(token) ? await reserveTiffinPublicToken("sub", source, token) : true);
  } catch {
    return (
      <main className="tiffin-shell">
        <p role="alert">This page is temporarily unavailable. Try again shortly.</p>
      </main>
    );
  }
  if (!allowed)
    return (
      <main className="tiffin-shell">
        <p role="alert">Too many requests. Please try again in a minute.</p>
      </main>
    );
  const view = await readSubscriber(token);
  if (!view) notFound();
  return (
    <main className="tiffin-shell">
      <SubscriberPage token={token} initial={view} />
    </main>
  );
}
