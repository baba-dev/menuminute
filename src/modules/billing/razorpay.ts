import crypto from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { AsyncLocalStorage } from "node:async_hooks";
import { env } from "@/lib/config/env";
import { ValidationError } from "@/lib/errors";
import { PAID_PLAN_CATALOG } from "@/modules/billing/catalog";

export interface RazorpaySubscriptionOptions {
  planId: string;
  organizationId: string;
  customerEmail?: string;
  customerName?: string;
  totalCount?: number;
}
export interface RazorpaySubscriptionResponse {
  id: string;
  plan_id: string;
  status: string;
  current_start?: number;
  current_end?: number;
  short_url?: string;
  notes?: Record<string, string>;
}

export function verifyRazorpayWebhookSignature(
  rawBody: string,
  signature: string,
  webhookSecret: string
): boolean {
  if (!signature || !webhookSecret || !rawBody) return false;
  const expected = crypto.createHmac("sha256", webhookSecret).update(rawBody).digest("hex");
  if (signature.length !== expected.length || !/^[0-9a-f]{64}$/i.test(signature)) return false;
  return crypto.timingSafeEqual(Buffer.from(signature, "utf8"), Buffer.from(expected, "utf8"));
}

export function providerEventId(rawBody: string): string {
  return crypto.createHash("sha256").update(rawBody).digest("hex");
}

export function razorpayPlanForProduct(product: "ordering" | "kitchen_pro") {
  const planId =
    product === "ordering" ? env.RAZORPAY_PLAN_ORDERING_ID : env.RAZORPAY_PLAN_KITCHEN_ID;
  if (!planId) throw new ValidationError("Billing provider plan is unavailable");
  if (product === "kitchen_pro" && !env.RAZORPAY_KITCHEN_ENABLED)
    throw new ValidationError("Kitchen Pro is not approved for commercial activation");
  return { planId, amountPaise: PAID_PLAN_CATALOG[product].monthlyPricePaise };
}

export async function createRazorpaySubscription(
  options: RazorpaySubscriptionOptions
): Promise<RazorpaySubscriptionResponse> {
  if (!env.RAZORPAY_ENABLED || !env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET)
    throw new ValidationError("Subscriptions are not enabled");
  const authorization = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString(
    "base64"
  );
  const response = await fetch("https://api.razorpay.com/v1/subscriptions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Basic ${authorization}` },
    body: JSON.stringify({
      plan_id: options.planId,
      total_count: options.totalCount ?? 60,
      quantity: 1,
      customer_notify: 1,
      notes: { organizationId: options.organizationId },
    }),
    signal: AbortSignal.timeout(12000),
    cache: "no-store",
  });
  if (!response.ok) {
    // Do not leak provider payloads, customer data, or credentials into the UI/logs.
    throw new ValidationError("The payment provider could not create this subscription");
  }
  const result: unknown = await response.json();
  if (
    !result ||
    typeof result !== "object" ||
    !("id" in result) ||
    typeof result.id !== "string" ||
    !result.id.startsWith("sub_") ||
    !("plan_id" in result) ||
    result.plan_id !== options.planId
  )
    throw new ValidationError("Unexpected provider subscription response");
  return result as RazorpaySubscriptionResponse;
}

let paymentPool: Pool | undefined;
function isolatedPool(): Pool {
  if ((!env.RAZORPAY_ENABLED && !env.PLAY_BILLING_ENABLED) || !env.BILLING_DATABASE_URL)
    throw new ValidationError("The billing writer is not configured");
  if (!paymentPool) {
    paymentPool = new Pool({
      connectionString: env.BILLING_DATABASE_URL,
      max: 2,
      connectionTimeoutMillis: 3000,
      statement_timeout: 5000,
      query_timeout: 6000,
      application_name: "menuminute-billing-webhook",
    });
    paymentPool.on("error", () => console.error("[billing] Database connection error"));
  }
  return paymentPool;
}
const billingContext = new AsyncLocalStorage<PoolClient>();

async function assertBillingIdentity(client: PoolClient) {
  const identity = await client.query<{ current_user: string }>("SELECT current_user");
  if (identity.rows[0]?.current_user !== "menuminute_billing")
    throw new Error("Billing connection is not the restricted payment identity");
}

