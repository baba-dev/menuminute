/** Release preflight for the independently configured web/worker Android push lane.
 * Never log or parse bearer tokens, PostgreSQL URLs, or JSON service-account credentials.
 */
function setting(file: string, key: string): string | undefined {
  let found: string | undefined;
  for (const raw of file.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const match = new RegExp("^" + key + "\\s*=\\s*(.*?)\\s*$").exec(line);
    if (!match) continue;
    if (found !== undefined) throw new Error("Duplicate " + key);
    let value = match[1]!;
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    )
      value = value.slice(1, -1);
    found = value;
  }
  return found;
}

function state(file: string) {
  const enabled = setting(file, "ANDROID_PUSH_ENABLED") ?? "false";
  if (enabled !== "true" && enabled !== "false") throw new Error("Invalid ANDROID_PUSH_ENABLED");
  const all = setting(file, "ANDROID_PUSH_ALL_OUTLETS") ?? "false";
  if (all !== "true" && all !== "false") throw new Error("Invalid ANDROID_PUSH_ALL_OUTLETS");
  if (enabled === "false") {
    if (all === "true") throw new Error("ANDROID_PUSH_ALL_OUTLETS requires ANDROID_PUSH_ENABLED");
    return { enabled: false as const, all: false, outlets: [] as string[] };
  }
  const outlets = (setting(file, "ANDROID_PUSH_OUTLET_IDS") ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
  if (
    (all === "true" ? outlets.length !== 0 : outlets.length === 0) ||
    outlets.length > 50 ||
    new Set(outlets).size !== outlets.length ||
    outlets.some((id) => !/^[A-Za-z0-9_-]{1,128}$/.test(id))
  )
    throw new Error("ANDROID_PUSH_OUTLET_IDS must be a bounded explicit allowlist");
  return { enabled: true as const, all: all === "true", outlets: outlets.sort() };
}

/** Neither a web-only flag nor a worker-only sender can be released accidentally. */
export function assertAndroidPushParity(webEnv: string, workerEnv: string): boolean {
  const web = state(webEnv);
  const worker = state(workerEnv);
  if (web.enabled !== worker.enabled)
    throw new Error("ANDROID_PUSH_ENABLED must match in web.env and worker.env");
  if (!web.enabled || !worker.enabled) return false;
  if (web.all !== worker.all)
    throw new Error("ANDROID_PUSH_ALL_OUTLETS must match in web.env and worker.env");
  if (web.outlets.join(",") !== worker.outlets.join(","))
    throw new Error("ANDROID_PUSH_OUTLET_IDS must match in web.env and worker.env");
  if (
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(setting(workerEnv, "FCM_PROJECT_ID") ?? "") ||
    !(setting(workerEnv, "FCM_SERVICE_ACCOUNT_JSON") ?? "").trim()
  )
    throw new Error("Android push requires worker-only FCM service account configuration");
  // The restricted worker still cryptographically parses its private key at runtime.
  return true;
}
