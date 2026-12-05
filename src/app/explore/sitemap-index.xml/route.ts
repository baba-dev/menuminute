import { PUBLIC_ORIGIN } from "@/lib/marketing/seo";
import { countPublishedFoodSitemap } from "@/modules/food-encyclopedia/editorial-service";

export const dynamic = "force-dynamic";
export async function GET() {
  const count = await countPublishedFoodSitemap();
  if (count === null || count > 2250000000)
    return new Response("Sitemap temporarily unavailable", {
      status: 503,
      headers: { "retry-after": "60" },
    });
  const pages = Math.max(1, Math.ceil(count / 45000));
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    Array.from(
      { length: pages },
      (_, page) =>
        "<sitemap><loc>" +
        PUBLIC_ORIGIN +
        (page === 0 ? "/explore/sitemap.xml" : "/explore/sitemaps/" + page + ".xml") +
        "</loc></sitemap>"
    ).join("") +
    "</sitemapindex>";
  return new Response(xml, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}
