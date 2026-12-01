import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

describe("B7 isolated Android soak evidence contracts", () => {
  const shell = readFileSync("scripts/android/operational-soak.sh", "utf8");
  const report = readFileSync("scripts/android/soak-summary.py", "utf8");

  it("passes strict shell and Python syntax checks", () => {
    execFileSync("bash", ["-n", "scripts/android/operational-soak.sh"], { stdio: "pipe" });
    execFileSync(
      "python3",
      ["-c", 'import ast; from pathlib import Path; ast.parse(Path("scripts/android/soak-summary.py").read_text())'],
      { stdio: "pipe" }
    );
  });
  it("requires an explicit QA device, role and source identity", () => {
    expect(shell).toContain("ANDROID_SERIAL");
    expect(shell).toContain("SOAK_ROLE");
    expect(shell).toContain("SOAK_QA_CONFIRM");
    expect(shell).toContain("SOAK_BUILD_SHA");
    expect(shell).toContain("evidence output already exists".replace("evidence", "Evidence"));
  });
  it("is read-only and cannot declare release acceptance from resource samples", () => {
    expect(shell).not.toMatch(/adb_cmd shell (input|am start|pm clear|settings put)/);
    expect(report).toContain('"overall_b7_approval": False');
    expect(report).toContain('if hours < 8:');
    expect(report).toContain('"backend_consistency_verified": False');
    expect(report).toContain('"anr_absence_verified": False');
  });
});
