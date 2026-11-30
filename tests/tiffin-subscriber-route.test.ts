import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  reserveSource: vi.fn(),
  reserveToken: vi.fn(),
  verifiedOrderSource: vi.fn(),
}));
vi.mock("@/modules/orders/rate-limit", () => ({ verifiedOrderSource: mocks.verifiedOrderSource }));
vi.mock("@/modules/tiffin/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/tiffin/rate-limit")>();
  return {
    ...actual,
    reserveTiffinPublicSource: mocks.reserveSource,
    reserveTiffinPublicToken: mocks.reserveToken,
  };
});

import { env } from "../src/lib/config/env";
import { GET, POST } from "../src/app/api/public-tiffin/subscriber/[token]/route";
import { issueCustomerLink, saveCustomer } from "../src/modules/tiffin/customers";
import { saveSubscription } from "../src/modules/tiffin/subscriptions";
import { addDays, localToday, seed } from "./helpers/tiffin-booking-seed";

const origin = new URL(env.APP_URL).origin;
beforeEach(() => {
  vi.stubEnv("TIFFIN_ENABLED", "true");
  mocks.reserveSource.mockReset().mockResolvedValue(true);
  mocks.reserveToken.mockReset().mockResolvedValue(true);
  mocks.verifiedOrderSource.mockReset().mockReturnValue("203.0.113.10");
});
afterEach(() => vi.unstubAllEnvs());

const ctx = (token: string) => ({ params: Promise.resolve({ token }) });
const get = (token: string) => GET(new Request(`${origin}/x`), ctx(token));
const post = (token: string, body: unknown, headers: Record<string, string> = {}) =>
  POST(
    new Request(`${origin}/x`, {
      method: "POST",
      headers: { origin, "content-type": "application/json", ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
    ctx(token)
  );

async function setup() {
  const o = await seed({ paid: true });
  const customer = await saveCustomer(o.actor, o.outletId, {
    name: "Meera Iyer",
    phone: `+9196${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`,
  });
  const date = addDays(await localToday(o.timezone), 3);
  const sub = await saveSubscription(o.actor, o.outletId, {
    customerId: customer.id,
    slotKind: "lunch",
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    comboId: o.thali,
    quantity: 1,
    fulfillmentMode: "pickup",
    startDate: addDays(date, -5),
  });
  const { token } = await issueCustomerLink(o.actor, o.outletId, { id: customer.id });
  return { o, token, sub, date };
}

describe("subscriber route", () => {
  it("serves the subscriber's own view with no-store and no contact details", async () => {
    const { token } = await setup();
    const res = await get(token);
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    const text = await res.text();
    expect(JSON.parse(text).firstName).toBe("Meera");
    expect(text).not.toMatch(/Iyer|\+96/);
  });

  it("answers identical 404s for flag off, malformed, unknown tokens", async () => {
    const { token } = await setup();
    const bodies: string[] = [];
    vi.stubEnv("TIFFIN_ENABLED", "false");
    bodies.push(await (await get(token)).text());
    vi.stubEnv("TIFFIN_ENABLED", "true");
    for (const bad of ["x", "0".repeat(64), "G".repeat(64)]) {
      const res = await get(bad);
      expect(res.status).toBe(404);
      expect(res.headers.get("cache-control")).toBe("private, no-store");
      bodies.push(await res.text());
    }
    expect(new Set(bodies).size).toBe(1);
  });

  it("skips a date through POST and rejects unknown actions and extra keys", async () => {
    const { token, sub, date } = await setup();
    const ok = await post(token, { kind: "skip", id: sub.id, date, skip: true });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ skipped: true });
    expect((await post(token, { kind: "pause", id: sub.id, paused: true })).status).toBe(200);
    expect((await post(token, { kind: "drop", id: sub.id })).status).toBeGreaterThanOrEqual(400);
    expect(
      (await post(token, { kind: "skip", id: sub.id, date, skip: true, x: 1 })).status
    ).toBeGreaterThanOrEqual(400);
    expect((await post(token, "{not json")).status).toBeGreaterThanOrEqual(400);
  });

  it("checks origin and content type for POST, and bounds the body", async () => {
    const { token, sub, date } = await setup();
    const body = { kind: "skip", id: sub.id, date, skip: true };
    expect((await post(token, body, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(token, body, { "content-type": "text/plain" })).status).toBe(415);
    const big = await post(token, body, { "content-length": "999999" });
    expect(big.status).toBe(413);
  });

  it("limits fail closed: 429 when denied, 503 when the limiter or the source check fails", async () => {
    const { token } = await setup();
    mocks.reserveSource.mockResolvedValueOnce(false);
    expect((await get(token)).status).toBe(429);
    mocks.reserveToken.mockResolvedValueOnce(false);
    expect((await get(token)).status).toBe(429);
    mocks.reserveSource.mockRejectedValueOnce(new Error("redis down"));
    expect((await get(token)).status).toBe(503);
    mocks.verifiedOrderSource.mockImplementationOnce(() => {
      throw new Error("untrusted");
    });
    expect((await get(token)).status).toBe(503);
  });
});
