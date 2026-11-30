import { createHash } from "node:crypto";
import { addDays, localToday, seed, sql, type Seed } from "./tiffin-booking-seed";

export type BookOpts = {
  mode?: "pickup" | "delivery";
  name?: string;
  phone?: string;
  address?: string;
  notes?: string;
};

/**
 * Books through tiffin_book_at with an injected clock 8 days ago, so a booking for tomorrow is accepted
 * even for a slot whose cutoff (a week) has already passed by the real clock.
 */
export async function bookAt(o: Seed, date: string, opts: BookOpts = {}) {
  const mode = opts.mode ?? "pickup";
  const body: Record<string, unknown> = {
    clientSubmissionKey: crypto.randomUUID(),
    localDate: date,
    slotKind: "lunch",
    fulfillmentMode: mode,
    lines: [{ comboId: o.thali, addonIds: [o.extraRoti], quantity: 3 }],
    quotedTotalMinor: "39000",
    customerName: opts.name ?? "Asha Rao",
    customerPhone: opts.phone ?? "+919876543210",
  };
  if (opts.notes) body["notes"] = opts.notes;
  if (mode === "delivery") {
    body["deliveryAreaId"] = o.area;
    body["deliveryAddress"] = opts.address ?? "12 Rose Lane";
    body["deliveryNotes"] = "Ring twice";
  }
  body["requestHash"] = createHash("sha256").update(JSON.stringify(body)).digest("hex");
  const now = new Date(Date.now() - 8 * 86400_000).toISOString();
  const r = await sql<{ b: { orderId: string; bookingId: string } }>(
    "select app_private.tiffin_book_at($1,$2::jsonb,$3::timestamptz) b",
    [o.token, body, now]
  );
  return r[0]!.b;
}

/** A paid (Ordering) or free seed whose lunch cutoff has passed for tomorrow (outlet-local). */
export async function seedTomorrow(opts: { paid?: boolean } = {}) {
  const o = await seed({ paid: opts.paid, slot: { cutoff: 10080 } });
  return { o, tomorrow: addDays(await localToday(o.timezone), 1) };
}
