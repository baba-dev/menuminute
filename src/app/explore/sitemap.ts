import type { MetadataRoute } from "next";
import { PUBLIC_ORIGIN } from "@/lib/marketing/seo";
import { foodPath } from "@/modules/food-encyclopedia/contracts";
import { listPublishedFoodSitemap } from "@/modules/food-encyclopedia/editorial-service";

export const dynamic = "force-dynamic";

export default async function atlasSitemap(): Promise<MetadataRoute.Sitemap> {
  const rows = await listPublishedFoodSitemap(45000);
  if (!rows.length) return [];
  return [
    { url: PUBLIC_ORIGIN + "/explore", changeFrequency: "weekly", priority: 0.8 },
    { url: PUBLIC_ORIGIN + "/explore/browse", changeFrequency: "weekly", priority: 0.65 },
    ...rows.map((entry) => ({
      url: PUBLIC_ORIGIN + foodPath(entry),
      lastModified: entry.reviewed_at,
      changeFrequency: "monthly" as const,
      priority: 0.65,
    })),
  ];
}
