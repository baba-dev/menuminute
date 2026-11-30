import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  reserveSource: vi.fn(),
  reserveToken: vi.fn(),
  verifiedOrderSource: vi.fn(),
  reserveOrderSource: vi.fn(),
  reserveOrderCapability: vi.fn(),
}));

vi.mock("@/modules/orders/rate-limit", () => ({
  verifiedOrderSource: mocks.verifiedOrderSource,
  reserveOrderSource: mocks.reserveOrderSource,
  reserveOrderCapability: mocks.reserveOrderCapability,
}));
vi.mock("@/modules/tiffin/rate-limit", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/modules/tiffin/rate-limit")>();
  return {
    ...actual,
    reserveTiffinPublicSource: mocks.reserveSource,
    reserveTiffinPublicToken: mocks.reserveToken,
  };
});

import { env } from "../src/lib/config/env";
import { POST as bookPOST } from "../src/app/api/public-tiffin/[publicMenuId]/book/route";
import { GET as trackGET } from "../src/app/api/public-orders/[orderId]/route";
import { tiffinBookingInputSchema, tiffinBookingRequestHash } from "../src/modules/tiffin/booking";
import { getGuestOrderTracking } from "../src/modules/orders/service";
import {
  addDays,
  bookingBody,
  localToday,
  seed,
  sql,
  type Seed,
} from "./helpers/tiffin-booking-seed";

