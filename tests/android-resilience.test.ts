import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = "android/app/src/main/java/com/bababuilds/menuminute/";
const read = (name: string) => readFileSync(root + name + ".java", "utf8");

describe("native resource limits", () => {
  it("bounds startup and never automatically replays merchant form requests", () => {
    const activity = read("MainActivity");
    expect(activity).toContain("STARTUP_TIMEOUT_MS = 40_000");
    expect(activity).toContain("startupAbandoned = true");
    expect(activity).toContain('!"GET".equals(request.getMethod())');
    expect(activity).toContain("cancelStartupDeadline()");
    expect(activity).toContain("Native first pre-draw elapsedMs=");
    expect(activity).toContain("React root mounted elapsedMs=");
    expect(activity).toContain('case "diagnostics.stage"');
  });

  it("routes transient main-frame startup HTTP failures through the bounded safe GET retry", () => {
    const activity = read("MainActivity");
    expect(activity).toContain("status >= 500 && !retryStartupHttp(request, status)");
    expect(activity).toContain("status != 500 && status != 502 && status != 503 && status != 504");
    expect(activity).toContain("status < 520 || status > 524");
    expect(activity).toContain("startupAbandoned || !firstPage || !request.isForMainFrame()");
    expect(activity).toContain('!"GET".equals(request.getMethod()) || !trusted(request.getUrl())');
    expect(activity).toContain("startupRetries >= 2");
    expect(activity).toContain("Error code: HTTP ");
  });

  it("keeps uncertain POS submission recovery read-only and freezes other checkout controls", () => {
    const service = readFileSync("src/modules/pos/service.ts", "utf8");
    const ui = readFileSync("src/app/(dashboard)/dashboard/pos/the-till.tsx", "utf8");
    expect(service).toContain("export async function posRecoverSubmission(");
    expect(service).toContain(
      'await replay(actor, outletId, input.key, digest(input), "submit_order")'
    );
    expect(ui).toContain("inert={!!uncertainSale}");
    expect(ui).toContain("Check original sale (read-only)");
    expect(ui).toContain("setUncertainSale({ input: payload, key: attemptKey })");
    expect(ui).toMatch(/!uncertainSale\s*&&\s*workspace\.context\.enabled/);
  });

  it("allows only one native download and limits retained cache data", () => {
    const downloads = read("NativeDownloads");
    expect(downloads).toContain("transferring.compareAndSet(false, true)");
    expect(downloads).toContain("new ArrayBlockingQueue<>(1)");
    expect(downloads).toContain("CACHE_LIMIT = 100L * 1024 * 1024");
    expect(downloads).toContain("TOTAL_MS = 60_000");
    expect(downloads).toContain("connection.setInstanceFollowRedirects(false)");
  });

  it("bounds billing reads and keeps ambiguous purchase outcomes blocked", () => {
    const billing = read("NativeBilling");
    expect(billing).toContain("CONNECT_TIMEOUT_MS = 10_000");
    expect(billing).toContain("READ_TIMEOUT_MS = 12_000");
    expect(billing).toContain("reads.size() >= 4");
    expect(billing).toContain("purchaseUncertain = true");
    expect(billing).toContain("currentAttempt(attemptId)");
    expect(read("MainActivity")).toContain("billing.cancelBeforeLaunch()");
  });

  it("expires pending native notification registration", () => {
    expect(read("NativePush")).toContain("handler.postDelayed(timeout, 55_000)");
  });
});
