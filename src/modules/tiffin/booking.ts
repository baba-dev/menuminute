import { createHash } from "node:crypto";
import { z } from "zod";
import { getPool } from "@/db";
import { AppError, ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { SLOT_KINDS, tiffinFlagEnabled, tiffinQuoteInputSchema, type SlotKind } from "./contracts";

/**
 * Tiffin & Home-Chef Hub phase 3 public booking. The booking is created by the 0119 definer function
 * app_private.tiffin_book, which re-reads prices, enforces the cutoff, capacity, offer and
 * entitlement rules and owns idempotency; nothing here is a source of truth. This module validates the
 * untrusted body, computes the canonical request hash on the server (a client-supplied hash is never
 * accepted) and maps every database failure to a stable, safe application error.
 */

const MAX_TOTAL_MINOR = 2147483647;
const idSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const tokenSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9_-]+$/);
/**
 * No phone normalizer exists in the codebase (the CRM and guest-profile code only length-check), and
 * the public offer does not expose the outlet country, so a national number cannot be resolved here.
 * The client therefore sends E.164 (the checkout UI normalizes before submit) and only the E.164
 * shape is validated, identical to the database's own check.
 */
const phoneSchema = z
  .string()
  .regex(/^\+[1-9][0-9]{7,14}$/, "Enter the phone number with country code");
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((value) => (value ? value : undefined));

export const tiffinBookingInputSchema = z
  .strictObject({
    clientSubmissionKey: z.string().uuid(),
    localDate: tiffinQuoteInputSchema.shape.localDate,
    slotKind: z.enum(SLOT_KINDS),
    fulfillmentMode: z.enum(["pickup", "delivery"]),
    lines: z
      .array(
        z.strictObject({
          comboId: idSchema,
          addonIds: z
            .array(idSchema)
            .max(20)
            .refine((ids) => new Set(ids).size === ids.length, "Add-ons must be unique")
            .default([]),
          quantity: z.number().int().positive().safe(),
        })
      )
      .min(1)
      .max(100),
    /** A decimal string of minor units; a JSON number is rejected so no bigint travels as a float. */
    quotedTotalMinor: z
      .string()
      .regex(/^(0|[1-9][0-9]{0,9})$/)
      .refine((value) => Number(value) <= MAX_TOTAL_MINOR, "Total too large"),
    customer: z.strictObject({
      name: z.string().trim().min(1).max(80),
      phone: phoneSchema,
    }),
    delivery: z
      .strictObject({
        areaId: idSchema,
        address: z.string().trim().min(1).max(300),
        notes: optionalText(300),
      })
      .optional(),
    notes: optionalText(500),
  })
  .superRefine((value, ctx) => {
    if (value.fulfillmentMode === "delivery" && !value.delivery)
      ctx.addIssue({ code: "custom", path: ["delivery"], message: "Delivery details required" });
    if (value.fulfillmentMode === "pickup" && value.delivery)
      ctx.addIssue({ code: "custom", path: ["delivery"], message: "Not allowed for pickup" });
  });

export type TiffinBookingInput = z.output<typeof tiffinBookingInputSchema>;

/**
 * SHA-256 hex of a canonical JSON of the cart and contact fields, excluding the submission key. Lines
 * and add-ons are sorted so ordering never changes the hash; any other field change does. The
 * database stores it with the order and treats a different hash under the same key as key reuse.
 */
export function tiffinBookingRequestHash(input: TiffinBookingInput): string {
  const lines = input.lines
    .map((line) => ({
      comboId: line.comboId,
      addonIds: [...line.addonIds].sort(),
      quantity: line.quantity,
    }))
    .sort(
      (a, b) =>
        (a.comboId < b.comboId ? -1 : a.comboId > b.comboId ? 1 : 0) ||
        (a.addonIds.join(",") < b.addonIds.join(",")
          ? -1
          : a.addonIds.join(",") > b.addonIds.join(",")
            ? 1
            : 0) ||
        a.quantity - b.quantity
    );
  const canonical = JSON.stringify({
    v: 1,
    localDate: input.localDate,
    slotKind: input.slotKind,
    fulfillmentMode: input.fulfillmentMode,
    lines,
    quotedTotalMinor: input.quotedTotalMinor,
    customer: { name: input.customer.name, phone: input.customer.phone },
    delivery: input.delivery
      ? {
          areaId: input.delivery.areaId,
          address: input.delivery.address,
          notes: input.delivery.notes ?? null,
        }
      : null,
    notes: input.notes ?? null,
  });
  return createHash("sha256").update(canonical).digest("hex");
}

/** Client-safe booking result: no address, phone, booking id or organization id. */
export type BookingResult = {
  orderId: string;
  trackingToken: string;
  orderNumber: number;
  status: string;
  totalMinor: string;
  currency: string;
  localDate: string;
  slotKind: SlotKind;
  fulfillmentMode: "pickup" | "delivery";
  isDuplicate: boolean;
};

// ── Errors ────────────────────────────────────────────────────────────────────────────────────────

/** A 409 with a stable machine code the client branches on (the base ConflictError code is fixed). */
function conflict(message: string, code: string) {
  const error = new ConflictError(message);
  Object.defineProperty(error, "code", { value: code, enumerable: true });
  return error;
}

