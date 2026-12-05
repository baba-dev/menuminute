import { sql } from "drizzle-orm";
import { z } from "zod";
import { AppError, NotFoundError, RateLimitError, ValidationError } from "@/lib/errors";
import { redisClient } from "@/lib/redis";
import { withOutletRead, type Actor } from "@/modules/tenancy/service";
import { SLOT_KINDS, tiffinFlagEnabled, tiffinQuoteInputSchema, type SlotKind } from "./contracts";
import { mapTiffinError } from "./service";

/**
 * Tiffin job cards (prep totals, packing list, delivery route) for one outlet-local date and slot.
 * The 0121 definer function re-checks membership and outlet scope, applies the cutoff, excludes
 * rejected/cancelled/expired orders and builds the route only for an Ordering-entitled outlet and a
 * caller who can read orders, so customer phone/address never leave PostgreSQL otherwise. Nothing here
 * logs or caches the result: it contains private customer data.
 */

export type JobCardRouteStop = {
  orderNumber: number;
  customerName: string | null;
  customerPhone: string | null;
  address: string | null;
  notes: string | null;
  /** Decimal string of minor units; "0" once the order is marked paid. */
  amountDueMinor: string;
  /** The order's own payment_status (unpaid | paid | voided). */
  paymentStatus: string;
};
export type JobCard = {
  date: string;
  slotKind: SlotKind;
  /** True from the cutoff instant on (inclusive). */
  locked: boolean;
  /** Cutoff instant, UTC ISO-8601. */
  cutoffAt: string;
  pendingCount: number;
  /** Total meals (combo quantities) over every counted booking. */
  meals: number;
  /** Counted bookings; packing and route list at most 500 of them (lowest order numbers first). */
  bookingCount: number;
  truncated: boolean;
  /** True when a counted order's combo was edited after it was booked: dish totals may differ from what was sold. */
  prepStale: boolean;
  prep: {
    combos: { id: string; name: string; quantity: number }[];
    dishes: { label: string; quantity: number }[];
    addons: { label: string; quantity: number }[];
  };
  packing: {
    orderNumber: number;
    customerName: string | null;
    lines: {
      comboId: string | null;
      name: string;
      quantity: number;
      /** The booking-time item summary, e.g. "Dal x1, Roti x4". */
      summary: string | null;
      addons: string[];
    }[];
    fulfillmentMode: string;
    status: string;
    pending: boolean;
    notes: string | null;
  }[];
  /** Null unless the outlet has the Ordering entitlement and the caller can read orders. */
  route: { areaName: string | null; stops: JobCardRouteStop[] }[] | null;
  /** True when route is withheld because the outlet lacks the Ordering entitlement (upsell). */
  routeLocked: boolean;
  /** True when route is withheld because the caller's role cannot read orders. */
  routeRestricted: boolean;
};

const querySchema = z
  .object({
    date: tiffinQuoteInputSchema.shape.localDate,
    slot: z.enum(SLOT_KINDS),
  })
  .strict();

const notFound = () => new NotFoundError("Menu");

/** Per actor and outlet, per minute: the response carries customer phone numbers and addresses. */
const BUDGET_PER_MINUTE = 60;
async function jobCardBudget(actor: Actor, outletId: string) {
  const redis = await redisClient("cache");
  const key = `tiffin:jobcard:${actor.userId}:${outletId}`;
  const n = await redis.eval(
    "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],60) end; return n",
    { keys: [key], arguments: [] }
  );
  if (Number(n) > BUDGET_PER_MINUTE) throw new RateLimitError(60);
}

export async function readJobCard(
  actor: Actor,
  outletId: string,
  raw: { date?: unknown; slot?: unknown }
): Promise<JobCard> {
  if (!tiffinFlagEnabled()) throw notFound();
  const parsed = querySchema.safeParse(raw);
  if (!parsed.success) {
    const fields: Record<string, string[]> = {};
    for (const issue of parsed.error.issues)
      (fields[issue.path.join(".") || "_"] ??= []).push(issue.message);
    throw new ValidationError("Invalid job card request", fields);
  }
  const { date, slot } = parsed.data;
  let card: JobCard;
  try {
    card = await withOutletRead(actor, outletId, "menu.read", async (tx) => {
      const result = await tx.execute<{ r: JobCard }>(
        sql`select app_private.tiffin_job_card(${outletId},${date}::date,${slot}) as r`
      );
      return result.rows[0]!.r;
    });
  } catch (error) {
    if (error instanceof AppError) throw error;
    const inner = error instanceof Error && error.cause ? error.cause : error;
    const code =
      typeof inner === "object" && inner !== null && "code" in inner
        ? String((inner as { code: unknown }).code)
        : "";
    if (code === "22023") throw notFound();
    mapTiffinError(error);
  }
  // Charged only for authorized callers, so arbitrary outlet ids cannot mint Redis keys.
  await jobCardBudget(actor, outletId);
  return card;
}
