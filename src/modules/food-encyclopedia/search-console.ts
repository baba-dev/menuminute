import { createSign } from "node:crypto";
import { z } from "zod";
import { PUBLIC_ORIGIN } from "@/lib/marketing/seo";

const credentialsSchema = z.object({
  client_email: z.string().email().max(254),
  private_key: z.string().max(10000),
});
const allowedProperties = new Set([
  PUBLIC_ORIGIN + "/",
  "sc-domain:food.bababuilds.com",
  "sc-domain:bababuilds.com",
]);
const tokenSchema = z.object({ access_token: z.string().min(1).max(10000) });
const rowSchema = z.object({
  keys: z.tuple([z.string().regex(/^\d{4}-\d{2}-\d{2}$/)]),
  clicks: z.number().finite().nonnegative(),
  impressions: z.number().finite().nonnegative(),
  ctr: z.number().finite().nonnegative(),
  position: z.number().finite().nonnegative(),
});
const reportSchema = z.object({ rows: z.array(rowSchema).max(28).optional() });
type Report = {
  startDate: string;
  endDate: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  days: z.infer<typeof rowSchema>[];
  retrievedAt: string;
};

function configuration() {
  if (process.env["FOOD_GSC_ENABLED"] !== "true") return null;
  const property = process.env["FOOD_GSC_PROPERTY"] ?? PUBLIC_ORIGIN + "/";
  const raw = process.env["FOOD_GSC_SERVICE_ACCOUNT_JSON"];
  if (!raw || raw.length > 20000 || !allowedProperties.has(property)) return null;
  try {
    const creds = credentialsSchema.parse(JSON.parse(raw));
    return { property, creds };
  } catch {
    return null;
  }
}
export function searchConsoleConfigured() {
  return configuration() !== null;
}

async function boundedResponse(response: Response, limit: number) {
  if (!response.ok || !response.body) throw new Error("Search Console unavailable");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > limit) throw new Error("Response too large");
      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export async function fetchSearchConsoleReport(
  config: NonNullable<ReturnType<typeof configuration>>,
  request: typeof fetch = fetch,
  now = new Date()
): Promise<Report> {
  const tokenUrl = "https://oauth2.googleapis.com/token";
  const timestamp = Math.floor(now.getTime() / 1000);
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const assertion =
    b64({ alg: "RS256", typ: "JWT" }) +
    "." +
    b64({
      iss: config.creds.client_email,
      scope: "https://www.googleapis.com/auth/webmasters.readonly",
      aud: tokenUrl,
      iat: timestamp,
      exp: timestamp + 300,
    });
  const signer = createSign("RSA-SHA256");
  signer.update(assertion);
  signer.end();
  const jwt = assertion + "." + signer.sign(config.creds.private_key).toString("base64url");
  const tokenResponse = await request(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  const token = tokenSchema.parse(await boundedResponse(tokenResponse, 32768));
  const day = (offset: number) =>
    new Date(now.getTime() - offset * 86400000).toISOString().slice(0, 10);
  const startDate = day(30),
    endDate = day(3);
  const url =
    "https://www.googleapis.com/webmasters/v3/sites/" +
    encodeURIComponent(config.property) +
    "/searchAnalytics/query";
  const response = await request(url, {
    method: "POST",
    headers: { authorization: "Bearer " + token.access_token, "content-type": "application/json" },
    body: JSON.stringify({
      startDate,
      endDate,
      type: "web",
      dataState: "final",
      dimensions: ["date"],
      rowLimit: 28,
      dimensionFilterGroups: [
        {
          filters: [
            {
              dimension: "page",
              operator: "includingRegex",
              expression: "^https://food\\.bababuilds\\.com/explore(?:/|$)",
            },
          ],
        },
      ],
    }),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(8000),
  });
  const days = reportSchema.parse(await boundedResponse(response, 131072)).rows ?? [];
  const clicks = days.reduce((sum, row) => sum + row.clicks, 0);
  const impressions = days.reduce((sum, row) => sum + row.impressions, 0);
  return {
    startDate,
    endDate,
    clicks,
    impressions,
    ctr: impressions ? clicks / impressions : 0,
    position: impressions
      ? days.reduce((sum, row) => sum + row.position * row.impressions, 0) / impressions
      : null,
    days,
    retrievedAt: now.toISOString(),
  };
}

let cached: { property: string; report: Report; expires: number } | null = null;
let pending: Promise<Report | null> | null = null;
let retryAfter = 0;
/** Operator dashboard only; one request at a time, one-hour cache, failure backoff. */
export async function getSearchConsoleReport(): Promise<Report | null> {
  const config = configuration();
  if (!config) return null;
  if (cached?.property === config.property && cached.expires > Date.now()) return cached.report;
  if (retryAfter > Date.now()) return null;
  if (pending) return pending;
  pending = fetchSearchConsoleReport(config)
    .then((report) => {
      cached = { property: config.property, report, expires: Date.now() + 3600000 };
      return report;
    })
    .catch(() => {
      retryAfter = Date.now() + 60000;
      return null;
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}
