import { notFound } from "next/navigation";
import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { getEditorialDetail } from "@/modules/food-encyclopedia/editorial-service";
import { PublicationScheduler } from "@/components/encyclopedia/publication-scheduler";
import { getPublicationSchedule } from "@/modules/food-encyclopedia/scheduling";
import { editorialCan } from "@/modules/food-encyclopedia/roles";
import { newEditorialDraft } from "@/modules/food-encyclopedia/editorial-template";
import { EditorialEditor } from "@/app/admin/encyclopedia/editor";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const actor = await verifyEditorialActor();
  const { id } = await params;
  const entry = await getEditorialDetail(actor, id);
  if (!entry) notFound();
  const schedule = await getPublicationSchedule(actor, id);
  return (
    <>
      <PublicationScheduler
        id={id}
        version={entry.version}
        approved={entry.status === "approved"}
        canPublish={editorialCan(actor.roles, "publish")}
        schedule={schedule}
      />
      <EditorialEditor
        initial={entry.draft ?? newEditorialDraft(entry.kind, entry.slug)}
        id={id}
        version={entry.version}
        status={entry.status}
        versions={entry.versions}
        publishedRevisionId={entry.publishedRevisionId}
        basePath="/editorial"
        roles={actor.roles}
      />
    </>
  );
}
