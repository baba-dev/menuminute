import { PUBLIC_ORIGIN } from "@/lib/marketing/seo";
import { foodPath } from "@/modules/food-encyclopedia/contracts";
import { listPublishedFoodSitemap } from "@/modules/food-encyclopedia/editorial-service";

export const dynamic = "force-dynamic";
export async function GET(_request: Request, { params }: { params: Promise<{ page: string }> }) {
  const { page } = await params;
  if (!/^[1-9][0-9]{0,4}\.xml$/.test(page)) return new Response(null, { status: 404 });
  const index = Number(page.slice(0, -4));
  if (index >= 50000) return new Response(null, { status: 404 });
  const rows = await listPublishedFoodSitemap(45000, index * 45000);
  if (!rows.length) return new Response(null, { status: 404 });
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
    rows
      .map(
        (row) =>
          "<url><loc>" +
          PUBLIC_ORIGIN +
          foodPath(row) +
          "</loc><lastmod>" +
          new Date(row.reviewed_at).toISOString() +
          "</lastmod></url>"
      )
      .join("") +
    "</urlset>";
  return new Response(xml, {
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "cache-control": "public, max-age=300",
    },
  });
}
