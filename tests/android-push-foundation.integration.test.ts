import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { admin, fixture } from "./helpers";
import { withOutlet } from "../src/modules/tenancy/service";

describe("Android native push database foundation", () => {
  it("leases only authorized live sessions and invalidates old delivery on token rotation", async () => {
    const f = await fixture();
    const sessionId = crypto.randomUUID();
    const install = crypto.randomUUID().replaceAll("-", "");
    const token = "fixture_" + crypto.randomUUID();
    await admin(async (_, pool) => {
      await pool.query(
        "insert into sessions(id,token,user_id,expires_at) values($1,$2,$3,now()+interval '1 hour')",
        [sessionId, crypto.randomUUID(), f.actor.userId]
      );
    });
    const actor = { userId: f.actor.userId, sessionId };
    const register = (address: string) =>
      withOutlet(actor, f.outlet.id, "orders.read", (tx) =>
        tx.execute(sql`select app_private.android_push_subscribe(
          ${f.outlet.id},${install},${address},true,false
        )`)
      );
    await register(token);
    const eventId = crypto.randomUUID();
    await admin(async (_, pool) => {
      await pool.query(
        `insert into outbox_events(id,organization_id,outlet_id,type,schema_version,aggregate_version,payload)
         values($1,$2,$3,'order.created',1,1,$4::jsonb)`,
        [
          eventId,
          f.outlet.organizationId,
          f.outlet.id,
          JSON.stringify({ orderId: crypto.randomUUID() }),
        ]
      );
      const excluded = await pool.query(
        "select app_private.android_push_claim($1::text[]) as result",
        [["not-an-approved-outlet"]]
      );
      expect(excluded.rows[0]?.result).toBeNull();
      const claim = await pool.query(
        "select app_private.android_push_claim($1::text[]) as result",
        [["*"]]
      );
      expect(claim.rows[0]?.result?.registrationToken).toBe(token);
      const deliveryId = claim.rows[0]?.result?.id as string;
      const destination = await withOutlet(actor, f.outlet.id, "orders.read", (tx) =>
        tx.execute<{ destination: unknown }>(
          sql`select app_private.android_push_destination(${deliveryId}) as destination`
        )
      );
      expect(destination.rows[0]?.destination).toEqual({
        outletId: f.outlet.id,
        kind: "order.created",
      });
      const other = await fixture();
      const denied = await withOutlet(other.actor, other.outlet.id, "orders.read", (tx) =>
        tx.execute<{ destination: unknown }>(
          sql`select app_private.android_push_destination(${deliveryId}) as destination`
        )
      );
      expect(denied.rows[0]?.destination).toBeNull();
    });
    await register("rotated_" + crypto.randomUUID());
    await admin(async (_, pool) => {
      expect(
        (
          await pool.query("select id from app_private.android_push_deliveries where event_id=$1", [
            eventId,
          ])
        ).rowCount
      ).toBe(0);
      await pool.query("delete from sessions where id=$1", [sessionId]);
      expect(
        (
          await pool.query("select id from app_private.android_installations where id=$1", [
            install,
          ])
        ).rowCount
      ).toBe(0);
    });
  });

  it("keeps the provider token and delivery lease inaccessible to the web role", async () => {
    await admin(async (_, pool) => {
      const privileges = await pool.query(
        `select has_table_privilege('menuminute_app','app_private.android_installations','SELECT') as read,
                has_function_privilege('menuminute_app','app_private.android_push_claim(text[])','EXECUTE') as claim,
                has_function_privilege('menuminute_worker','app_private.android_push_claim(text[])','EXECUTE') as worker`
      );
      expect(privileges.rows[0]).toEqual({ read: false, claim: false, worker: true });
    });
  });
});
