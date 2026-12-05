import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Pool } from "pg";
import { sql } from "./helpers/tiffin-booking-seed";
import { bookAt, seedTomorrow } from "./helpers/tiffin-book-at";

const worker = new Pool({ connectionString: process.env["WORKER_DATABASE_URL"], max: 2 });
const app = new Pool({ connectionString: process.env["DATABASE_URL"], max: 1 });
afterAll(async () => {
  await worker.end();
  await app.end();
});
beforeEach(() => vi.stubEnv("TIFFIN_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

const scrub = (days: number, pool: Pool = worker) =>
  pool.query<{ r: Record<string, number> }>("select app_private.tiffin_scrub_addresses($1) r", [
    days,
  ]);
const ageBooking = (orderId: string, days: number) =>
  sql("update tiffin_bookings set local_date=(current_date - $2::int) where order_id=$1", [
    orderId,
    days,
  ]);

describe("tiffin address retention", () => {
  it("scrubs only old bookings, keeps totals, names and item snapshots, and is idempotent", async () => {
    const { o, tomorrow } = await seedTomorrow({ paid: true });
    const old = await bookAt(o, tomorrow, {
      mode: "delivery",
      name: "Old Guest",
      phone: "+919800000001",
    });
    const recent = await bookAt(o, tomorrow, {
      mode: "delivery",
      name: "New Guest",
      phone: "+919800000002",
    });
    await ageBooking(old.orderId, 120);
    await ageBooking(recent.orderId, 10);

    const first = (await scrub(90)).rows[0]!.r;
    expect(first["bookings"]).toBeGreaterThanOrEqual(1);
    const rows = await sql<{
      order_id: string;
      delivery_address: string | null;
      delivery_notes: string | null;
      customer_phone: string | null;
      customer_name: string | null;
      total_minor: string;
    }>(
      `select bk.order_id,bk.delivery_address,bk.delivery_notes,o.customer_phone,o.customer_name,o.total_minor::text
       from tiffin_bookings bk join orders o on o.id=bk.order_id and o.restaurant_id=bk.outlet_id
       where bk.outlet_id=$1`,
      [o.outletId]
    );
    const oldRow = rows.find((r) => r.order_id === old.orderId)!;
    const newRow = rows.find((r) => r.order_id === recent.orderId)!;
    expect(oldRow).toMatchObject({
      delivery_address: null,
      delivery_notes: null,
      customer_phone: null,
      customer_name: "Old Guest",
      total_minor: "39000",
    });
    expect(newRow).toMatchObject({
      delivery_address: "12 Rose Lane",
      delivery_notes: "Ring twice",
      customer_phone: "+919800000002",
    });
    const items = await sql<{ n: string }>(
      "select count(*)::text n from order_items where order_id=$1 and item_name is not null",
      [old.orderId]
    );
    expect(items[0]!.n).not.toBe("0");

    const audits = await sql<{ after: string }>(
      "select after from audit_logs where restaurant_id=$1 and action='tiffin.address.scrub'",
      [o.outletId]
    );
    expect(audits).toHaveLength(1);
    expect(JSON.parse(audits[0]!.after)).toMatchObject({ days: 90, bookings: 1, phones: 1 });
    expect(audits[0]!.after).not.toMatch(/Rose Lane|9800000001/);

    const second = (await scrub(90)).rows[0]!.r;
    expect(second["bookings"]).toBe(0);
    expect(second["phones"]).toBe(0);
  });

  it("rejects out-of-range retention and only the worker can run it", async () => {
    await expect(scrub(0)).rejects.toThrow("Invalid retention");
    await expect(scrub(29)).rejects.toThrow("Invalid retention");
    await expect(scrub(4000)).rejects.toThrow("Invalid retention");
    await expect(scrub(90, app)).rejects.toThrow(/permission denied/);
  });
});