const origin = new URL(env.APP_URL).origin;
beforeEach(() => {
  vi.stubEnv("TIFFIN_ENABLED", "true");
  mocks.reserveSource.mockReset().mockResolvedValue(true);
  mocks.reserveToken.mockReset().mockResolvedValue(true);
  mocks.verifiedOrderSource.mockReset().mockReturnValue("203.0.113.10");
  mocks.reserveOrderSource.mockReset().mockResolvedValue(true);
  mocks.reserveOrderCapability.mockReset().mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

const ctx = (token: string) => ({ params: Promise.resolve({ publicMenuId: token }) });
const post = (token: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`${origin}/api/public-tiffin/${token}/book`, {
    method: "POST",
    headers: { origin, "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const tomorrow = async (o: Seed) => addDays(await localToday(o.timezone), 1);
const book = (o: Seed, body: unknown, headers?: Record<string, string>) =>
  bookPOST(post(o.token, body, headers), ctx(o.token));
const noStore = (res: Response) => expect(res.headers.get("cache-control")).toBe("no-store");

describe("public booking route — checks and fail-closed behavior", () => {
  it("answers identical 404 bodies for flag off, malformed, unknown and non-tiffin tokens", async () => {
    const o = await seed();
    const body = bookingBody(o, await tomorrow(o));
    const results: { status: number; text: string }[] = [];
    const collect = async (res: Response) => {
      noStore(res);
      results.push({ status: res.status, text: await res.text() });
    };
    vi.stubEnv("TIFFIN_ENABLED", "false");
    await collect(await book(o, body));
    // Flag check is first: even a bad origin and a wrong content type stay a plain 404.
    await collect(
      await bookPOST(
        post(o.token, body, { origin: "https://evil.invalid", "content-type": "text/plain" }),
        ctx(o.token)
      )
    );
    expect(mocks.reserveSource).not.toHaveBeenCalled();
    vi.stubEnv("TIFFIN_ENABLED", "true");
    await collect(await bookPOST(post("no-such-token-1", body), ctx("no-such-token-1")));
    await collect(await bookPOST(post("bad token!", body), ctx("bad token!")));
    await sql(
      "update restaurants set outlet_type='restaurant',fulfillment_modes=array['pickup'] where id=$1",
      [o.outletId]
    );
    await collect(await book(o, body));
    expect(results.every((r) => r.status === 404)).toBe(true);
    expect(new Set(results.map((r) => r.text)).size).toBe(1);
    expect(JSON.parse(results[0]!.text)).toEqual({ message: "Menu unavailable" });
  });

  it("enforces origin (403), JSON (415), declared and streamed size (413) and bad JSON (400)", async () => {
    const o = await seed();
    expect((await book(o, {}, { origin: "https://evil.invalid" })).status).toBe(403);
    expect((await book(o, "x", { "content-type": "text/plain" })).status).toBe(415);
    for (const res of [
      await book(o, "x", { origin: "" }),
      await book(o, "x", { origin: "https://evil.invalid" }),
    ])
      noStore(res);
    // Origin and content type are checked before any source reservation.
    expect(mocks.reserveSource).not.toHaveBeenCalled();

    const declared = await book(o, "{}", { "content-length": "16385" });
    expect(declared.status).toBe(413);
    noStore(declared);
    expect((await book(o, "{}", { "content-length": "abc" })).status).toBe(413);

    const big = new TextEncoder().encode("a".repeat(16385));
    const streamed = new Request(`${origin}/api/public-tiffin/${o.token}/book`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: new ReadableStream({
        start(c) {
          c.enqueue(big);
          c.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    const res = await bookPOST(streamed, ctx(o.token));
    expect(res.status).toBe(413);
    noStore(res);

    const badJson = await book(o, "{not json");
    expect(badJson.status).toBe(400);
    noStore(badJson);
    const invalid = await book(o, { nonsense: true });
    expect(invalid.status).toBe(422);
    noStore(invalid);
    expect(await sql("select 1 from orders where restaurant_id=$1", [o.outletId])).toHaveLength(0);
  });

  it("reserves the source then the token with the book operation and answers 429 when denied", async () => {
    const o = await seed();
    const body = bookingBody(o, await tomorrow(o));
    mocks.reserveSource.mockResolvedValueOnce(false);
    const s = await book(o, body);
    expect(s.status).toBe(429);
    noStore(s);
    expect(mocks.reserveSource).toHaveBeenCalledWith("book", "203.0.113.10");
    expect(mocks.reserveToken).not.toHaveBeenCalled();
    mocks.reserveToken.mockResolvedValueOnce(false);
    const t = await book(o, body);
    expect(t.status).toBe(429);
    noStore(t);
    expect(mocks.reserveToken).toHaveBeenCalledWith("book", "203.0.113.10", o.token);
    expect(await sql("select 1 from orders where restaurant_id=$1", [o.outletId])).toHaveLength(0);
  });

  it("fails closed (503) for an untrusted source and for limiter failures", async () => {
    const o = await seed();
    const body = bookingBody(o, await tomorrow(o));
    mocks.verifiedOrderSource.mockImplementationOnce(() => {
      throw new Error("untrusted");
    });
    const a = await book(o, body);
    expect(a.status).toBe(503);
    noStore(a);
    mocks.reserveSource.mockRejectedValueOnce(new Error("redis down"));
    expect((await book(o, body)).status).toBe(503);
    mocks.reserveToken.mockRejectedValueOnce(new Error("redis down"));
    expect((await book(o, body)).status).toBe(503);
    expect(await sql("select 1 from orders where restaurant_id=$1", [o.outletId])).toHaveLength(0);
  });
});

describe("public booking route — booking", () => {
  it("creates (201), replays idempotently (200) and never leaks address, phone or ids", async () => {
    const o = await seed();
    const body = bookingBody(o, await tomorrow(o), {
      fulfillmentMode: "delivery",
      delivery: { areaId: o.area, address: "12 Lotus Lane, Flat 4", notes: "Ring twice" },
    });
    const created = await book(o, body);
    expect(created.status).toBe(201);
    noStore(created);
    const first = await created.json();
    expect(first).toMatchObject({ totalMinor: "39000", isDuplicate: false, status: "pending" });
    const replay = await book(o, body);
    expect(replay.status).toBe(200);
    noStore(replay);
    expect(await replay.json()).toEqual({ ...first, isDuplicate: true });
    const text = JSON.stringify(first);
    for (const secret of ["Lotus", "Ring twice", "9876543210", "Asha", o.org, o.area, "bookingId"])
      expect(text).not.toContain(secret);
  });

  it("returns stable error codes with no-store and no database text", async () => {
    const o = await seed({ slot: { capacity: 2 } });
    const date = await tomorrow(o);
    const sold = await book(o, bookingBody(o, date));
    expect(sold.status).toBe(409);
    noStore(sold);
    expect(await sold.json()).toMatchObject({ code: "TIFFIN_SOLD_OUT" });
    const stale = await seed();
    const changed = await book(stale, bookingBody(stale, date, { quotedTotalMinor: "1" }));
    expect(changed.status).toBe(409);
    expect(await changed.json()).toMatchObject({ code: "TIFFIN_QUOTE_CHANGED" });
    const key = crypto.randomUUID();
    const ok = await book(stale, bookingBody(stale, date, { clientSubmissionKey: key }));
    expect(ok.status).toBe(201);
    const reused = await book(
      stale,
      bookingBody(stale, date, {
        clientSubmissionKey: key,
        lines: [{ comboId: stale.snack, addonIds: [], quantity: 1 }],
        quotedTotalMinor: "8000",
      })
    );
    expect(reused.status).toBe(409);
    expect(await reused.json()).toMatchObject({ code: "TIFFIN_KEY_REUSED" });
    const delivery = await book(
      stale,
      bookingBody(stale, date, {
        fulfillmentMode: "delivery",
        delivery: { areaId: "missing-area", address: "1 Road" },
      })
    );
    expect(delivery.status).toBe(422);
    expect(await delivery.json()).toMatchObject({ message: "Delivery area unavailable" });
  });
});

describe("tracking a booking through the existing public tracking path", () => {
  const ORDER_KEYS = [
    "createdAt",
    "currency",
    "fulfillmentMode",
    "id",
    "notes",
    "orderNumber",
    "paymentStatus",
    "point",
    "rejectionReason",
    "requestedFulfillmentAt",
    "status",
    "subtotalMinor",
    "taxMinor",
    "totalMinor",
    "updatedAt",
  ];

  it("tracks the booking with the returned token; the payload keeps the pre-existing keys only", async () => {
    const o = await seed();
    const created = await book(
      o,
      bookingBody(o, await tomorrow(o), {
        fulfillmentMode: "delivery",
        delivery: { areaId: o.area, address: "12 Lotus Lane, Flat 4", notes: "Ring twice" },
      })
    );
    const b = await created.json();
    const res = await trackGET(
      new Request(
        `${origin}/api/public-orders/${b.orderId}?token=${o.token}&trackingToken=${b.trackingToken}`
      ),
      { params: Promise.resolve({ orderId: b.orderId }) }
    );
    expect(res.status).toBe(200);
    noStore(res);
    const tracked = await res.json();
    expect(tracked.order).toMatchObject({
      id: b.orderId,
      orderNumber: b.orderNumber,
      status: "pending",
      fulfillmentMode: "delivery",
      totalMinor: 39000,
    });
    expect(Object.keys(tracked.order).sort()).toEqual(ORDER_KEYS);
    expect(Object.keys(tracked).sort()).toEqual([
      "events",
      "items",
      "order",
      "outlet",
      "partReady",
    ]);
    expect(Object.keys(tracked.outlet).sort()).toEqual(["currency", "name"]);
    const text = JSON.stringify(tracked);
    for (const secret of [
      "Lotus",
      "Ring twice",
      "9876543210",
      "Asha",
      "deliveryAddress",
      "deliveryNotes",
      "address",
      "customerPhone",
      "customerName",
      o.org,
      o.area,
    ])
      expect(text).not.toContain(secret);
    // The same capability through the service the tracking page uses.
    const viaService = await getGuestOrderTracking(o.token, b.orderId, b.trackingToken);
    expect(Object.keys(viaService).sort()).toEqual([
      "events",
      "items",
      "order",
      "outlet",
      "partReady",
    ]);
    // Another booking's tracking token does not open this order.
    const wrong = await trackGET(
      new Request(
        `${origin}/api/public-orders/${b.orderId}?token=${o.token}&trackingToken=trk-nope`
      ),
      { params: Promise.resolve({ orderId: b.orderId }) }
    );
    expect(wrong.status).toBe(404);
  });
});

describe("request hash sent to the database", () => {
  it("ignores a client-supplied hash (strict schema rejects it) and stores the server hash", async () => {
    const o = await seed();
    const date = await tomorrow(o);
    const forged = await book(o, bookingBody(o, date, { requestHash: "a".repeat(64) }));
    expect(forged.status).toBe(422);
    const sent = bookingBody(o, date);
    const ok = await (await book(o, sent)).json();
    const [row] = await sql<{ request_hash: string }>(
      "select request_hash from orders where id=$1",
      [ok.orderId]
    );
    expect(row!.request_hash).toBe(tiffinBookingRequestHash(tiffinBookingInputSchema.parse(sent)));
  });
});
