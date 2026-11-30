import { describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { admin, fixture } from "./helpers";
import { withActor } from "../src/modules/tenancy/service";

type F = Awaited<ReturnType<typeof fixture>>;
const owner = <T>(text: string, params: unknown[] = []) =>
  admin(async (_db, pool) => (await pool.query(text, params)).rows as T[]);
const DAY = 86_400_000;
const tokenOf = () => "tok_" + crypto.randomUUID().replace(/-/g, "") + "0123456789";

async function register(f: F, token: string) {
  await owner("SELECT app_private.register_verified_legacy_play($1,$2,'ordering',$3)", [
    token,
    f.outlet.organizationId,
    f.actor.userId,
  ]);
}
async function record(
  token: string,
  state: string,
  expiry: Date | null,
  extra: { linked?: string; order?: string; autoRenewing?: boolean } = {}
) {
  const rows = await owner<{ r: { state: string; entitled: boolean; grantId?: string | null } }>(
    "select app_private.record_play_state($1,$2,'ordering','menuminute_ordering','monthly',$3,$4,$5,$6,$7,false,true,'INR') r",
    [
      "evt_" + crypto.randomUUID(),
      token,
      state,
      expiry,
      extra.autoRenewing ?? true,
      extra.order ?? "GPA.1111-2222-3333-44444",
      extra.linked ?? null,
    ]
  );
  return rows[0]!.r;
}
const orderingAllowed = async (f: F) =>
  (
    await owner<{ a: boolean }>(
      "select exists(select 1 from entitlement_grants where organization_id=$1 and capability='ordering.new' and revoked_at is null and starts_at<=clock_timestamp() and ends_at>clock_timestamp()) a",
      [f.outlet.organizationId]
    )
  )[0]!.a;
const playGrants = (f: F) =>
  owner<{ id: string; revoked_at: Date | null; operator: string; ends_at: Date }>(
    "select id,revoked_at,operator,ends_at from entitlement_grants where organization_id=$1 and operator='google-play' order by created_at",
    [f.outlet.organizationId]
  );

describe("Google Play purchase ledger", () => {
  it("binds a token only for an owner, never re-binds it, and keeps privileged writers separate", async () => {
    const a = await fixture();
    const b = await fixture();
    const token = tokenOf();
    await register(a, token);
    await expect(register(b, token)).rejects.toThrow();
    // A different organization's owner cannot register against this organization.
    await expect(
      withActor(b.actor, (tx) =>
        tx.execute(
          sql`SELECT app_private.register_play_purchase(${tokenOf()},${a.outlet.organizationId},'ordering')`
        )
      )
    ).rejects.toThrow();
    // Idempotent for the same owner.
    await register(a, token);

    const priv = await owner<{ app: boolean; billing: boolean; reg: boolean }>(
      `select has_function_privilege('menuminute_app','app_private.record_play_state(text,text,text,text,text,text,timestamptz,boolean,text,text,boolean,boolean,text)','EXECUTE') app,
              has_function_privilege('menuminute_billing','app_private.record_play_state(text,text,text,text,text,text,timestamptz,boolean,text,text,boolean,boolean,text)','EXECUTE') billing,
              has_function_privilege('menuminute_app','app_private.register_play_purchase(text,text,text)','EXECUTE') reg`
    );
    expect(priv[0]).toEqual({ app: false, billing: true, reg: false });
    const tablePriv = await owner<{ c: boolean }>(
      "select has_table_privilege('menuminute_app','app_private.play_purchases','SELECT') c"
    );
    expect(tablePriv[0]!.c).toBe(false);
  });

  it("grants only after a verified state, is idempotent, rolls forward on renewal and revokes on hold", async () => {
    const f = await fixture();
    const token = tokenOf();
    await register(f, token);
    // Registered but unverified: nothing is unlocked.
    expect(await orderingAllowed(f)).toBe(false);

    const first = Date.now() + 30 * DAY;
    const r1 = await record(token, "active", new Date(first));
    expect(r1.entitled).toBe(true);
    expect(await orderingAllowed(f)).toBe(true);
    const again = await record(token, "active", new Date(first));
    expect(again.grantId).toBe(r1.grantId);
    expect(await playGrants(f)).toHaveLength(1);

    // Renewal: one live grant, previous one revoked.
    const renewed = await record(token, "active", new Date(first + 30 * DAY), {
      order: "GPA.1111-2222-3333-44445",
    });
    expect(renewed.grantId).not.toBe(r1.grantId);
    const grants = await playGrants(f);
    expect(grants.filter((g) => g.revoked_at === null)).toHaveLength(1);

    // Cancelled auto-renew still keeps paid access until expiry.
    const cancelled = await record(token, "canceled", new Date(first + 30 * DAY), {
      autoRenewing: false,
    });
    expect(cancelled.entitled).toBe(true);
    expect(await orderingAllowed(f)).toBe(true);

    // Account hold stops access immediately.
    const hold = await record(token, "on_hold", new Date(first + 30 * DAY));
    expect(hold.entitled).toBe(false);
    expect(await orderingAllowed(f)).toBe(false);

    // Recovery with the same expiry works (no request-key collision).
    expect((await record(token, "active", new Date(first + 30 * DAY))).entitled).toBe(true);
    expect(await orderingAllowed(f)).toBe(true);
  });

  it("blocks new checkout while pending and accepts cancellation without a paid expiry", async () => {
    const f = await fixture();
    const token = tokenOf();
    await register(f, token);
    expect(await record(token, "pending", null)).toMatchObject({
      state: "pending",
      entitled: false,
    });
    expect(await orderingAllowed(f)).toBe(false);
    const checkout = await withActor(f.actor, (tx) =>
      tx.execute<{ blocker: string; web: boolean }>(
        sql`SELECT app_private.play_checkout_blocker(${f.outlet.organizationId},'ordering') AS blocker,
            app_private.play_subscription_blocks_razorpay(${f.outlet.organizationId}) AS web`
      )
    );
    expect(checkout.rows[0]).toEqual({ blocker: "play", web: true });
    const blocked = await owner<{ result: boolean }>(
      "select app_private.finish_play_reconciliation($1,$2,true) as result",
      [token, crypto.randomUUID()]
    );
    expect(blocked[0]?.result).toBe(false);
    expect(await record(token, "expired", null)).toMatchObject({
      state: "expired",
      entitled: false,
    });
    expect(await orderingAllowed(f)).toBe(false);
  });

  it("revokes immediately for refunds/revocation and never grants for an already-expired period", async () => {
    const f = await fixture();
    const token = tokenOf();
    await register(f, token);
    await record(token, "active", new Date(Date.now() + 20 * DAY));
    expect(await orderingAllowed(f)).toBe(true);
    expect((await record(token, "revoked", new Date(Date.now() + 20 * DAY))).entitled).toBe(false);
    expect(await orderingAllowed(f)).toBe(false);
    // Later restore/RTDN/sweep reporting the same refunded order cannot revive it.
    expect(await record(token, "active", new Date(Date.now() + 20 * DAY))).toMatchObject({
      state: "revoked",
      entitled: false,
    });
    expect(await orderingAllowed(f)).toBe(false);

    const g = await fixture();
    const expired = tokenOf();
    await register(g, expired);
    const r = await record(expired, "active", new Date(Date.now() - DAY));
    expect(r.entitled).toBe(false);
    expect(r.state).toBe("expired");
    expect(await orderingAllowed(g)).toBe(false);
  });

  it("persists exact voids immediately without revoking a later paid order", async () => {
    const f = await fixture();
    const token = tokenOf();
    const oldOrder = "GPA.1111-2222-3333-44444";
    const newOrder = "GPA.1111-2222-3333-44445";
    const expiry = new Date(Date.now() + 30 * DAY);
    await register(f, token);
    await record(token, "active", expiry, { order: oldOrder });
    await owner("select app_private.remember_play_void($1,$2)", [token, oldOrder]);
    expect(await orderingAllowed(f)).toBe(false);
    expect((await record(token, "active", expiry, { order: oldOrder })).entitled).toBe(false);
    expect((await record(token, "active", expiry, { order: newOrder })).entitled).toBe(true);
    await owner("select app_private.remember_play_void($1,$2)", [token, oldOrder]);
    expect(await orderingAllowed(f)).toBe(true);
  });

  it("recovers a verified related token only to its original organization", async () => {
    const f = await fixture();
    const other = await fixture();
    const prior = tokenOf();
    const next = tokenOf();
    await register(f, prior);
    await record(prior, "expired", new Date(Date.now() - DAY));
    const recover = (org: string | null) =>
      owner<{ result: unknown }>(
        "select app_private.recover_related_play_purchase($1,$2,'ordering',$3) as result",
        [next, prior, org]
      );
    expect((await recover(other.outlet.organizationId))[0]?.result).toBeNull();
    expect((await recover(null))[0]?.result).toMatchObject({
      organizationId: f.outlet.organizationId,
      product: "ordering",
      state: "registered",
    });
  });

  it("supersedes an automatic trial but flags a conflict instead of double-granting a paid entitlement", async () => {
    const f = await fixture();
    await owner(
      "insert into entitlement_grants(id,organization_id,capability,billing_currency,starts_at,ends_at,operator,reason,request_key) values($1,$2,'ordering.new','INR',clock_timestamp(),clock_timestamp()+interval '10 days','auto-trial','trial',$3)",
      [crypto.randomUUID(), f.outlet.organizationId, crypto.randomUUID()]
    );
    const token = tokenOf();
    await register(f, token);
    const r = await record(token, "active", new Date(Date.now() + 30 * DAY));
    expect(r.entitled).toBe(true);
    const trial = await owner<{ revoked_at: Date | null }>(
      "select revoked_at from entitlement_grants where organization_id=$1 and operator='auto-trial'",
      [f.outlet.organizationId]
    );
    expect(trial[0]!.revoked_at).not.toBeNull();

    // An operator-granted entitlement already covers the window: Play must not stack a second grant.
    const g = await fixture();
    await owner(
      "insert into entitlement_grants(id,organization_id,capability,billing_currency,starts_at,ends_at,operator,reason,request_key) values($1,$2,'ordering.new','INR',clock_timestamp(),clock_timestamp()+interval '90 days','ops','manual',$3)",
      [crypto.randomUUID(), g.outlet.organizationId, crypto.randomUUID()]
    );
    const t2 = tokenOf();
    await register(g, t2);
    const conflict = await record(t2, "active", new Date(Date.now() + 30 * DAY));
    expect(conflict).toMatchObject({ state: "conflict", entitled: false });
    expect(await playGrants(g)).toHaveLength(0);
  });

  it("replaces a linked (resubscribed) token so only one Play grant stays live", async () => {
    const f = await fixture();
    const oldToken = tokenOf();
    await register(f, oldToken);
    await record(oldToken, "active", new Date(Date.now() + 5 * DAY));
    const newToken = tokenOf();
    await register(f, newToken);
    // The old token's own hold arrives first; the resubscription is a fresh token that links to it.
    const resubscribed = await record(newToken, "active", new Date(Date.now() + 35 * DAY), {
      linked: oldToken,
    });
    expect(resubscribed.entitled).toBe(true);
    const live = (await playGrants(f)).filter((g) => g.revoked_at === null);
    expect(live).toHaveLength(1);
    const old = await owner<{ state: string }>(
      "select state from app_private.play_purchases where purchase_token=$1",
      [oldToken]
    );
    expect(old[0]!.state).toBe("replaced");
  });

  it("refuses unknown tokens and enforces a single billing provider per organization", async () => {
    const f = await fixture();
    await expect(record(tokenOf(), "active", new Date(Date.now() + DAY))).rejects.toThrow(
      "Unknown Google Play purchase"
    );
    const blocker = () =>
      withActor(f.actor, async (tx) => {
        const r = await tx.execute<{ b: string | null }>(
          sql`SELECT app_private.play_checkout_blocker(${f.outlet.organizationId},'ordering') b`
        );
        return r.rows[0]!.b;
      });
    expect(await blocker()).toBeNull();

    const token = tokenOf();
    await register(f, token);
    expect(await blocker()).toBe("play"); // unverified token blocks payment, not restore
    await record(token, "active", new Date(Date.now() + 30 * DAY));
    expect(await blocker()).toBe("play");
    const blocksRazorpay = await withActor(f.actor, async (tx) => {
      const r = await tx.execute<{ b: boolean }>(
        sql`SELECT app_private.play_subscription_blocks_razorpay(${f.outlet.organizationId}) b`
      );
      return r.rows[0]!.b;
    });
    expect(blocksRazorpay).toBe(true);

    const g = await fixture();
    await owner(
      "insert into app_private.razorpay_subscriptions(subscription_id,organization_id,product_key,provider_plan_id,created_by,status) values($1,$2,'ordering','plan_x',$3,'active')",
      [
        "sub_" + crypto.randomUUID().replace(/-/g, "").slice(0, 14),
        g.outlet.organizationId,
        g.actor.userId,
      ]
    );
    const razorpayBlocker = await withActor(g.actor, async (tx) => {
      const r = await tx.execute<{ b: string | null }>(
        sql`SELECT app_private.play_checkout_blocker(${g.outlet.organizationId},'ordering') b`
      );
      return r.rows[0]!.b;
    });
    expect(razorpayBlocker).toBe("razorpay");
  });
});

describe("Kitchen Pro through Google Play", () => {
  const setRelease = (enabled: boolean) =>
    owner("update app_private.kitchen_commercial_release set enabled=$1 where singleton", [
      enabled,
    ]);
  const registerAs = (f: F, token: string, product: string) =>
    owner("SELECT app_private.register_verified_legacy_play($1,$2,$3,$4)", [
      token,
      f.outlet.organizationId,
      product,
      f.actor.userId,
    ]);
  async function recordKitchen(token: string, state: string, expiry: Date) {
    const rows = await owner<{ r: { state: string; entitled: boolean } }>(
      "select app_private.record_play_state($1,$2,'kitchen_pro','menuminute_kitchen_pro','monthly',$3,$4,true,'GPA.9999-8888-7777-66666',null,false,true,'INR') r",
      ["evt_" + crypto.randomUUID(), token, state, expiry]
    );
    return rows[0]!.r;
  }
  const grantsOf = (f: F, cap: string) =>
    owner<{ id: string; revoked_at: Date | null }>(
      "select id,revoked_at from entitlement_grants where organization_id=$1 and capability=$2 and operator='google-play' order by created_at",
      [f.outlet.organizationId, cap]
    );
  const blockerFor = (f: F, product: string) =>
    withActor(f.actor, async (tx) => {
      const r = await tx.execute<{ b: string | null }>(
        sql`SELECT app_private.play_checkout_blocker(${f.outlet.organizationId},${product}) b`
      );
      return r.rows[0]!.b;
    });

  it("is refused until the platform Kitchen release is approved, and grants nothing", async () => {
    await setRelease(false);
    const f = await fixture();
    const token = tokenOf();
    await registerAs(f, token, "kitchen_pro");
    await expect(recordKitchen(token, "active", new Date(Date.now() + 30 * DAY))).rejects.toThrow(
      "Kitchen Pro paid release has not been approved"
    );
    expect(await grantsOf(f, "kitchen.new")).toHaveLength(0);
    expect(await blockerFor(f, "kitchen_pro")).toBe("kitchen_unavailable");
  });

  it("grants Kitchen plus the bundled Ordering grant from one purchase and revokes both together", async () => {
    await setRelease(true);
    try {
      const f = await fixture();
      const token = tokenOf();
      await registerAs(f, token, "kitchen_pro");
      const expiry = new Date(Date.now() + 30 * DAY);
      expect((await recordKitchen(token, "active", expiry)).entitled).toBe(true);
      const kitchen = await grantsOf(f, "kitchen.new");
      const ordering = await grantsOf(f, "ordering.new");
      expect(kitchen).toHaveLength(1);
      expect(ordering).toHaveLength(1);
      const bundle = await owner<{ n: string }>(
        "select count(*) n from app_private.kitchen_paid_ordering_grants where kitchen_grant_id=$1 and ordering_grant_id=$2",
        [kitchen[0]!.id, ordering[0]!.id]
      );
      expect(bundle[0]!.n).toBe("1");
      const active = await owner<{ a: boolean }>(
        "select app_private.kitchen_paid_subscription_active($1) a",
        [f.outlet.organizationId]
      );
      expect(active[0]!.a).toBe(true);

      // Renewal rolls both forward without stacking.
      await recordKitchen(token, "active", new Date(expiry.getTime() + 30 * DAY));
      const live = async (cap: string) =>
        (await grantsOf(f, cap)).filter((g) => g.revoked_at === null);
      expect(await live("kitchen.new")).toHaveLength(1);
      expect(await live("ordering.new")).toHaveLength(1);

      // A hold ends Kitchen and its bundled Ordering immediately (and stops auto-routing).
      expect((await recordKitchen(token, "on_hold", expiry)).entitled).toBe(false);
      expect(await live("kitchen.new")).toHaveLength(0);
      expect(await live("ordering.new")).toHaveLength(0);
      const stillActive = await owner<{ a: boolean }>(
        "select app_private.kitchen_paid_subscription_active($1) a",
        [f.outlet.organizationId]
      );
      expect(stillActive[0]!.a).toBe(false);
    } finally {
      await setRelease(false);
    }
  });

  it("blocks new overlapping checkout but reconciles an existing verified Kitchen purchase", async () => {
    await setRelease(true);
    try {
      const f = await fixture();
      const ordering = tokenOf();
      await registerAs(f, ordering, "ordering");
      await record(ordering, "active", new Date(Date.now() + 10 * DAY));
      expect(await blockerFor(f, "ordering")).toBe("play");
      expect(await blockerFor(f, "kitchen_pro")).toBe("play");

      const kitchen = tokenOf();
      await registerAs(f, kitchen, "kitchen_pro");
      expect(
        (await recordKitchen(kitchen, "active", new Date(Date.now() + 30 * DAY))).entitled
      ).toBe(true);
      expect(await blockerFor(f, "kitchen_pro")).toBe("play");

      const found = await owner<{ t: string[] }>("select app_private.play_superseded_by($1) t", [
        kitchen,
      ]);
      expect(found[0]!.t).toEqual([ordering]);
      await owner("select app_private.mark_play_superseded($1,$2)", [kitchen, ordering]);
      const again = await owner<{ t: string[] }>("select app_private.play_superseded_by($1) t", [
        kitchen,
      ]);
      expect(again[0]!.t).toEqual([]);
      // Ordering's already-paid grant is untouched by the supersede marker.
      const live = (await grantsOf(f, "ordering.new")).filter((g) => g.revoked_at === null);
      expect(live.length).toBeGreaterThanOrEqual(1);
    } finally {
      await setRelease(false);
    }
  });
});
