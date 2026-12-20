import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ userId: "", emailVerified: true }));
vi.mock("@/lib/auth", () => ({
  auth: async () =>
    session.userId
      ? {
          user: { id: session.userId, emailVerified: session.emailVerified },
          session: { id: "s1" },
        }
      : null,
}));
vi.mock("@/lib/app-distribution", () => ({ isPlayClient: async () => false }));
vi.mock("@/lib/config/env", async (original) => {
  const mod = await original<typeof import("@/lib/config/env")>();
  return {
    ...mod,
    env: {
      ...mod.env,
      RAZORPAY_ENABLED: true,
      RAZORPAY_KEY_ID: "rzp_test_route",
      RAZORPAY_KEY_SECRET: "secret_route",
      RAZORPAY_PLAN_ORDERING_ID: "plan_ordering_route",
      COMMUNITY_EDITION: false,
      BILLING_DATABASE_URL: `postgresql://menuminute_billing:isolated-ci-billing-password@127.0.0.1:${
        new URL(process.env["MIGRATION_DATABASE_URL"]!).port || "5432"
      }/menuminute_test`,
    },
  };
});

import { POST } from "../src/app/api/organizations/[organizationId]/billing/checkout/route";
import { admin, fixture } from "./helpers";

const fetchMock = vi.fn();
let issued = "";
beforeEach(() => {
  fetchMock.mockImplementation(async () => {
    issued = "sub_" + crypto.randomUUID().replace(/-/g, "").slice(0, 16);
    return new Response(JSON.stringify({ id: issued, plan_id: "plan_ordering_route" }), {
      status: 200,
    });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
});

const call = (organizationId: string, body: unknown = { plan: "ordering" }) =>
  POST(
    new Request(`http://localhost:3000/api/organizations/${organizationId}/billing/checkout`, {
      method: "POST",
      headers: { origin: "http://localhost:3000", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ organizationId }) }
  );

describe("POST /billing/checkout (web purchase)", () => {
  for (const trial of [false, true]) {
    it(`returns a Razorpay subscription for an owner (auto trial ${trial})`, async () => {
      await admin(async (_d, p) => {
        await p.query(
          "update app_private.plan_settings set auto_trial_enabled=$1,dunning_grace_enabled=$1",
          [trial]
        );
      });
      const f = await fixture();
      session.userId = f.actor.userId;
      const res = await call(f.outlet.organizationId);
      const body = (await res.json()) as Record<string, unknown>;
      expect(body["message"]).toBeUndefined();
      expect(res.status).toBe(200);
      expect(body).toMatchObject({
        subscriptionId: issued,
        keyId: "rzp_test_route",
        planId: "plan_ordering_route",
        currency: "INR",
      });
      // A second click on the same plan reuses the reserved subscription instead of locking the owner out.
      const again = await call(f.outlet.organizationId);
      expect(again.status).toBe(200);
      expect(((await again.json()) as { subscriptionId: string }).subscriptionId).toBe(issued);
    });
  }
});