/** Serialize the provider read and ledger write across web processes and sweeps.
 * Nonblocking lock acquisition avoids starving the small billing pool.
 * The same connection executes nested billingQuery calls.
 */
export async function withPlayReconciliationLock<T>(token: string, work: () => Promise<T>) {
  const client = await isolatedPool().connect();
  const key = crypto
    .createHash("sha256")
    .update("play-reconcile:" + token)
    .digest("hex");
  let acquired = false;
  let destroy = false;
  try {
    await assertBillingIdentity(client);
    const result = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked",
      [key]
    );
    acquired = result.rows[0]?.locked === true;
    if (!acquired) throw new Error("Purchase reconciliation already in progress");
    return await billingContext.run(client, work);
  } finally {
    if (acquired) {
      try {
        const result = await client.query<{ unlocked: boolean }>(
          "SELECT pg_advisory_unlock(hashtextextended($1,0)) AS unlocked",
          [key]
        );
        destroy = result.rows[0]?.unlocked !== true;
      } catch {
        destroy = true;
      }
    } else {
      // A failed query may have reached the database without a response.
      destroy = true;
    }
    client.release(destroy);
  }
}

export async function billingQuery<T extends Record<string, unknown>>(
  sql: string,
  params: readonly unknown[]
): Promise<T> {
  const scoped = billingContext.getStore();
  const client = scoped ?? (await isolatedPool().connect());
  try {
    if (!scoped) await assertBillingIdentity(client);
    const response = await client.query<T>(sql, [...params]);
    if (!response.rows[0]) throw new Error("Missing database billing acknowledgement");
    return response.rows[0];
  } finally {
    if (!scoped) client.release();
  }
}

/** Fail checkout BEFORE a customer authorizes payment when the billing writer is unavailable. */
export async function verifyBillingWriterReady(): Promise<void> {
  const client = await isolatedPool().connect();
  try {
    const check = await client.query<{ role: string; permitted: boolean }>(
      `SELECT current_user AS role,
        has_function_privilege(current_user,
          'app_private.record_razorpay_charge(text,text,text,text,timestamptz,timestamptz,timestamptz)',
          'EXECUTE') AS permitted`
    );
    if (check.rows[0]?.role !== "menuminute_billing" || !check.rows[0]?.permitted)
      throw new Error("Isolated webhook database role has not been provisioned");
  } finally {
    client.release();
  }
}

/** Caller MUST have verified the Razorpay signature, payment status, amount and plan. */
export async function recordRazorpaySubscriptionGrant(params: {
  eventId: string;
  subscriptionId: string;
  planId: string;
  paymentId: string;
  currentStart: number;
  currentEnd: number;
  providerCreated: number;
}): Promise<string> {
  const { eventId, subscriptionId, planId, paymentId, currentStart, currentEnd, providerCreated } =
    params;
  if (
    !Number.isSafeInteger(currentStart) ||
    !Number.isSafeInteger(currentEnd) ||
    !Number.isSafeInteger(providerCreated) ||
    currentEnd <= currentStart ||
    currentEnd <= Date.now() / 1000 ||
    currentEnd - currentStart > 40 * 86400
  )
    throw new ValidationError("Invalid subscription billing period");
  const result = await billingQuery<{ grant_id: string }>(
    `SELECT app_private.record_razorpay_charge($1,$2,$3,$4,$5::timestamptz,$6::timestamptz,$7::timestamptz) AS grant_id`,
    [
      eventId,
      subscriptionId,
      planId,
      paymentId,
      new Date(currentStart * 1000).toISOString(),
      new Date(currentEnd * 1000).toISOString(),
      new Date(providerCreated * 1000).toISOString(),
    ]
  );
  return result.grant_id;
}

export async function recordRazorpaySubscriptionStatus(params: {
  eventId: string;
  subscriptionId: string;
  status: "pending" | "active" | "paused" | "halted" | "cancelled" | "completed" | "expired";
  providerCreated: number;
}): Promise<void> {
  if (!Number.isSafeInteger(params.providerCreated))
    throw new ValidationError("Invalid provider event timestamp");
  await billingQuery<{ recorded: string }>(
    "SELECT app_private.record_razorpay_status($1,$2,$3,$4::timestamptz)::text AS recorded",
    [
      params.eventId,
      params.subscriptionId,
      params.status,
      new Date(params.providerCreated * 1000).toISOString(),
    ]
  );
}

