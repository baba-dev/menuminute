import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = "android/app/src/main/";
const manifest = readFileSync(root + "AndroidManifest.xml", "utf8");
const launcher = readFileSync(
  root + "java/com/bababuilds/menuminute/MainActivity.java",
  "utf8"
);
const gradle = readFileSync("android/app/build.gradle.kts", "utf8");

describe("Android WebView launch and trust boundary", () => {
  it("keeps the package and launches its own Activity", () => {
    expect(gradle).toContain('applicationId = "com.bababuilds.menuminute"');
    expect(gradle).toContain("org.jetbrains.kotlin:kotlin-bom:1.8.22");
    expect(manifest).toContain('android:name=".MainActivity"');
    expect(manifest).not.toContain("androidbrowserhelper");
    expect(launcher).toContain("new WebView(this)");
    expect(launcher).toContain("R.string.launch_url");
    expect(manifest).toContain('android:icon="@mipmap/ic_launcher"');
  });

  it("disables dangerous WebView defaults and restricts native messages", () => {
    for (const setting of [
      "setAllowFileAccess(false)",
      "setAllowContentAccess(false)",
      "MIXED_CONTENT_NEVER_ALLOW",
      "setAcceptThirdPartyCookies(web, false)",
      "handler.cancel()",
      "Collections.singleton(ORIGIN)",
      "!mainFrame",
    ])
      expect(launcher).toContain(setting);
    expect(launcher).not.toContain("addJavascriptInterface");
  });

  it("handles modern Android insets, back and trusted file grants", () => {
    expect(launcher).toContain("new WindowInsets.Builder(insets)");
    expect(launcher).not.toContain("return WindowInsets.CONSUMED");
    expect(launcher).toContain("registerOnBackInvokedCallback");
    expect(launcher).toContain("Intent.ACTION_OPEN_DOCUMENT");
    expect(launcher).toContain("checkUriPermission");
    expect(launcher).toContain("java.net.URI");
  });

  it("preserves merchant links and native printing", () => {
    for (const prefix of ["/api/app/launch", "/app", "/login", "/dashboard", "/kitchen", "/invite"])
      expect(manifest).toContain(`android:pathPrefix="${prefix}"`);
    expect(manifest).not.toContain('android:pathPrefix="/m"');
    expect(manifest).toContain('android:name=".PrintBridgeActivity"');
    expect(manifest).toContain('android:name="android.permission.BLUETOOTH_CONNECT"');
    expect(launcher).toContain("new Intent(this, PrintBridgeActivity.class)");
  });
});
