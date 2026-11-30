import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { admin, fixture } from "./helpers";
import { withActor } from "../src/modules/tenancy/service";

describe("durable Play checkout attribution", () => {
  it("preserves the original binding and prevents cross-organization recovery", async () => {
    const a = await fixture();
    const b = await fixture();
    const binding =
      crypto.randomUUID().replaceAll("-", "") + crypto.randomUUID().replaceAll("-", "");
    const token = "test_" + crypto.randomUUID();
    const prepare = (candidate: string) =>
      withActor(a.actor, (tx) =>
        tx.execute<{ binding: string }>(
          sql`SELECT app_private.prepare_play_checkout(${a.outlet.organizationId},'ordering',${candidate},'menuminute_ordering','monthly') AS binding`
        )
      );
    expect((await prepare(binding)).rows[0]?.binding).toBe(binding);
    expect((await prepare("f".repeat(64))).rows[0]?.binding).toBe(binding);
    const recover = (org: string | null, sku = "menuminute_ordering") =>
      admin(async (_db, pool) => {
        const result = await pool.query(
          "SELECT app_private.recover_play_purchase($1,$2,'ordering',$3,'monthly',$4) AS found",
          [token, binding, sku, org]
        );
        return result.rows[0]?.found;
      });
    expect(await recover(b.outlet.organizationId)).toBeNull();
    expect(await recover(null, "wrong_sku")).toBeNull();
    expect(await recover(null)).toMatchObject({
      organizationId: a.outlet.organizationId,
      product: "ordering",
      state: "registered",
    });
    expect(await recover(null)).toMatchObject({ organizationId: a.outlet.organizationId });
    await expect(
      withActor(a.actor, (tx) =>
        tx.execute(
          sql`SELECT app_private.recover_play_purchase(${token},${binding},'ordering','menuminute_ordering','monthly',null)`
        )
      )
    ).rejects.toThrow();
  });
});
