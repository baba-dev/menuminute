import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const activity = readFileSync(
  "android/app/src/main/java/com/bababuilds/menuminute/MainActivity.java",
  "utf8"
);
const printer = readFileSync(
  "android/app/src/main/java/com/bababuilds/menuminute/PrintBridgeActivity.java",
  "utf8"
);
const styles = readFileSync("src/styles/globals.css", "utf8");

describe("B6 Android source contracts", () => {
  it("dispatches one document-bound Back request before traversing history", () => {
    expect(activity).toContain("private void handleBack()");
    expect(activity).toContain("if (backPending) return");
    expect(activity).toContain("attempt != backSequence");
    expect(activity).toContain("generation != documentGeneration");
    expect(activity).toContain("window.MenuMinuteAndroidBack()");
    expect(activity).toContain("private void navigateBack()");
  });

  it("keeps TLS failures closed and synchronizes only known appearance states", () => {
    expect(activity).toContain("handler.cancel();");
    expect(activity).toContain('if (!"dark".equals(mode) && !"light".equals(mode)');
    expect(activity).toContain('&& !"system".equals(mode)');
    expect(activity).toContain('"system".equals(appearanceMode)');
    expect(activity).toContain("appearanceMode = mode;");
    expect(activity).toContain("onConfigurationChanged(Configuration next)");
  });

  it("requests camera permission for explicit capture, not browsing the gallery", () => {
    expect(activity).toContain("isImageChooser(params) && params.isCaptureEnabled()");
    expect(activity).toContain("Camera unavailable. You can still choose an existing photo.");
  });

  it("retains system/IME insets and native print transfer confirmation", () => {
    expect(activity).toContain("WindowInsets.Type.ime()");
    expect(activity).toContain("overlay.setClickable(true)");
    expect(activity).toContain("setDecorFitsSystemWindows(false)");
    expect(styles).toContain(':root[data-native-shell="android"] body');
    expect(printer).toContain("title.setAccessibilityHeading(true)");
    expect(printer).toContain("Transfer incomplete or uncertain.");
    expect(printer).toContain("private void confirmExit()");
    expect(printer).toContain("if (busy) confirmExit();");
    expect(printer).toContain("if (!test) grant = null;");
  });
});