const CHECK_DETAILS = "Check the booking details";
/** 22023 messages raised by tiffin_book that are safe and useful to show to the diner. */
const SAFE_VALIDATION = new Set([
  "Delivery needs an area and an address",
  "Delivery area unavailable",
  "Unsupported fulfillment mode",
  "A selected meal is not offered for this date",
  "A selected add-on is not available",
  "This meal is not available",
  "Booking date is outside the booking window",
  "Order total too large",
]);

/**
 * Maps a tiffin_book failure to a safe application error and throws it. Raw database text, constraint
 * names and DETAIL are never exposed; unknown failures become a generic 500.
 */
export function mapBookingError(error: unknown): never {
  if (error instanceof AppError) throw error;
  const inner = error instanceof Error && error.cause ? error.cause : error;
  const field = (key: "code" | "message") =>
    typeof inner === "object" && inner !== null && key in inner
      ? String((inner as Record<string, unknown>)[key])
      : "";
  const code = field("code");
  const message = field("message");
  if (code === "22023") {
    if (message === "Menu unavailable") throw new NotFoundError("Menu");
    if (message === "Invalid booking") throw new ValidationError(CHECK_DETAILS);
    if (SAFE_VALIDATION.has(message)) throw new ValidationError(message);
    if (message === "This meal is sold out")
      throw conflict("This meal is sold out", "TIFFIN_SOLD_OUT");
    if (message === "Booking for this meal has closed")
      throw conflict("Booking for this meal has closed", "TIFFIN_CUTOFF_PASSED");
    if (message === "Submission key reused with different cart")
      throw conflict(
        "This booking was already submitted with different items",
        "TIFFIN_KEY_REUSED"
      );
    if (message === "Online booking is unavailable while sales tax is enabled for this outlet")
      throw conflict("Online booking is unavailable for this outlet", "TIFFIN_BOOKING_UNAVAILABLE");
    throw new ValidationError(CHECK_DETAILS);
  }
  if (code === "42501") {
    if (message === "Free monthly order limit reached")
      throw conflict(
        "This restaurant is not taking new online orders right now.",
        "TIFFIN_BOOKING_UNAVAILABLE"
      );
    if (message === "Online ordering is not enabled for this outlet")
      throw conflict(
        "Online ordering is not enabled for this outlet.",
        "TIFFIN_BOOKING_UNAVAILABLE"
      );
  }
  if (code === "40001" && message === "The menu changed; please review your booking")
    throw conflict("The menu changed; please review your booking", "TIFFIN_QUOTE_CHANGED");
  if (code === "40001" || code === "40P01")
    throw conflict("Bookings are busy right now. Please try again.", "TIFFIN_RETRY");
  const failure = new AppError("The booking could not be completed", "TIFFIN_BOOKING_FAILED", 500);
  Object.defineProperty(failure, "cause", { value: error, enumerable: false });
  throw failure;
}

// ── Service ───────────────────────────────────────────────────────────────────────────────────────

function fieldErrors(error: z.ZodError): Record<string, string[]> {
  const fields: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    (fields[key] ??= []).push(issue.message);
  }
  return fields;
}

/**
 * Creates one tiffin booking (a real order) for a public QR token. With the flag off, or for any
 * unknown, revoked, unpublished or non-tiffin token, it throws the same NotFoundError. A retry with
 * the same clientSubmissionKey and the same cart returns the original booking with isDuplicate.
 */
export async function bookTiffin(token: string, raw: unknown): Promise<BookingResult> {
  if (!tiffinFlagEnabled()) throw new NotFoundError("Menu");
  const publicToken = tokenSchema.safeParse(token);
  if (!publicToken.success) throw new NotFoundError("Menu");
  const parsed = tiffinBookingInputSchema.safeParse(raw);
  if (!parsed.success) throw new ValidationError(CHECK_DETAILS, fieldErrors(parsed.error));
  const input = parsed.data;
  const payload = {
    clientSubmissionKey: input.clientSubmissionKey,
    requestHash: tiffinBookingRequestHash(input),
    localDate: input.localDate,
    slotKind: input.slotKind,
    fulfillmentMode: input.fulfillmentMode,
    lines: input.lines.map((line) => ({
      comboId: line.comboId,
      addonIds: line.addonIds,
      quantity: line.quantity,
    })),
    quotedTotalMinor: input.quotedTotalMinor,
    customerName: input.customer.name,
    customerPhone: input.customer.phone,
    ...(input.delivery
      ? {
          deliveryAreaId: input.delivery.areaId,
          deliveryAddress: input.delivery.address,
          ...(input.delivery.notes ? { deliveryNotes: input.delivery.notes } : {}),
        }
      : {}),
    ...(input.notes ? { notes: input.notes } : {}),
  };
  try {
    const result = await getPool().query<{ r: Record<string, unknown> }>(
      "select app_private.tiffin_book($1,$2::jsonb) as r",
      [publicToken.data, JSON.stringify(payload)]
    );
    const r = result.rows[0]!.r;
    return {
      orderId: String(r["orderId"]),
      trackingToken: String(r["trackingToken"]),
      orderNumber: Number(r["orderNumber"]),
      status: String(r["status"]),
      totalMinor: String(r["totalMinor"]),
      currency: String(r["currency"]),
      localDate: String(r["localDate"]),
      slotKind: r["slotKind"] as SlotKind,
      fulfillmentMode: r["fulfillmentMode"] as "pickup" | "delivery",
      isDuplicate: r["isDuplicate"] === true,
    };
  } catch (error) {
    mapBookingError(error);
  }
}
