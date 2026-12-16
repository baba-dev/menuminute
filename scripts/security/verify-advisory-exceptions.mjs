import { readFileSync } from "node:fs";

// No advisory exceptions. Check the totals as well as the records because pnpm
// can filter records by severity while retaining the full summary.
const blocking = ["moderate", "high", "critical"];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

export function verifyAudit(data) {
  const counts = data?.metadata?.vulnerabilities;
  if (!isRecord(data?.advisories) || !isRecord(counts) || data.error) {
    throw new Error("Missing or invalid pnpm audit report");
  }
  for (const record of Object.values(data.advisories)) {
    if (!isRecord(record) || !["info", "low"].includes(record.severity)) {
      throw new Error(
        `Dependency advisory requires review: ${record?.github_advisory_id ?? "unknown"} (${record?.severity ?? "unknown"})`
      );
    }
  }
  for (const severity of blocking) {
    if (counts[severity] !== 0) {
      throw new Error(`Expected zero ${severity} vulnerabilities in pnpm audit`);
    }
  }
}

if (process.argv[1]?.endsWith("/verify-advisory-exceptions.mjs")) {
  const path = process.argv[2];
  if (!path) throw new Error("Pass the JSON output path from pnpm audit");
  verifyAudit(JSON.parse(readFileSync(path, "utf8")));
  console.log("No moderate, high or critical dependency findings. No exceptions applied.");
}
