import Link from "next/link";
import { verifyEditorialActor } from "@/modules/food-encyclopedia/role-service";
import { listEditorialEntries } from "@/modules/food-encyclopedia/editorial-service";

export default async function EditorialLibrary({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string }>;
}) {
  const actor = await verifyEditorialActor();
  const { q, status } = await searchParams;
  const entries = await listEditorialEntries(actor, q ?? "", status ?? "").catch(() => null);
  return (
    <div className="space-y-6">
      <header>
        <p className="text-xs font-bold tracking-widest text-orange-700 uppercase dark:text-orange-300">
          Editorial library
        </p>
        <h1 className="font-display mt-2 text-3xl font-bold">Stories in progress.</h1>
      </header>
      <form className="flex flex-wrap gap-3" role="search">
        <label className="min-w-48 flex-1">
          Search
          <input
            name="q"
            defaultValue={q ?? ""}
            maxLength={100}
            className="block w-full rounded-xl border border-stone-300 bg-white p-3 dark:border-stone-700 dark:bg-stone-900"
          />
        </label>
        <label>
          Status
          <select
            name="status"
            defaultValue={status ?? ""}
            className="block rounded-xl border border-stone-300 bg-white p-3 dark:border-stone-700 dark:bg-stone-900"
          >
            {["", "draft", "in_review", "approved", "published", "archived"].map((value) => (
              <option key={value} value={value}>
                {value || "All"}
              </option>
            ))}
          </select>
        </label>
        <button className="self-end rounded-xl bg-orange-700 px-5 py-3 font-semibold text-white">
          Filter
        </button>
      </form>
      {!entries && <p role="alert">Library unavailable.</p>}
      {entries?.length === 0 && <p>No matching entries.</p>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {entries?.map((entry) => (
          <article
            className="rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-stone-900"
            key={entry.id}
          >
            <p className="text-xs text-stone-600 capitalize dark:text-stone-400">
              {entry.kind} / {entry.status.replace("_", " ")}
            </p>
            <h2 className="mt-2 text-lg font-bold">{entry.title}</h2>
            <p className="my-2 text-xs">
              Revision {entry.version} ·{" "}
              {entry.hasPublishedVersion ? "Has a public version" : "Not public"}
            </p>
            <Link
              href={"/editorial/" + entry.id}
              className="font-semibold text-orange-700 underline dark:text-orange-300"
            >
              Open guide
            </Link>
          </article>
        ))}
      </div>
    </div>
  );
}
