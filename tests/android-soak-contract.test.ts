import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync as read, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

describe("B7 isolated Android soak evidence contracts", () => {
  const shell = readFileSync("scripts/android/operational-soak.sh", "utf8");
  const report = readFileSync("scripts/android/soak-summary.py", "utf8");

  it("passes strict shell and Python syntax checks", () => {
    execFileSync("bash", ["-n", "scripts/android/operational-soak.sh"], { stdio: "pipe" });
    execFileSync(
      "python3",
      [
        "-c",
        'import ast; from pathlib import Path; ast.parse(Path("scripts/android/soak-summary.py").read_text())',
      ],
      { stdio: "pipe" }
    );
  });
  it("reports synthetic eight-hour telemetry but never awards B7 approval", () => {
    // Generated fixtures only: this is a validator test, not actual device soak evidence.
    const temp = mkdtempSync(join(tmpdir(), "mm-b7-fixture-"));
    try {
      writeFileSync(
        join(temp, "metadata.json"),
        JSON.stringify({
          source_sha: "a".repeat(40),
          role: "kitchen",
          version_code: 17,
          required_hours: 8,
          interval_seconds: 60,
        })
      );
      writeFileSync(join(temp, "status.txt"), "complete\n");
      const data = ["elapsed_seconds,app_pid,total_pss_kib,total_rss_kib,foreground"];
      for (let elapsed = 0; elapsed < 28800; elapsed += 60)
        data.push(elapsed + ",1234,50000,55000,true");
      writeFileSync(join(temp, "samples.csv"), data.join("\n") + "\n");
      execFileSync("python3", ["scripts/android/soak-summary.py", temp], { stdio: "pipe" });
      const summary = JSON.parse(read(join(temp, "summary.json"), "utf8")) as {
        telemetry_complete: boolean;
        overall_b7_approval: boolean;
        backend_consistency_verified: boolean;
      };
      expect(summary.telemetry_complete).toBe(true);
      expect(summary.overall_b7_approval).toBe(false);
      expect(summary.backend_consistency_verified).toBe(false);
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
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
    expect(report).toContain("if hours < 8:");
    expect(report).toContain('"backend_consistency_verified": False');
    expect(report).toContain('"anr_absence_verified": False');
  });
});
