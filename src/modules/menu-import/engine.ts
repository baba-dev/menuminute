import type { Pool } from "pg";
import { importId, parseImportCandidate } from "./contracts";
import { digest, getPrivateSource } from "./storage";
import {
  extractNvidiaCandidate,
  importEngineEnabled,
  importProvider,
  NvidiaExtractionError,
  type Meter,
} from "./nvidia";

const HEARTBEAT_MS = 15_000;
/** A failure that happened before any provider request, with the code the owner is shown. */
class ImportFailure extends Error {
  constructor(readonly code: "engine_unavailable" | "source_unavailable") {
    super(code);
  }
}
type Work = {
  done?: boolean;
  active?: boolean;
  importId?: string;
  currency?: string;
  executionToken?: string;
  sources?: Array<{ id: string; pageIndex: number; key: string; sha: string }>;
};

/** Worker role has no direct SELECT on private import/source/tenant tables. */
export async function processImport(
  pool: Pool,
  eventId: string,
  organizationId: string,
  extractor: typeof extractNvidiaCandidate = extractNvidiaCandidate
) {
  const provider = importProvider();
  const model = (provider && process.env[provider.modelVar]) || "";
  const apiKey = (provider && process.env[provider.keyVar]) || "";
  const enabled = importEngineEnabled() && Boolean(apiKey);
  const prepared = await pool.query<{ result: Work }>(
    "select app_private.import_engine_begin($1,$2,$3) as result",
    [eventId, organizationId, model || "unconfigured"]
  );
  const work = prepared.rows[0]?.result;
  if (!work || work.done) return false;
  if (!work.executionToken) throw new Error("Import execution fence missing");

  // A heartbeat is committed separately from provider work. The lease is
  // extended ONLY by the owner token. If the DB loses the token, no more
  // potentially billable pages may be submitted.
  let lost = false;
  let pending: Promise<void> | undefined;
  const heartbeat = () => {
    if (lost || pending) return;
    pending = pool
      .query<{ alive: boolean }>("select app_private.import_engine_heartbeat($1,$2,$3) as alive", [
        eventId,
        organizationId,
        work.executionToken,
      ])
      .then((r) => {
        if (r.rows[0]?.alive !== true) lost = true;
      })
      .catch(() => {
        lost = true; // fail closed on connectivity loss before another page
      })
      .finally(() => {
        pending = undefined;
      });
  };
  const timer = setInterval(heartbeat, HEARTBEAT_MS);
  // Before every page: renew the lease now (not only on the 15s timer). The database refuses the
  // renewal once the import is no longer `processing`, so a cancel stops further billable pages.
  const assertLease = async (meter: Meter) => {
    if (pending) await pending;
    if (!lost) {
      heartbeat();
      await pending;
    }
    if (lost) throw new NvidiaExtractionError("provider_unavailable", meter);
  };
  const usage: Meter = { requests: 0, inputTokens: 0, outputTokens: 0 };
  let result: { ok: boolean; candidate?: unknown; usage: Meter; error?: string } = {
    ok: false,
    usage,
    error: "engine_unavailable",
  };
  try {
    // The worker has its own environment. A worker without the model or key is a deployment
    // problem, not a provider outage, and must not be reported to the owner as one.
    if (!enabled) throw new ImportFailure("engine_unavailable");
    if (!work.importId || !work.currency || !work.sources?.length)
      throw new ImportFailure("source_unavailable");
    const sources = await Promise.all(
      work.sources.map(async (s) => {
        importId.parse(s.id);
        // A missing or altered stored photo is a source problem, not an unexplained failure.
        const bytes = await getPrivateSource(s.key).catch(() => {
          throw new ImportFailure("source_unavailable");
        });
        if (digest(bytes) !== s.sha) throw new ImportFailure("source_unavailable");
        return { id: s.id, pageIndex: s.pageIndex, bytes };
      })
    );
    const extracted = await extractor({
      importId: work.importId,
      currency: work.currency,
      sources,
      model,
      apiKey,
      endpoint: provider!.url,
      guard: assertLease,
    });
    const candidate = parseImportCandidate(extracted.candidate);
    const known = new Set(sources.map((s) => s.id));
    for (const c of candidate.categories) {
      for (const field of [
        c.name,
        ...c.items.flatMap((i) => [
          i.name,
          ...(i.description ? [i.description] : []),
          i.priceMinor,
          ...i.variants.flatMap((v) => [v.name, v.priceMinor]),
        ]),
      ]) {
        if (field.evidence.some((e) => !known.has(e.sourceId)))
          throw new NvidiaExtractionError("invalid_provider_response", extracted.usage);
      }
    }
    result = { ok: true, candidate, usage: extracted.usage };
  } catch (err) {
    result = {
      ok: false,
      usage: err instanceof NvidiaExtractionError ? err.usage : usage,
      error:
        err instanceof NvidiaExtractionError || err instanceof ImportFailure
          ? err.code
          : "processing_failed",
    };
  } finally {
    clearInterval(timer);
    if (pending) await pending;
  }
  await pool.query("select app_private.import_engine_finish($1,$2,$3::jsonb)", [
    eventId,
    organizationId,
    JSON.stringify({ ...result, executionToken: work.executionToken }),
  ]);
  return result.ok;
}
