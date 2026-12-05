import Link from "next/link";
import { notFound } from "next/navigation";
import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { getEditorialDetail } from "@/modules/food-encyclopedia/editorial-service";
import { getStoredRevision } from "@/modules/food-encyclopedia/revisions";
import type { FoodDraft } from "@/modules/food-encyclopedia/editorial-contracts";

const fields = [
  "title",
  "description",
  "facts",
  "sections",
  "sourceUrls",
  "aliases",
  "relatedSlugs",
  "relatedEntries",
  "imagePath",
  "imageAlt",
  "caution",
  "eyebrow",
  "tint",
] as const satisfies readonly (keyof FoodDraft)[];
const labels: Record<(typeof fields)[number], string> = {
  title: "Title",
  description: "Short answer",
  facts: "Facts",
  sections: "Article sections",
  sourceUrls: "Sources",
  aliases: "Aliases",
  relatedSlugs: "Related topics",
  relatedEntries: "Typed relationships",
  imagePath: "Artwork",
  imageAlt: "Image alternative text",
  caution: "Dietary caution",
  eyebrow: "Eyebrow",
  tint: "Artwork tint",
};
function FieldValue({ value }: { value: unknown }) {
  if (typeof value === "string")
    return <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{value}</p>;
  if (value === undefined || value === null)
    return <p className="text-sm text-stone-500">Not supplied</p>;
  return (
    <pre className="text-xs leading-relaxed break-words whitespace-pre-wrap">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}
export async function CompareRevisions({
  id,
  left,
  right,
  basePath,
}: {
  id: string;
  left?: string;
  right?: string;
  basePath: "/editorial" | "/admin/encyclopedia";
}) {
  const actor = await verifyEditorialActor();
  const entry = await getEditorialDetail(actor, id);
  if (!entry) notFound();
  const versions = entry.versions;
  const choose = (requested: string | undefined, fallback: string | undefined) =>
    requested && versions.some((v) => v.id === requested) ? requested : fallback;
  const a = choose(left, entry.publishedRevisionId ?? versions[1]?.id ?? versions[0]?.id);
  const b = choose(right, versions[0]?.id);
  const revisions =
    a && b
      ? await Promise.all([getStoredRevision(actor, id, a), getStoredRevision(actor, id, b)])
      : null;
  const first = revisions?.[0];
  const second = revisions?.[1];
  const changed =
    first && second
      ? fields.filter(
          (field) => JSON.stringify(first.content[field]) !== JSON.stringify(second.content[field])
        )
      : [];
  return (
    <div className="space-y-6">
      <Link href={basePath + "/" + id} className="text-sm font-semibold underline">
        Back to guide
      </Link>
      <header>
        <p className="text-xs font-bold tracking-widest text-orange-700 uppercase dark:text-orange-300">
          Atlas / Revision inspector
        </p>
        <h1 className="font-display mt-2 text-3xl font-bold">Compare immutable revisions</h1>
        <p className="mt-2 text-sm text-stone-600 dark:text-stone-400">
          {entry.title}. Read-only inspection; publication still requires independent approval and
          step-up.
        </p>
      </header>
      <form className="grid items-end gap-4 sm:grid-cols-[1fr_1fr_auto]">
        {[
          ["left", a],
          ["right", b],
        ].map(([name, value]) => (
          <label key={name} className="text-sm font-semibold capitalize">
            {name} revision
            <select
              name={name}
              defaultValue={value}
              className="mt-1 block w-full rounded-xl border border-stone-300 bg-white p-3 dark:border-stone-700 dark:bg-stone-900"
            >
              {versions.map((v) => (
                <option key={v.id} value={v.id}>
                  v{v.version}
                  {v.approved ? " · Approved" : ""}
                  {v.id === entry.publishedRevisionId ? " · Public" : ""}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button className="rounded-xl bg-orange-700 px-5 py-3 text-sm font-semibold text-white">
          Compare
        </button>
      </form>
      {!first || !second ? (
        <p role="status">Save a revision before comparing.</p>
      ) : (
        <div className="space-y-4">
          <p role="status" className="rounded-xl bg-stone-100 p-4 text-sm dark:bg-stone-800">
            {changed.length} changed fields. Revision v{first.version} compared with v
            {second.version}.
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {[first, second].map((revision, index) => (
              <div
                className="min-w-0 rounded-xl border border-stone-200 p-4 dark:border-stone-800"
                key={index}
              >
                <strong>
                  v{revision.version} · {revision.approved ? "Approved" : "Unapproved"}
                </strong>
                <p className="mt-2 font-mono text-xs break-all">{revision.digest}</p>
              </div>
            ))}
          </div>
          {fields.map((field) => (
            <section
              key={field}
              className="rounded-2xl border border-stone-200 p-4 dark:border-stone-800"
            >
              <h2 className="mb-3 font-bold">
                {labels[field]}{" "}
                {changed.includes(field) && (
                  <span className="ml-2 rounded bg-orange-100 px-2 py-1 text-xs text-orange-900 dark:bg-orange-950 dark:text-orange-200">
                    Changed
                  </span>
                )}
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {[first, second].map((revision, index) => (
                  <div key={index} className="min-w-0 rounded-lg bg-stone-50 p-3 dark:bg-stone-900">
                    <FieldValue value={revision.content[field]} />
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
