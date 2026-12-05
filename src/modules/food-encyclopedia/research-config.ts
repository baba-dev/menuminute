import { env } from "@/lib/config/env";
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
    const model = selectProvider(buildRegistry(env), "text", provider);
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
  return Math.max(1, Math.ceil((inputUpper * inputPrice + maxOutputTokens * outputPrice) / 1_000_000));
}
