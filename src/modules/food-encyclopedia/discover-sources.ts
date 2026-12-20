import { z } from "zod";
import { DiscoveryResult, type DiscoveryInput } from "./research-contracts";

const responseSchema = z.object({
  web: z
    .object({
      results: z
        .array(
          z.object({
            title: z.string().max(2000),
            url: z.string().max(2000),
            description: z.string().max(10000).optional(),
          })
        )
        .max(50),
    })
    .optional(),
});
const stripMarkup = (value: string, max: number) =>
  value
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

/** No arbitrary URL requests. Search snippets are leads, never verified article evidence. */
export async function discoverSources(
  topic: DiscoveryInput,
  config: { key: string; hosts: string[] },
  request: typeof fetch = fetch
) {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  const title = topic.title
    .replace(/[^\p{L}\p{N}\s'-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (title.length < 3) throw new Error("Invalid topic");
  url.searchParams.set("q", title + " food culinary history ingredients");
  url.searchParams.set("count", "20");
  url.searchParams.set("safesearch", "strict");
  const response = await request(url, {
    headers: { accept: "application/json", "x-subscription-token": config.key },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok || !response.body) throw new Error("Source discovery unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > 512_000) throw new Error("Search result too large");
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const data = responseSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  const seen = new Set<string>();
  const sources = (data.web?.results ?? [])
    .flatMap((source) => {
      try {
        const parsed = new URL(source.url);
        if (
          parsed.protocol !== "https:" ||
          parsed.username ||
          parsed.password ||
          parsed.port ||
          !config.hosts.some(
            (host) => parsed.hostname === host || parsed.hostname.endsWith("." + host)
          )
        )
          return [];
        parsed.hash = "";
        const canonical = parsed.href;
        const title = stripMarkup(source.title, 250);
        if (!title || canonical.length > 1000 || seen.has(canonical)) return [];
        seen.add(canonical);
        return [{ title, url: canonical, snippet: stripMarkup(source.description ?? "", 1200) }];
      } catch {
        return [];
      }
    })
    .slice(0, 10);
  return DiscoveryResult.parse({ type: "sources", topic, sources });
}
