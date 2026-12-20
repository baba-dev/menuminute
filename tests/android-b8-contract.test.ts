import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const sourceGate = readFileSync("scripts/android/b8-release-gate.py", "utf8");
const evidenceGate = readFileSync("scripts/android/b8-evidence.py", "utf8");
const ci = readFileSync(".github/workflows/ci.yml", "utf8");
const signing = readFileSync(".github/workflows/android-release.yml", "utf8");
const publish = readFileSync(".github/workflows/android-play-publish.yml", "utf8");
const manifest = readFileSync("android/app/src/main/AndroidManifest.xml", "utf8");

describe("B8 fail-closed Play release acceptance", () => {
  it("checks actual permissions in CI and again on a signed APK", () => {
    expect(ci).toContain("python3 scripts/android/b8-release-gate.py source");
    expect(signing).toContain("python3 scripts/android/b8-release-gate.py source");
    expect(signing).toContain('dump permissions "$APK"');
    expect(signing).toContain('apk-permissions "$RUNNER_TEMP/merged-permissions.txt"');
    expect(signing).toContain('apk-badging "$RELEASE_CODE"');
    expect(signing.indexOf("Verify clean-install APK signature")).toBeLessThan(
      signing.indexOf("Retain signed candidate for separate Play approval")
    );
    expect(sourceGate).toContain("EXPLICIT_PERMISSIONS");
    expect(sourceGate).toContain("DEPENDENCY_PERMISSIONS");
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
  });

  it("validates both AAPT2 minimum SDK labels and rejects invalid APK identity", () => {
    const pkg = "package: name='com.bababuilds.menuminute' versionCode='36' versionName='1.0.35'";
    const valid = pkg + "\nminSdkVersion:'26'\ntargetSdkVersion:'36'\n";
    const check = (input: string) =>
      spawnSync("python3", ["scripts/android/b8-release-gate.py", "apk-badging", "36"], {
        input,
        encoding: "utf8",
      });
    expect(check(valid).status).toBe(0);
    expect(check(valid.replace("minSdkVersion", "sdkVersion")).status).toBe(0);
    for (const input of [
      valid.replace("com.bababuilds.menuminute", "com.example.other"),
      valid.replace("versionCode='36'", "versionCode='37'"),
      valid.replace("minSdkVersion:'26'", "minSdkVersion:'25'"),
      valid.replace("targetSdkVersion:'36'", "targetSdkVersion:'35'"),
      valid.replace("minSdkVersion:'26'\n", ""),
      valid + "sdkVersion:'25'\n",
    ]) {
      const result = check(input);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("B8_RELEASE_BLOCKED");
    }
  });

  it("binds internal draft to reviewer-approved exact run and SHA", () => {
    for (const key of [
      "INTERNAL_DRAFT_ONLY",
      "PLAY_DRAFT_APPROVED_SHA",
      "PLAY_DRAFT_APPROVED_RUN_ID",
      "PLAY_DEPLOYED_WEB_SHA",
      "PLAY_HIGHEST_ACCEPTED_VERSION_CODE",
      "PLAY_APP_SIGNING_SHA256",
      "sha256sum --check --strict",
      "tracks: internal",
      "status: draft",
      "changesNotSentForReview: true",
    ])
      expect(publish).toContain(key);
    expect(publish).toContain('test "$current" = "$APPROVED_SHA"');
    expect(publish).not.toContain("tracks: production");
  });

  it("never treats CI generated fixtures as a real QA release sign-off", () => {
    for (const key of [
      "kitchen_eight_hour_soak",
      "pos_eight_hour_soak",
      "b4_license_test_purchase",
      "privacy_data_safety",
    ])
      expect(evidenceGate).toContain(key);
    expect(evidenceGate).toContain('item.get("status") != "passed"');
    expect(evidenceGate).toContain("28800");
    const template = readFileSync("docs/android-release/b8-acceptance.template.json", "utf8");
    expect(template).not.toContain('"status": "passed"');
  });
});
