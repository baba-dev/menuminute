import Link from "next/link";
import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { editorialCan } from "@/modules/food-encyclopedia/roles";
import { listResearch } from "@/modules/food-encyclopedia/research-service";
import { foodKinds } from "@/modules/food-encyclopedia/contracts";
import { requestResearch } from "./actions";
import { getResearchConfig, getDiscoveryConfig } from "@/modules/food-encyclopedia/research-config";

const field =
  "w-full rounded-xl border border-stone-300 bg-white p-3 text-sm dark:border-stone-700 dark:bg-stone-950";
export default async function ResearchDesk({
  searchParams,
  basePath = "/admin/encyclopedia",
}: {
  searchParams: Promise<{ error?: string }>;
  basePath?: "/admin/encyclopedia" | "/editorial";
}) {
  const actor = await verifyEditorialActor();
  const params = await searchParams;
  const enabled = getResearchConfig() !== null;
  const discoveryEnabled = getDiscoveryConfig() !== null;
  const jobs = await listResearch(actor).catch(() => null);
  return (
    <div className="space-y-6">
      <Link href={basePath} className="text-sm font-semibold underline">
        All guides
      </Link>
      <header>
        <p className="text-xs font-bold tracking-widest text-orange-700 uppercase dark:text-orange-300">
          Atlas / Research lab
        </p>
        <h1 className="font-display mt-2 text-3xl font-bold">Evidence before prose.</h1>
        <p className="mt-2 text-sm text-stone-600 dark:text-stone-400">
          Supply your own verified source notes. AI creates a candidate only; independent editorial
          approval remains mandatory.
        </p>
      </header>
      {params.error && (
        <p role="alert">
          Request rejected. Verify step-up, input, provider configuration and daily budget.
        </p>
      )}
      {!enabled && (
        <p role="status">
          Research generation is disabled or its provider and spending limits are not configured.
        </p>
      )}
      <p className="text-sm text-stone-600 dark:text-stone-400">
        One-time step-up required for each job. Maximum ten queued requests per rolling 24 hours; a
        monetary reservation is required before each provider call. Failed jobs are not
        automatically retried.
      </p>
      {!jobs && <p role="alert">Research storage is unavailable.</p>}
      <form
        action={requestResearch.bind(null, basePath)}
        className="space-y-4 rounded-2xl border border-stone-200 bg-stone-50 p-5 dark:border-stone-800 dark:bg-stone-900"
      >
        <h2 className="text-xl font-bold">Discover source candidates</h2>
        <p className="text-sm text-stone-600 dark:text-stone-400">
          Search approved public publishers. Search excerpts are leads, not verified sources. Open
          the original references and add your own research notes before generating an article.
        </p>
        <fieldset
          disabled={!discoveryEnabled || !jobs || !editorialCan(actor.roles, "research")}
          className="grid gap-3 sm:grid-cols-3"
        >
          <input type="hidden" name="mode" value="discover" />
          <label className="text-sm">
            Topic
            <input className={field} name="title" required maxLength={100} />
          </label>
          <label className="text-sm">
            Slug
            <input
              className={field}
              name="slug"
              required
              maxLength={90}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
            />
          </label>
          <label className="text-sm">
            Kind
            <select className={field} name="kind">
              {foodKinds.map((kind) => (
                <option key={kind}>{kind}</option>
              ))}
            </select>
          </label>
          <button className="rounded-xl bg-orange-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40">
            Queue source discovery
          </button>
        </fieldset>
        {!discoveryEnabled && (
          <p className="text-xs">
            Source discovery is disabled until a search subscription, host allowlist and spend
            tariff are configured.
          </p>
        )}
      </form>
      <form
        action={requestResearch.bind(null, basePath)}
        className="space-y-4 rounded-2xl border border-stone-200 p-5 dark:border-stone-800"
      >
        <fieldset
          disabled={!enabled || !jobs || !editorialCan(actor.roles, "research")}
          className="space-y-4"
        >
          <label className="block">
            Topic
            <input className={field} name="title" required maxLength={100} />
          </label>
          <label className="block">
            Canonical slug
            <input
              className={field}
              name="slug"
              required
              maxLength={90}
              pattern="[a-z0-9]+(-[a-z0-9]+)*"
            />
          </label>
          <label className="block">
            Kind
            <select className={field} name="kind">
              {foodKinds.map((kind) => (
                <option key={kind}>{kind}</option>
              ))}
            </select>
          </label>
          {[1, 2].map((i) => (
            <fieldset
              key={i}
              className="space-y-2 rounded-xl border border-stone-200 p-3 dark:border-stone-800"
            >
              <legend className="font-semibold">Source {i}</legend>
              <label className="block">
                HTTPS reference
                <input className={field} name={"url" + i} type="url" required maxLength={1000} />
              </label>
              <label className="block">
                Original research notes (not private data)
                <textarea
                  className={field}
                  name={"notes" + i}
                  required
                  minLength={80}
                  maxLength={3000}
                  rows={5}
                />
              </label>
            </fieldset>
          ))}
          <button className="rounded-xl bg-orange-700 px-5 py-3 font-semibold text-white">
            Queue one generation
          </button>
        </fieldset>
      </form>
      <section className="space-y-3">
        <h2 className="text-xl font-bold">Recent jobs</h2>
        {jobs?.length === 0 && <p>No research jobs yet.</p>}
        {jobs?.map((job) => (
          <div
            key={job.id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-stone-200 p-4 dark:border-stone-800"
          >
            <div>
              <strong>{job.title}</strong>
              <p className="text-sm capitalize">
                {job.mode === "discover" ? "Source discovery" : "Draft generation"} · {job.status}
              </p>
            </div>
            {job.status === "completed" && job.mode === "discover" && (
              <Link
                className="underline"
                href={basePath + "/research/" + encodeURIComponent(job.id)}
              >
                Inspect sources
              </Link>
            )}
            {job.status === "completed" &&
              job.mode !== "discover" &&
              editorialCan(actor.roles, "create") && (
                <Link
                  className="underline"
                  href={basePath + "/new?research=" + encodeURIComponent(job.id)}
                >
                  Open candidate
                </Link>
              )}
          </div>
        ))}
      </section>
    </div>
  );
}
