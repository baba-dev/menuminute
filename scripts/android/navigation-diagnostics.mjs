// Diagnostic-only real WebView exercise. Public demo only; no order/catalog writes.
// Never record cookies, request bodies, raw response bodies, or query strings.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const out = "android-navigation-diagnostics";
mkdirSync(out, { recursive: true });
const pkg = "com.bababuilds.menuminute";
const origin = "https://food.bababuilds.com";
const adb = (...args) =>
  execFileSync("adb", args, { timeout: 25000, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trim();
const records = [],
  steps = [];
let phase = "live-cold",
  ws,
  nextId = 0;
const pending = new Map();
function safeUrl(value) {
  try {
    const u = new URL(value);
    return u.origin + u.pathname.replace(/[A-Za-z0-9_-]{24,}/g, "[redacted]");
  } catch {
    return "[invalid-url]";
  }
}
function headers(input = {}) {
  const allowed = new Set([
    "server",
    "cf-ray",
    "date",
    "content-type",
    "retry-after",
    "cf-cache-status",
    "cache-control",
    "x-request-id",
  ]);
  return Object.fromEntries(
    Object.entries(input)
      .filter(([k]) => allowed.has(k.toLowerCase()))
      .map(([k, v]) => [k.toLowerCase(), String(v).slice(0, 180)])
  );
}
function record(data) {
  if (records.length < 2500) records.push({ at: new Date().toISOString(), phase, ...data });
}
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`CDP timeout: ${method}`));
    }, 20000);
    pending.set(id, { resolve, reject, timer });
    ws.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const r = await send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error("Page evaluation failed");
  return r.result?.value;
}
async function connect() {
  const pid = adb("shell", "pidof", pkg);
  if (!/^\d+$/.test(pid)) throw new Error("App process missing");
  adb("forward", "tcp:9222", `localabstract:webview_devtools_remote_${pid}`);
  const pages = await (await fetch("http://127.0.0.1:9222/json/list")).json();
  const page = pages.find((p) => p.type === "page" && p.url.startsWith(origin));
  if (!page) throw new Error("First-party WebView debugging target missing");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve, { once: true });
    ws.addEventListener("error", reject, { once: true });
  });
  ws.addEventListener("message", async (event) => {
    const m = JSON.parse(event.data);
    if (m.id) {
      const p = pending.get(m.id);
      if (!p) return;
      clearTimeout(p.timer);
      pending.delete(m.id);
      if (m.error) p.reject(new Error(m.error.message));
      else p.resolve(m.result);
      return;
    }
    if (m.method === "Network.responseReceived") {
      const r = m.params.response;
      record({
        event: "response",
        requestId: m.params.requestId,
        type: m.params.type,
        url: safeUrl(r.url),
        status: r.status,
        protocol: r.protocol,
        fromServiceWorker: !!r.fromServiceWorker,
        fromDiskCache: !!r.fromDiskCache,
        serviceWorkerResponseSource: r.serviceWorkerResponseSource,
        headers: headers(r.headers),
      });
    } else if (m.method === "Network.loadingFailed") {
      record({
        event: "network-failure",
        requestId: m.params.requestId,
        type: m.params.type,
        error: m.params.errorText,
        canceled: !!m.params.canceled,
        blockedReason: m.params.blockedReason,
      });
    } else if (m.method === "Fetch.requestPaused") {
      try {
        await send("Fetch.fulfillRequest", {
          requestId: m.params.requestId,
          responseCode: 503,
          responsePhrase: "Diagnostic injected failure",
          responseHeaders: [
            { name: "Content-Type", value: "text/html" },
            { name: "Cache-Control", value: "no-store" },
            { name: "Server", value: "menuminute-qa-injected" },
            { name: "CF-Ray", value: "qa-injected-not-cloudflare" },
          ],
          body: Buffer.from(
            "<!doctype html><title>Injected QA 503</title>Controlled local emulator test"
          ).toString("base64"),
        });
        record({
          event: "injected-503",
          url: safeUrl(m.params.request.url),
          type: m.params.resourceType,
        });
      } catch (e) {
        record({ event: "injection-error", error: e.message });
      }
    }
  });
  await send("Network.enable");
  await send("Page.enable");
  await send("Runtime.enable");
}
async function snapshot(name) {
  let page;
  try {
    page = await evaluate(`({path:location.pathname,ready:document.readyState,
    serviceWorker:!!navigator.serviceWorker?.controller,
    links:[...document.querySelectorAll('a[href]')].filter(a=>a.origin===location.origin).map(a=>({path:a.pathname,label:(a.textContent||a.getAttribute('aria-label')||'').trim().slice(0,70)})).slice(0,90)})`);
  } catch (e) {
    page = { error: e.message };
  }
  adb("shell", "uiautomator", "dump", "/sdcard/mm-qa.xml");
  let ui = adb("shell", "cat", "/sdcard/mm-qa.xml");
  const nativeError =
    ui.includes("Error code: HTTP") ||
    ui.includes("could not load") ||
    ui.includes("couldn't connect");
  if (nativeError) {
    const node = ui.match(/<node[^>]*text="Show technical details"[^>]*>/i)?.[0];
    const bounds = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/);
    if (bounds) {
      adb(
        "shell",
        "input",
        "tap",
        String(Math.floor((+bounds[1] + +bounds[3]) / 2)),
        String(Math.floor((+bounds[2] + +bounds[4]) / 2))
      );
      await delay(500);
      adb("shell", "uiautomator", "dump", "/sdcard/mm-qa.xml");
      ui = adb("shell", "cat", "/sdcard/mm-qa.xml");
    }
  }
  writeFileSync(`${out}/${name}.xml`, ui);
  writeFileSync(
    `${out}/${name}.png`,
    execFileSync("adb", ["exec-out", "screencap", "-p"], {
      timeout: 25000,
      maxBuffer: 16 * 1024 * 1024,
    })
  );
  const step = { name, phase, nativeError, ...page };
  steps.push(step);
  console.log(
    JSON.stringify({
      name,
      phase,
      path: page.path,
      nativeError,
      serviceWorker: page.serviceWorker,
    })
  );
  return step;
}
async function navigate(path) {
  if (!/^\/(dashboard(?:\/[^?#]*)?|demo|api\/app\/launch)$/.test(path))
    throw new Error("Unapproved QA route");
  await send("Page.navigate", { url: origin + path });
  await delay(6500);
}
async function clickPath(path, name) {
  const target = await evaluate(
    `(()=>{const a=[...document.querySelectorAll('a[href]')].find(a=>a.origin===location.origin&&a.pathname===${JSON.stringify(path)}&&a.getClientRects().length&&getComputedStyle(a).visibility!=='hidden');if(!a)return null;a.scrollIntoView({block:'center',behavior:'instant'});const r=a.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`
  );
  if (!target) {
    steps.push({ name, phase, skipped: "Visible link absent", path });
    return;
  }
  await send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    button: "left",
    clickCount: 1,
    ...target,
  });
  await send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    button: "left",
    clickCount: 1,
    ...target,
  });
  await delay(6500);
  return snapshot(name);
}
try {
  writeFileSync(`${out}/webview-version.txt`, adb("shell", "dumpsys", "webviewupdate"));
  writeFileSync(
    `${out}/scope.json`,
    JSON.stringify(
      {
        source: process.env.DIAGNOSTIC_SOURCE_SHA,
        api: process.env.DIAGNOSTIC_API,
        build: "PR #388 debug APK, WebView inspection enabled only in CI",
        account: "public demo",
        startedUtc: new Date().toISOString(),
      },
      null,
      2
    )
  );
  await connect();
  await snapshot("01-login");
  await navigate("/demo");
  await snapshot("02-demo-entry");
  const entered = await evaluate(
    `(()=>{const f=document.querySelector('form[action="/demo/enter?to=dashboard"]');if(!f)return false;setTimeout(()=>f.requestSubmit(),50);return true})()`
  );
  if (!entered) throw new Error("Public demo form unavailable");
  await delay(9000);
  const dashboard = await snapshot("03-dashboard");
  if (dashboard.path !== "/dashboard" || dashboard.nativeError)
    throw new Error("Could not enter public demo dashboard");
  const paths = ["/dashboard/menu", "/dashboard/orders", "/dashboard/floor", "/dashboard/settings"];
  for (let i = 0; i < paths.length; i++) {
    if (i) await navigate("/dashboard");
    await clickPath(paths[i], `04-link-${i}`);
  }
  // Retain the same cookies/cache/service worker and start the activity again.
  phase = "live-warm";
  ws.close();
  adb("shell", "am", "force-stop", pkg);
  adb("shell", "am", "start", "-W", "-n", `${pkg}/.MainActivity`);
  await delay(16000);
  await connect();
  await snapshot("05-warm-launch");
  await clickPath("/dashboard/menu", "06-warm-menu");
  // This diagnostic bypass is limited to this emulator target, not production.
  phase = "live-service-worker-bypass";
  await send("Network.setBypassServiceWorker", { bypass: true });
  await navigate("/dashboard");
  await snapshot("07-bypass-dashboard");
  await clickPath("/dashboard/menu", "08-bypass-menu");
  // Explicitly injected controls do not count as reproduced live failures.
  phase = "injected-subresource-503";
  await send("Fetch.enable", {
    patterns: [{ urlPattern: origin + "/__qa_injected_503*", requestStage: "Request" }],
  });
  await evaluate(
    `(()=>{const i=new Image();i.src='/__qa_injected_503.png';document.body.appendChild(i);return true})()`
  );
  await delay(1500);
  await snapshot("09-injected-subresource");
  phase = "injected-main-frame-503";
  await send("Page.navigate", { url: origin + "/__qa_injected_503" });
  await delay(2500);
  await snapshot("10-injected-main-frame");
} catch (e) {
  steps.push({ phase, error: e.message });
  console.error(e.message);
  process.exitCode = 1;
} finally {
  try {
    writeFileSync(
      `${out}/native-webview-diagnostics.txt`,
      adb("logcat", "-d", "-v", "threadtime", "MenuMinuteWebView:I", "*:S")
    );
  } catch {}
  writeFileSync(`${out}/network.json`, JSON.stringify(records, null, 2));
  writeFileSync(`${out}/steps.json`, JSON.stringify(steps, null, 2));
  const live5xx = records.filter((r) => r.phase.startsWith("live") && r.status >= 500);
  const liveNativeErrors = steps.filter((r) => r.phase.startsWith("live") && r.nativeError);
  const summary = {
    live5xx,
    liveNativeErrors,
    completed: !process.exitCode,
    steps: steps.map(({ links, ...s }) => s),
  };
  writeFileSync(`${out}/summary.json`, JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary));
  ws?.close();
  for (const p of pending.values()) clearTimeout(p.timer);
}
