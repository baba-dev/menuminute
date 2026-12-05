import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const native = "android/app/src/main/java/com/bababuilds/menuminute/";

describe("Android shared device boundary", () => {
  it("discards the old document and native resources on confirmed sign-out", () => {
    const activity = readFileSync(native + "MainActivity.java", "utf8");
    expect(activity).toContain("cookies.removeAllCookies");
    expect(activity).toContain("WebStorage.getInstance().deleteAllData()");
    expect(activity).toContain("web.destroy()");
    expect(activity).toContain("generation != documentGeneration");
    expect(activity).toContain("downloads.clearPrivateFiles()");
    expect(activity).toContain("browserOpened && authReply != null");
    expect(readFileSync(native + "NativeDownloads.java", "utf8")).toContain("revokeUriPermission");
  });

  it("keeps passkeys unavailable until a real backend and native flow exist", () => {
    expect(readFileSync(native + "NativeCapabilities.java", "utf8")).toContain(
      '.put("passkeys", false)'
    );
  });
});
