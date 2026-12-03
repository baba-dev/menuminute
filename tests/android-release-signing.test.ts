import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const releaseWorkflow = readFileSync(path.resolve(".github/workflows/android-release.yml"), "utf8");

describe("Google Play upload bundle verification", () => {
  it("verifies the Android AAB strictly against the owner-provided upload certificate", () => {
    const verification = releaseWorkflow
      .split("      - name: Verify Java archive signature")[1]!
      .split("      - name: Verify clean-install APK signature")[0]!;

    // Public CAs do not sign local Play upload keys. Supplying the narrowly
    // scoped upload keystore preserves strict signature verification.
    expect(verification).toContain(
      "VERIFY_STORE_PASS: ${{ secrets.ANDROID_UPLOAD_STORE_PASSWORD }}"
    );
    expect(verification).toContain(
      'jarsigner -verify -strict -keystore "$RUNNER_TEMP/upload.jks" -storepass:env VERIFY_STORE_PASS "$AAB"'
    );
    expect(verification).toContain('test -s "$AAB"');
    expect(verification).toContain('sha256sum "$AAB" > "$AAB.sha256"');
    expect(verification).not.toContain("|| true");
    expect(verification).not.toContain("continue-on-error");
    expect(verification).not.toContain('jarsigner -verify -strict "$AAB"');
  });

  it("does not put signing passwords into GITHUB_ENV or bundle artifacts", () => {
    expect(releaseWorkflow).not.toContain('echo "MM_ANDROID_UPLOAD_STORE_PASSWORD=');
    expect(releaseWorkflow).not.toContain('echo "MM_ANDROID_UPLOAD_KEY_PASSWORD=');
    expect(releaseWorkflow).toContain('rm -f "$RUNNER_TEMP/upload.jks"');
    // Isolate actual upload steps, not later cleanup or verification commands.
    const uploads = releaseWorkflow
      .split("      - name: ")
      .filter((step) => step.includes("uses: actions/upload-artifact@"));
    expect(uploads).toHaveLength(2);
    expect(uploads[0]).toContain("Retain signed candidate");
    expect(uploads[1]).toContain("Retain separate upload-key signed test APK");
    const artifactPaths = uploads.map((step) => {
      const paths = step.split("          path: |\n")[1]?.split("          if-no-files-found:")[0];
      expect(paths).toBeDefined();
      return paths!.trim().split(/\s+/);
    });
    expect(artifactPaths).toEqual([
      [
        "android/app/build/outputs/bundle/release/app-release.aab",
        "android/app/build/outputs/bundle/release/app-release.aab.sha256",
        "android/app/build/outputs/bundle/release/android-release.json",
      ],
      [
        "android/app/build/outputs/apk/release/app-release.apk",
        "android/app/build/outputs/apk/release/app-release.apk.sha256",
      ],
    ]);
    for (const upload of uploads) {
      expect(upload).not.toContain("upload.jks");
      expect(upload).not.toContain("secrets.");
    }
  });
});
