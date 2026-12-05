import { sql } from "drizzle-orm";
import { z } from "zod";
import { getPool } from "@/db";
import { ValidationError } from "@/lib/errors";
import type { Actor } from "@/modules/tenancy/service";
import { SLOT_KINDS, tiffinFlagEnabled, tiffinQuoteInputSchema, type SlotKind } from "./contracts";
import { ownerRun } from "./owner-run";

/**
 * Standing subscriptions (weekday pattern per slot), skips and pauses, plus the subscriber private-link
 * reader. Meals are booked by the worker (app_private.tiffin_materialize); nothing here prices a meal.
 */
export type Subscription = {
  id: string;
  customerId: string;
  customerName?: string;
  slotKind: SlotKind;
  /** 0 = Sunday .. 6 = Saturday. */
  weekdays: number[];
  comboId: string;
  comboName?: string;
  addonIds: string[];
  quantity: number;
  fulfillmentMode: "pickup" | "delivery";
  startDate: string;
  endDate: string | null;
  paused: boolean;
  status: "active" | "ended";
  skippedDates?: string[];
};

export type SubscriberView = {
  outletName: string;
  currency: string;
  firstName: string;
  /** Decimal string of minor units as recorded by the outlet; negative means owed. */
  balanceMinor: string;
  owed: boolean;
  subscriptions: {
    id: string;
    slotKind: SlotKind;
    weekdays: number[];
    comboName: string;
    quantity: number;
    paused: boolean;
    startDate: string;
    endDate: string | null;
  }[];
  upcoming: {
    subscriptionId: string;
    date: string;
    slotKind: SlotKind;
    comboName: string;
    quantity: number;
    state: "booked" | "skipped" | "paused" | "planned";
    canChange: boolean;
  }[];
};

const id = z.string().min(1).max(64);
const date = tiffinQuoteInputSchema.shape.localDate;
export const subscriptionSaveSchema = z
  .object({
    id: id.optional(),
    customerId: id,
    slotKind: z.enum(SLOT_KINDS),
    weekdays: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .max(7)
      .refine((d) => new Set(d).size === d.length, "Choose each weekday once"),
    comboId: id,
    addonIds: z.array(id).max(20).optional(),
    quantity: z.number().int().min(1).max(2147483647),
    fulfillmentMode: z.enum(["pickup", "delivery"]),
    startDate: date,
    endDate: date.nullable().optional(),
  })
  .strict();
const setSchema = z.object({ id, action: z.enum(["pause", "resume", "end"]) }).strict();
const skipSchema = z.object({ id, date, skip: z.boolean() }).strict();
// 64 lowercase hex characters (two version-4 UUIDs without dashes).
const TOKEN_RE = /^[0-9a-f]{64}$/;

function parse<S extends z.ZodType>(schema: S, raw: unknown, message: string): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string[]> = {};
  for (const issue of parsed.error.issues)
    (fields[issue.path.join(".") || "_"] ??= []).push(issue.message);
  throw new ValidationError(message, fields);
}
function requireFlag() {
  if (!tiffinFlagEnabled()) throw new ValidationError("Subscriptions are unavailable");
}

export async function listSubscriptions(actor: Actor, outletId: string): Promise<Subscription[]> {
  requireFlag();
  return ownerRun(
    actor,
    outletId,
    sql`select app_private.tiffin_subscription_list(${outletId}) as r`
  );
}
export async function saveSubscription(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const body = JSON.stringify(parse(subscriptionSaveSchema, raw, "Check the subscription details"));
  return ownerRun<Subscription>(
    actor,
    outletId,
    sql`select app_private.tiffin_subscription_save(${outletId},${body}::jsonb) as r`
  );
}
export async function setSubscription(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const body = JSON.stringify(parse(setSchema, raw, "Invalid request"));
  return ownerRun<Record<string, unknown>>(
    actor,
    outletId,
    sql`select app_private.tiffin_subscription_set(${outletId},${body}::jsonb) as r`
  );
}
export async function skipSubscriptionDate(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const body = JSON.stringify(parse(skipSchema, raw, "Invalid request"));
  return ownerRun<Record<string, unknown>>(
    actor,
    outletId,
    sql`select app_private.tiffin_subscription_skip(${outletId},${body}::jsonb) as r`
  );
}

// ── Subscriber private link (anonymous). Null for every non-match; never throws on a bad token. ──

async function publicCall<T>(text: string, values: unknown[]): Promise<T | null> {
  try {
    const result = await getPool().query<{ r: T | null }>(text, values);
    return result.rows[0]?.r ?? null;
  } catch (error) {
    const inner = error instanceof Error && error.cause ? error.cause : error;
    const code =
      typeof inner === "object" && inner !== null && "code" in inner
        ? String((inner as { code: unknown }).code)
        : "";
    // Domain refusals (closed meal, invalid date) are surfaced to the subscriber; everything else is a miss.
    if (code === "22023") {
      const message = inner instanceof Error ? inner.message : "";
      if (message === "This meal has closed") throw new ValidationError(message);
    }
    return null;
  }
}

export async function readSubscriber(token: string): Promise<SubscriberView | null> {
  if (!tiffinFlagEnabled() || !TOKEN_RE.test(token)) return null;
  return publicCall<SubscriberView>("select app_private.tiffin_subscriber_read($1) as r", [token]);
}
export async function subscriberSkip(token: string, raw: unknown) {
  if (!tiffinFlagEnabled() || !TOKEN_RE.test(token)) return null;
  const body = parse(skipSchema, raw, "Invalid request");
  return publicCall<Record<string, unknown>>(
    "select app_private.tiffin_subscriber_skip($1,$2,$3::date,$4) as r",
    [token, body.id, body.date, body.skip]
  );
}
export async function subscriberPause(token: string, raw: unknown) {
  if (!tiffinFlagEnabled() || !TOKEN_RE.test(token)) return null;
  const body = parse(z.object({ id, paused: z.boolean() }).strict(), raw, "Invalid request");
  return publicCall<Record<string, unknown>>(
    "select app_private.tiffin_subscriber_pause($1,$2,$3) as r",
    [token, body.id, body.paused]
  );
}
