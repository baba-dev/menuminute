import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { ArrowRight } from "lucide-react";
import {
  AtlasArticleHero,
  AtlasArticleSections,
  AtlasBreadcrumbs,
  AtlasFacts,
  AtlasFoodCard,
  AtlasPreviewNotice,
  AtlasSectionHeading,
} from "@/components/encyclopedia/atlas";
import {
  foodKinds,
  foodPath,
  isEditoriallyIndexable,
  type FoodEntry,
  type FoodKind,
} from "@/modules/food-encyclopedia/contracts";
import { getFoodEntry } from "@/modules/food-encyclopedia/pilot";
import {
  getPublishedFoodEntry,
  getPublicFoodRedirect,
  listRelatedPublishedFood,
} from "@/modules/food-encyclopedia/editorial-service";
import { atlasAnalyticsEnabled } from "@/modules/food-encyclopedia/analytics";
import { AtlasArticleView } from "@/components/encyclopedia/atlas-events";
import { safeJsonLd, PUBLIC_ORIGIN } from "@/lib/marketing/seo";

export const dynamic = "force-dynamic";
type Params = Promise<{ kind: string; slug: string }>;
async function resolve(kind: string, slug: string): Promise<FoodEntry | null> {
  if (!foodKinds.some((k) => k === kind) || !slug || slug.length > 90) return null;
  const found = await getPublishedFoodEntry(kind as FoodKind, slug);
  if (found) return found;
  // Pilot pages remain available for local design review only, NEVER in production.
  if (process.env.NODE_ENV !== "production") return getFoodEntry(kind as FoodKind, slug) ?? null;
  return null;
}
export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { kind, slug } = await params;
  const entry = await resolve(kind, slug);
  if (!entry) return { title: "Food guide unavailable", robots: { index: false, follow: false } };
  const indexable = isEditoriallyIndexable(entry);
  return {
    title: entry.title,
    description: entry.description,
    alternates: { canonical: foodPath(entry) },
    robots: { index: indexable, follow: indexable },
    openGraph: {
      title: entry.title + " — The Atlas",
      description: entry.description,
      url: PUBLIC_ORIGIN + foodPath(entry),
      type: "article",
      images: entry.imagePath
        ? [{ url: entry.imagePath, alt: entry.imageAlt ?? entry.title }]
        : undefined,
    },
  };
}
export default async function AtlasEditorialArticle({ params }: { params: Params }) {
  const { kind, slug } = await params;
  if (!foodKinds.some((k) => k === kind)) notFound();
  const entry = await resolve(kind, slug);
  if (!entry) {
    const redirect = await getPublicFoodRedirect(kind as FoodKind, slug);
    if (redirect && redirect !== slug)
      permanentRedirect("/explore/" + kind + "/" + encodeURIComponent(redirect));
    notFound();
  }
  const related =
    entry.status === "published" ? await listRelatedPublishedFood(entry.kind, entry.slug) : [];
  const indexed = isEditoriallyIndexable(entry);
  return (
    <main id="atlas-main" className="atlas-wrap">
      {indexed && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: safeJsonLd({
              "@context": "https://schema.org",
              "@graph": [
                {
                  "@type": "Article",
                  headline: entry.title,
                  description: entry.description,
                  datePublished: entry.publishedAt,
                  dateModified: entry.reviewedAt,
                  author: { "@type": "Organization", name: "MenuMinute Editorial Team" },
                  publisher: { "@type": "Organization", name: "MenuMinute", url: PUBLIC_ORIGIN },
                  mainEntityOfPage: PUBLIC_ORIGIN + foodPath(entry),
                },
                {
                  "@type": "BreadcrumbList",
                  itemListElement: [
                    {
                      "@type": "ListItem",
                      position: 1,
                      name: "Explore",
                      item: PUBLIC_ORIGIN + "/explore",
                    },
                    {
                      "@type": "ListItem",
                      position: 2,
                      name: kind,
                      item: PUBLIC_ORIGIN + "/explore/browse?kind=" + kind,
                    },
                    {
                      "@type": "ListItem",
                      position: 3,
                      name: entry.title,
                      item: PUBLIC_ORIGIN + foodPath(entry),
                    },
                  ],
                },
              ],
            }),
          }}
        />
      )}
      <AtlasBreadcrumbs
        items={[
          {
            label:
              kind === "compare" ? "Comparisons" : kind.charAt(0).toUpperCase() + kind.slice(1),
            href: "/explore/browse?kind=" + kind,
          },
          { label: entry.title },
        ]}
      />
      {!indexed && <AtlasPreviewNotice />}
      {indexed && atlasAnalyticsEnabled() && (
        <AtlasArticleView key={entry.id} kind={entry.kind} slug={entry.slug} />
      )}
      <AtlasArticleHero entry={entry} />
      <AtlasFacts entry={entry} />
      <section className="atlas-quick-answer" aria-label="Quick answer">
        <span className="atlas-kicker">THE SHORT ANSWER</span>
        <h2>What to know</h2>
        <p>{entry.description}</p>
      </section>
      <AtlasArticleSections entry={entry} related={related} analytics={atlasAnalyticsEnabled()} />
      {(kind === "cuisines" || kind === "ingredients") && related.length > 0 && (
        <section className="atlas-content-section">
          <AtlasSectionHeading
            kicker="RELATED CULINARY KNOWLEDGE"
            title="Keep exploring"
            description="Related dishes and ingredients from the reviewed encyclopedia."
          />
          <div className="atlas-card-grid">
            {related.map((item) => (
              <AtlasFoodCard key={item.id} entry={item} />
            ))}
          </div>
        </section>
      )}
      <div style={{ paddingTop: 36 }}>
        <Link href="/explore/browse" className="atlas-more-link">
          Explore more food guides <ArrowRight size={19} aria-hidden="true" />
        </Link>
      </div>
    </main>
  );
}