/**
 * Owner-initiated cancellation: retain already-paid access until the provider's cycle end. Razorpay documents
 * `cancel_at_cycle_end` as 0 (now) or 1 (at the end of the cycle), so the integer is sent, never a boolean.
 */
export async function requestRazorpayCancellation(subscriptionId: string): Promise<void> {
  if (!env.RAZORPAY_ENABLED || !env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET)
    throw new ValidationError("Subscriptions are not enabled");
  if (!/^sub_[a-zA-Z0-9]{6,100}$/.test(subscriptionId))
    throw new ValidationError("Invalid subscription ID");
  const authorization = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString(
    "base64"
  );
  const response = await fetch(
    `https://api.razorpay.com/v1/subscriptions/${subscriptionId}/cancel`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Basic ${authorization}` },
      body: JSON.stringify({ cancel_at_cycle_end: 1 }),
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    }
  );
  if (!response.ok) throw new ValidationError("Unable to schedule cancellation with provider");
  const body: unknown = await response.json();
  if (!body || typeof body !== "object" || !("id" in body) || body.id !== subscriptionId)
    throw new ValidationError("Unexpected provider cancellation response");
}

/**
 * Kitchen Pro includes ordering, so once a Kitchen Pro payment is verified the organization's Ordering
 * subscription must stop renewing. Each is cancelled at the provider at the end of its paid cycle (the
 * days already paid for stay active) and only then marked locally. Safe to repeat: a subscription the
 * provider has already ended, or already scheduled to end, counts as done. Any other provider failure
 * throws so the webhook is retried.
 */
export async function supersedeOrderingSubscriptions(
  kitchenSubscriptionId: string
): Promise<string[]> {
  if (!/^sub_[a-zA-Z0-9]{6,100}$/.test(kitchenSubscriptionId))
    throw new ValidationError("Invalid subscription ID");
  const found = await billingQuery<{ ids: string[] }>(
    "SELECT app_private.subscriptions_superseded_by($1) AS ids",
    [kitchenSubscriptionId]
  );
  for (const id of found.ids) {
    if (!/^sub_[a-zA-Z0-9]{6,100}$/.test(id)) continue;
    await cancelSupersededAtProvider(id);
    await billingQuery<{ marked: boolean }>(
      "SELECT app_private.mark_subscription_superseded($1,$2) AS marked",
      [kitchenSubscriptionId, id]
    );
  }
  return found.ids;
}

async function cancelSupersededAtProvider(subscriptionId: string): Promise<void> {
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET)
    throw new ValidationError("Subscriptions are not enabled");
  const authorization = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString(
    "base64"
  );
  const headers = { "Content-Type": "application/json", Authorization: `Basic ${authorization}` };
  const base = `https://api.razorpay.com/v1/subscriptions/${subscriptionId}`;
  const cancel = await fetch(`${base}/cancel`, {
    method: "POST",
    headers,
    body: JSON.stringify({ cancel_at_cycle_end: 1 }),
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  if (cancel.ok) return;
  // Not cancellable: fine if it has already ended or is already scheduled to end.
  const state = await fetch(base, {
    headers,
    cache: "no-store",
    signal: AbortSignal.timeout(12000),
  });
  if (state.ok) {
    const body: unknown = await state.json();
    if (body && typeof body === "object") {
      const status = (body as { status?: unknown }).status;
      const scheduled = (body as { has_scheduled_changes?: unknown }).has_scheduled_changes;
      if (status === "cancelled" || status === "completed" || status === "expired") return;
      if (scheduled === true) return;
    }
  }
  throw new ValidationError("Unable to stop the superseded subscription with the provider");
}

/** Refunds cannot mutate an entitlement without a verified original subscription charge. */
export async function recordRazorpaySubscriptionRefund(params: {
  eventId: string;
  paymentId: string;
}): Promise<boolean> {
  const result = await billingQuery<{ recorded: boolean }>(
    "SELECT app_private.record_razorpay_refund($1,$2) AS recorded",
    [params.eventId, params.paymentId]
  );
  return result.recorded;
}
