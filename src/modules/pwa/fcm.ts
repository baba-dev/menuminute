import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { z } from "zod";

const projectPattern = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const tokenUrl = "https://oauth2.googleapis.com/token";
export type FcmOutcome = "accepted" | "gone" | "retry" | "failed";

export type FcmSettings = {
  projectId: string;
  email: string;
  key: KeyObject;
  outletIds: string[];
};

/** The worker has its own narrow environment, never the web env or auth secret. */
export function parseFcmSettings(
  source: Readonly<Record<string, string | undefined>>
): FcmSettings | null {
  const flag = source["ANDROID_PUSH_ENABLED"] ?? "false";
  const all = source["ANDROID_PUSH_ALL_OUTLETS"] ?? "false";
  if (flag !== "true" && flag !== "false") throw new Error("Invalid Android push rollout flag");
  if (all !== "true" && all !== "false") throw new Error("Invalid Android push global flag");
  if (flag === "false") {
    if (all === "true") throw new Error("Global native alerts require the master switch");
    return null;
  }
  const projectId = source["FCM_PROJECT_ID"] ?? "";
  const outletIds = (source["ANDROID_PUSH_OUTLET_IDS"] ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (
    !projectPattern.test(projectId) ||
    (all === "true" ? outletIds.length !== 0 : outletIds.length === 0) ||
    outletIds.length > 50 ||
    new Set(outletIds).size !== outletIds.length ||
    outletIds.some((id) => !/^[A-Za-z0-9_-]{1,128}$/.test(id))
  )
    throw new Error("Native alerts require a valid project and one explicit rollout mode");
  try {
    const account = z
      .object({ client_email: z.string().email(), private_key: z.string(), project_id: z.string() })
      .parse(JSON.parse(source["FCM_SERVICE_ACCOUNT_JSON"] ?? ""));
    if (account.project_id !== projectId) throw new Error();
    const key = createPrivateKey(account.private_key);
    if (key.asymmetricKeyType !== "rsa") throw new Error();
    // The existing worker-only SQL claim recognizes exactly this internal sentinel.
    return {
      projectId,
      email: account.client_email,
      key,
      outletIds: all === "true" ? ["*"] : outletIds,
    };
  } catch {
    // Never let Zod or crypto echo credential material.
    throw new Error("Invalid worker FCM service account");
  }
}

export function classifyFcmResponse(status: number, body: unknown): FcmOutcome {
  if (status >= 200 && status < 300) return "accepted";
  const details = z
    .object({
      error: z.object({
        details: z.array(z.object({ errorCode: z.string().optional() })).optional(),
      }),
    })
    .safeParse(body);
  if (
    status === 404 &&
    details.success &&
    details.data.error.details?.some((entry) => entry.errorCode === "UNREGISTERED")
  )
    return "gone";
  // Generic INVALID_ARGUMENT and 404 could be our payload/project configuration.
  // Never remove a valid registration merely because the provider rejected a request.
  if (status === 401 || status === 403 || status === 408 || status === 429 || status >= 500)
    return "retry";
  return "failed";
}

export function createFcmSender(settings: FcmSettings) {
  let cached: { value: string; expiresAt: number } | undefined;
  async function accessToken() {
    const now = Math.floor(Date.now() / 1000);
    if (cached && cached.expiresAt > now + 120) return cached.value;
    const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
    const claims = Buffer.from(
      JSON.stringify({
        iss: settings.email,
        scope: "https://www.googleapis.com/auth/firebase.messaging",
        aud: tokenUrl,
        iat: now,
        exp: now + 3600,
      })
    ).toString("base64url");
    const assertion = header + "." + claims;
    const signature = sign("RSA-SHA256", Buffer.from(assertion), settings.key).toString(
      "base64url"
    );
    const response = await fetch(tokenUrl, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: assertion + "." + signature,
      }),
    });
    if (!response.ok) throw new Error("FCM authorization unavailable");
    const body = z
      .object({ access_token: z.string().min(10), expires_in: z.number().int().positive() })
      .parse(await response.json());
    cached = { value: body.access_token, expiresAt: now + Math.min(body.expires_in, 3600) };
    return cached.value;
  }

  return async (
    registrationToken: string,
    installationId: string,
    kind: "order.created" | "kitchen.changed",
    deliveryId: string
  ): Promise<FcmOutcome> => {
    try {
      if (!/^[a-f0-9]{32}$/.test(installationId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(deliveryId))
        return "failed";
      const bearer = await accessToken();
      const response = await fetch(
        `https://fcm.googleapis.com/v1/projects/${settings.projectId}/messages:send`,
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(8000),
          headers: {
            authorization: "Bearer " + bearer,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            message: {
              token: registrationToken,
              // Data-only: the native service can suppress an old installation's alert.
              // No outlet, customer, order or financial data leaves the server.
              data: { installationId, kind, deliveryId },
              android: { ttl: "60s", priority: "HIGH" },
            },
          }),
        }
      );
      if (response.status === 401) cached = undefined;
      if (response.ok) return "accepted";
      const body: unknown = await response.json().catch(() => null);
      return classifyFcmResponse(response.status, body);
    } catch {
      return "retry";
    }
  };
}
