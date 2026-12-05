import type { Metadata } from "next";
import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { editorialCan } from "@/modules/food-encyclopedia/roles";
import { EditorialEditor } from "@/app/admin/encyclopedia/editor";
import { launchBriefs, draftFromLaunchBrief } from "@/modules/food-encyclopedia/launch-briefs";
import { getLaunchDraft } from "@/modules/food-encyclopedia/launch-drafts";
import { getResearchDraft } from "@/modules/food-encyclopedia/research-service";
import { notFound } from "next/navigation";
import { newEditorialDraft } from "@/modules/food-encyclopedia/editorial-template";
import { catalogueCandidates, draftFromCandidate } from "@/modules/food-encyclopedia/catalogue";
export const metadata: Metadata = {
  title: "New food guide | Editorial Studio",
  robots: { index: false },
};
export default async function NewFoodGuidePage({
  searchParams,
}: {
  searchParams: Promise<{ candidate?: string; research?: string; brief?: string }>;
}) {
  const actor = await verifyEditorialActor();
  if (!editorialCan(actor.roles, "create")) notFound();
  const params = await searchParams;
  const candidate = catalogueCandidates.find((x) => x.id === params.candidate);
  const brief = launchBriefs.find((item) => item.slug === params.brief);
  const research = params.research ? await getResearchDraft(actor, params.research) : null;
  if (params.research && !research) notFound();
  return (
    <EditorialEditor
      initial={
        research ??
        (brief
          ? (getLaunchDraft(brief.slug) ?? draftFromLaunchBrief(brief))
          : candidate
            ? draftFromCandidate(candidate)
            : newEditorialDraft())
      }
      id={null}
      version={0}
      status="draft"
      versions={[]}
      publishedRevisionId={null}
      basePath="/editorial"
      roles={actor.roles}
    />
  );
}
