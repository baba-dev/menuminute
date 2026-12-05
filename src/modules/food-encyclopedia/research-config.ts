import { buildRegistry, selectProvider } from "@/modules/intelligence/registry";

function positiveInteger(value: string | undefined): number | null {
  if (!value || !/^[1-9][0-9]{0,9}$/.test(value)) return null;
  const n = Number(value);
  return n <= 1_000_000_000 ? n : null;
}

/** All prices are micro-USD per million tokens, set from the approved model's tariff. */
export function getResearchConfig() {
  if (process.env["FOOD_RESEARCH_ENABLED"] !== "true") return null;
  const provider = process.env["FOOD_RESEARCH_PROVIDER"] ?? "nvidia";
  if (provider !== "nvidia" && provider !== "cloudflare") return null;
  const inputPrice = positiveInteger(process.env["FOOD_RESEARCH_INPUT_MICROUSD_MTOK"]);
  const outputPrice = positiveInteger(process.env["FOOD_RESEARCH_OUTPUT_MICROUSD_MTOK"]);
  const dailyCap = positiveInteger(process.env["FOOD_RESEARCH_DAILY_CAP_MICROUSD"]);
  if (!inputPrice || !outputPrice || !dailyCap) return null;
  try {
    const model = selectProvider(
      buildRegistry({
        AI_FEATURES_ENABLED: process.env["AI_FEATURES_ENABLED"] === "true",
        AI_ORCHESTRATOR_ENABLED: process.env["AI_ORCHESTRATOR_ENABLED"] === "true",
        AI_NVIDIA_ENABLED: process.env["AI_NVIDIA_ENABLED"] === "true",
        AI_NVIDIA_COMMERCIAL_APPROVED: process.env["AI_NVIDIA_COMMERCIAL_APPROVED"] === "true",
        AI_NVIDIA_TOOLS_VERIFIED: process.env["AI_NVIDIA_TOOLS_VERIFIED"] === "true",
        AI_CLOUDFLARE_ENABLED: process.env["AI_CLOUDFLARE_ENABLED"] === "true",
        AI_CLOUDFLARE_TOOLS_VERIFIED: process.env["AI_CLOUDFLARE_TOOLS_VERIFIED"] === "true",
        NVIDIA_API_KEY: process.env["NVIDIA_API_KEY"],
        AI_NVIDIA_MODEL: process.env["AI_NVIDIA_MODEL"],
        CLOUDFLARE_API_TOKEN: process.env["CLOUDFLARE_API_TOKEN"],
        CLOUDFLARE_ACCOUNT_ID: process.env["CLOUDFLARE_ACCOUNT_ID"],
        AI_CLOUDFLARE_MODEL: process.env["AI_CLOUDFLARE_MODEL"],
      }),
      "text",
      provider
    );
    return { model, inputPrice, outputPrice, dailyCap };
  } catch {
    return null;
  }
}

/** Conservative token estimate; retain reservations even after ambiguous provider failures. */
export function reserveMicroUsd(
  messages: unknown,
  inputPrice: number,
  outputPrice: number,
  maxOutputTokens: number
) {
  const inputUpper = Buffer.byteLength(JSON.stringify(messages), "utf8") + 4096;
  return Math.max(
    1,
    Math.ceil((inputUpper * inputPrice + maxOutputTokens * outputPrice) / 1_000_000)
  );
}

/** Search is optional, explicitly metered, and restricted to an operator-approved host list. */
export function getDiscoveryConfig() {
  if (process.env["FOOD_RESEARCH_DISCOVERY_ENABLED"] !== "true" || !getResearchConfig())
    return null;
  const key = process.env["FOOD_RESEARCH_BRAVE_API_KEY"]?.trim();
  const price = positiveInteger(process.env["FOOD_RESEARCH_SEARCH_MICROUSD"]);
  const dailyCap = positiveInteger(process.env["FOOD_RESEARCH_DAILY_CAP_MICROUSD"]);
  const hosts = [
    ...new Set(
      (process.env["FOOD_RESEARCH_SOURCE_HOSTS"] ?? "")
        .split(",")
        .map((host) => host.trim().toLowerCase())
        .filter(Boolean)
    ),
  ];
  if (
    !key ||
    !price ||
    !dailyCap ||
    price > dailyCap ||
    hosts.length < 2 ||
    hosts.length > 30 ||
    hosts.some((host) => !/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/.test(host))
  )
    return null;
  return { key, price, dailyCap, hosts };
}
