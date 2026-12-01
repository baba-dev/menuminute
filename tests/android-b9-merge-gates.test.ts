import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = readFileSync("infra/deploy/menuminute-release", "utf8");
const cli = readFileSync("scripts/demo-env-parity.ts", "utf8");
const publisher = readFileSync(".github/workflows/android-play-publish.yml", "utf8");
const deploy = readFileSync(".github/workflows/deploy-vps.yml", "utf8");

describe("B9.1 production merge integration and release gates", () => {
  it("uses existing root-owned preflight before SQL, preserving nonrollback migration policy", () => {
    const parity = root.indexOf('"$release/dist/demo-env-parity.mjs"');
    const migration = root.indexOf(
      'if [[ "$mode" == autoactivate && "$migration_change" == changed ]]'
    );
    expect(parity).toBeGreaterThan(0);
    expect(migration).toBeGreaterThan(parity);
    expect(cli).toContain("assertAndroidPushParity");
    expect(root).toContain("OFF_HOST_PREDEPLOY_BACKUP_VERIFIED");
    expect(root).toContain("Refusing automatic restoration");
    expect(root).toContain("migration_trees_identical");
    expect(deploy).toContain("menuminute-release $policy $RELEASE_SHA $DEPLOY_DIGEST");
  });

  it("does not accept a stale Play draft or an operator-entered web SHA as live evidence", () => {
    expect(publisher).toContain("Verify the live public release actually matches");
    expect(publisher).toContain(".release == $sha");
    expect(publisher).toContain("Reconfirm latest main and reviewed artifact immediately");
    expect(publisher).toContain(
      "approved release superseded after reviewer approval".replace("approved", "Approved")
    );
    expect(publisher).toContain("PLAY_DRAFT_APPROVED_RUN_ID");
    expect(publisher).toContain("INTERNAL_DRAFT_ONLY");
    expect(publisher).toContain("status: draft");
    expect(publisher).toContain("tracks: internal");
  });
});
