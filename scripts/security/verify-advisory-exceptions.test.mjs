import assert from "node:assert/strict";
import { it } from "node:test";
import { verifyAudit } from "./verify-advisory-exceptions.mjs";

function report(advisories = {}, counts = {}) {
  return {
    advisories,
    metadata: {
      vulnerabilities: { info: 0, low: 0, moderate: 0, high: 0, critical: 0, ...counts },
    },
  };
}

it("accepts a clean report and preserves the moderate severity threshold", () => {
  verifyAudit(report());
  verifyAudit(report({ 1: { severity: "low" } }, { low: 1 }));
  verifyAudit(report({}, { low: 1 }));
});

it("rejects every former exception even when the summary incorrectly reports zero", () => {
  for (const [github_advisory_id, module_name, severity] of [
    ["GHSA-67mh-4wv8-2f99", "esbuild", "moderate"],
    ["GHSA-g3hv-75wg-m249", "minimatch", "moderate"],
    ["GHSA-fc5q-39xc-vjpf", "picomatch", "high"],
    ["GHSA-new", "other", "critical"],
  ]) {
    assert.throws(
      () => verifyAudit(report({ 1: { github_advisory_id, module_name, severity } })),
      new RegExp(github_advisory_id)
    );
  }
});

it("rejects missing, invalid or nonzero blocking counts even without advisory records", () => {
  for (const severity of ["moderate", "high", "critical"]) {
    for (const value of [undefined, null, "0", -1, 1]) {
      assert.throws(() => verifyAudit(report({}, { [severity]: value })), /Expected zero/);
    }
  }
});

it("fails closed on registry errors, malformed reports and unexpected severities", () => {
  for (const data of [
    null,
    {},
    { ...report(), error: "unavailable" },
    report([]),
    report({ 1: null }),
    report({ 1: { severity: "unknown" } }),
    { advisories: {}, metadata: { vulnerabilities: [] } },
  ]) {
    assert.throws(() => verifyAudit(data));
  }
});
