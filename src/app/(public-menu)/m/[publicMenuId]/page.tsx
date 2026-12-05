import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { publicMenuAtlasLinks } from "@/modules/food-encyclopedia/menu-reference";
import { coverFor } from "@/modules/menu-product/public-presentation";
import { publicProduct } from "@/modules/menu-product/service";
import { admitPublicMenuRender } from "@/modules/menu-product/public-ssr-admission";
import { PublicMenu } from "@/components/menu-product/public-menu";
import { GuestOfflineCoordinator } from "@/components/pwa/guest-offline-coordinator";
import { pwaOperationalEnabledForOutlet } from "@/lib/pwa/rollout";
import { env } from "@/lib/config/env";
import { tiffinNavEnabled } from "@/modules/tiffin/dashboard-access";
import { publicDishRatings, type DishRatings } from "@/modules/reviews/service";

// Must stay dynamic: the page depends on ?lang=, embeds the request time for opening
// hours, and publicProduct re-checks QR revocation in PostgreSQL on every request.
// Caching lives in the Redis layer (modules/menu-product/cache.ts), not the route.
export const dynamic = "force-dynamic";
type Props = {
  params: Promise<{ publicMenuId: string }>;
  searchParams: Promise<{ lang?: string }>;
};
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  if (!(await admitPublicMenuRender()))
    return { title: "Menu temporarily unavailable", robots: { index: false, follow: false } };
  const data = await publicProduct((await params).publicMenuId, (await searchParams).lang);
  if (!data) return { title: "Menu unavailable", robots: { index: false, follow: false } };
  const headline = data.menus[0]?.document.presentation?.headline;
  const description =
    headline ||
    "Explore the digital menu from " +
      data.outlet.name +
      ". Browse dishes and restaurant-supplied descriptions.";
  const { publicMenuId } = await params;
  return {
    title: data.outlet.name + " — Digital Menu",
    description,
    // ?lang= variants canonicalise to the base menu URL so they are not indexed as duplicates.
    alternates: { canonical: "/m/" + publicMenuId },
    openGraph: {
      type: "website",
      url: "/m/" + publicMenuId,
      title: data.outlet.name + " — Digital Menu",
      description,
      images: [
        {
          url: coverFor(data.menus[0]?.document),
          width: 2172,
          height: 724,
          alt: "Restaurant menu cover",
        },
      ],
    },
  };
}
export default async function Page({ params, searchParams }: Props) {
  if (!(await admitPublicMenuRender())) notFound();
  const { publicMenuId } = await params;
  const { lang } = await searchParams;
  const data = await publicProduct(publicMenuId, lang);
  if (!data) notFound();
  // A tiffin outlet (flag on) shows its weekly menu; every other outlet renders as before.
  if (tiffinNavEnabled(data.outlet.outletType)) redirect("/m/" + publicMenuId + "/week");
  // Ratings are decoration: a failure must never take the menu down.
  let ratings: DishRatings = {};
  if (env.PUBLIC_DINER_REVIEWS_ENABLED && !data.outlet.isDemoData) {
    try {
      ratings = await publicDishRatings(publicMenuId);
    } catch {
      ratings = {};
    }
  }
  const atlasLinks = await publicMenuAtlasLinks(data);
  return (
    <>
      <GuestOfflineCoordinator
        enabled={pwaOperationalEnabledForOutlet(data.outlet.id)}
        token={publicMenuId}
        locale={data.locale ?? null}
      />
      <PublicMenu
        key={data.locale ?? "canonical"}
        initial={data}
        token={publicMenuId}
        deviceMemory={env.PUBLIC_DINER_DEVICE_ENABLED}
        ratings={ratings}
        atlasLinks={atlasLinks}
        reviewsEnabled={env.PUBLIC_DINER_REVIEWS_ENABLED && !data.outlet.isDemoData}
      />
    </>
  );
}
