import Link from "next/link";
import { notFound } from "next/navigation";
import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { getResearchSources } from "@/modules/food-encyclopedia/research-service";
import { editorialCan } from "@/modules/food-encyclopedia/roles";
import { requestResearch } from "@/app/admin/encyclopedia/research/actions";
import { getResearchConfig } from "@/modules/food-encyclopedia/research-config";

const field =
  "w-full rounded-xl border border-stone-300 bg-white p-3 text-sm dark:border-stone-700 dark:bg-stone-950";
export async function SourceCandidates({
  id,
  basePath,
}: {
  id: string;
  basePath: "/editorial" | "/admin/encyclopedia";
}) {
  const actor = await verifyEditorialActor();
  const result = await getResearchSources(actor, id);
  if (!result) notFound();
  return (
    <div className="space-y-6">
      <Link className="text-sm font-semibold underline" href={basePath + "/research"}>
        Research desk
      </Link>
      <header>
        <p className="text-xs font-bold tracking-widest text-orange-700 uppercase dark:text-orange-300">
          Research / Unverified leads
        </p>
        <h1 className="font-display mt-2 text-3xl font-bold">{result.topic.title}</h1>
        <p className="mt-2 text-sm">
          Check the original pages for relevance, independent authorship and licensing. Snippets
          must not be copied into a published guide.
        </p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2">
        {result.sources.map((source) => (
          <article
            key={source.url}
            className="rounded-xl border border-stone-200 p-4 dark:border-stone-800"
          >
            <h2 className="font-bold">{source.title}</h2>
            <a
              href={source.url}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="my-2 block text-sm break-all text-orange-700 underline dark:text-orange-300"
            >
              {source.url}
            </a>
            <p className="text-sm">{source.snippet}</p>
          </article>
        ))}
      </div>
      {editorialCan(actor.roles, "research") && getResearchConfig() && (
        <form
          action={requestResearch.bind(null, basePath)}
          className="space-y-4 rounded-2xl border border-stone-200 p-5 dark:border-stone-800"
        >
          <h2 className="text-xl font-bold">Generate from independently checked references</h2>
          <input type="hidden" name="title" value={result.topic.title} />
          <input type="hidden" name="slug" value={result.topic.slug} />
          <input type="hidden" name="kind" value={result.topic.kind} />
          {[1, 2].map((index) => (
            <fieldset key={index} className="space-y-2">
              <legend className="font-semibold">Reference {index}</legend>
              <label className="block text-sm">
                Choose source
                <select
                  name={"url" + index}
                  required
                  defaultValue={result.sources[index - 1]?.url ?? ""}
                  className={field}
                >
                  <option value="">Choose one</option>
                  {result.sources.map((source) => (
                    <option key={source.url} value={source.url}>
                      {source.title}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                Original notes after reading
                <textarea
                  name={"notes" + index}
                  rows={5}
                  required
                  minLength={80}
                  maxLength={3000}
                  className={field}
                />
              </label>
            </fieldset>
          ))}
          <button className="rounded-xl bg-orange-700 px-4 py-3 font-semibold text-white">
            Queue draft generation
          </button>
          <p className="text-xs">
            Complete a fresh step-up before submitting. The generated article still requires
            independent review.
          </p>
        </form>
      )}
    </div>
  );
}
