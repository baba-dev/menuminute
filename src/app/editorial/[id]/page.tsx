import { notFound } from "next/navigation";
import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { getEditorialDetail } from "@/modules/food-encyclopedia/editorial-service";
import { newEditorialDraft } from "@/modules/food-encyclopedia/editorial-template";
import { EditorialEditor } from "@/app/admin/encyclopedia/editor";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const actor = await verifyEditorialActor();
  const { id } = await params;
  const entry = await getEditorialDetail(actor, id);
  if (!entry) notFound();
  return <EditorialEditor initial={entry.draft ?? newEditorialDraft(entry.kind, entry.slug)} id={id} version={entry.version} status={entry.status} versions={entry.versions} publishedRevisionId={entry.publishedRevisionId} basePath="/editorial" roles={actor.roles} />;
}
