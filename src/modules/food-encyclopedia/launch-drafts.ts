import { FoodDraftSchema, type FoodDraft } from "./editorial-contracts";
import { launchAliases } from "./launch-aliases";
import { launchBriefs } from "./launch-briefs";
import dishes from "./launch-dishes.json";
import reference from "./launch-reference.json";

/** Private, source-linked candidates. No publication, approval or image rights are implied. */
const candidates = new Map([...dishes, ...reference].map((item) => [item.slug, item]));

export function getLaunchDraft(slug: string): FoodDraft | null {
  const brief = launchBriefs.find((item) => item.slug === slug);
  const candidate = candidates.get(slug);
  if (!brief || !candidate) return null;
  return FoodDraftSchema.parse({
    ...candidate,
    kind: brief.kind,
    title: brief.title,
    eyebrow: "ATLAS / FOOD KNOWLEDGE",
    tint: "cream",
    aliases: [...(launchAliases[slug] ?? [])],
    relatedSlugs: [],
  });
}
