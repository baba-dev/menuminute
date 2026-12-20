import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { admin, fixture } from "./helpers";
import { withActor } from "../src/modules/tenancy/service";

describe("Play checkout reservation", () => {
  it("serializes concurrent starts and blocks the web provider until explicit cancellation", async () => {
    const f = await fixture();
    const org = f.outlet.organizationId;
    const binding = crypto.randomUUID().replaceAll("-", "").repeat(2);
    const reserve = () =>
      withActor(f.actor, async (tx) => {
        const result = await tx.execute<{
          reservation: { binding?: string; attemptId?: string; blocker?: string };
        }>(
          sql`SELECT app_private.reserve_play_checkout(${org},'ordering',${binding},'menuminute_ordering','monthly') AS reservation`
        );
        return result.rows[0]?.reservation;
      });
    const results = await Promise.all([reserve(), reserve()]);
    const winner = results.find((r) => r?.attemptId);
    expect(winner?.binding).toBe(binding);
    expect(results.filter((r) => r?.blocker === "checkout_in_progress")).toHaveLength(1);
    const web = await withActor(f.actor, (tx) =>
      tx.execute<{ result: { state: string } }>(
        sql`SELECT app_private.begin_razorpay_checkout(${org},'ordering') AS result`
      )
    );
    expect(web.rows[0]?.result.state).toBe("in_progress");
    await withActor(f.actor, (tx) =>
      tx.execute(sql`SELECT app_private.cancel_play_checkout(${org},${winner?.attemptId})`)
    );
    const next = await reserve();
    expect(next?.attemptId).toBeTruthy();
    expect(next?.attemptId).not.toBe(winner?.attemptId);
    await admin(async (_, pool) => {
      const token = "delayed_" + crypto.randomUUID();
      const recover = await pool.query(
        "select app_private.recover_play_attempt($1,$2,'ordering','menuminute_ordering','monthly',$3,$4) as result",
        [token, binding, org, winner?.attemptId]
      );
      expect(recover.rows[0]?.result).toMatchObject({ organizationId: org });
      const attempts = await pool.query(
        "select attempt_id,status from app_private.play_checkout_reservations where organization_id=$1",
        [org]
      );
      expect(attempts.rows).toEqual(
        expect.arrayContaining([
          { attempt_id: winner?.attemptId, status: "associated" },
          { attempt_id: next?.attemptId, status: "open" },
        ])
      );
    });
  });
});
