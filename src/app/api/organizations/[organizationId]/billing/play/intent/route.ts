import { boundedJson } from "@/lib/bounded-input";
import { observedRoute } from "@/lib/observed-route";
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { requestActor, errorResponse } from "@/lib/request-context";
import { withActor } from "@/modules/tenancy/service";
import { env } from "@/lib/config/env";
import { ForbiddenError, ValidationError } from "@/lib/errors";
import { isPlayClient } from "@/lib/app-distribution";
import { playCatalog, playOrganizationBinding } from "@/modules/billing/play";
import { ANDROID_WEBVIEW_MARKER } from "@/lib/android-native";
import { reservePlayPurchaseCall } from "@/modules/billing/play-rate-limit";

const noStore = { "cache-control": "private, no-store" };

/**
 * Pre-purchase check, called by the Play app before it opens the Google Play purchase sheet. It only
 * answers "may this owner start a Play subscription now?" and returns the catalog SKU. It grants nothing.
 */
async function observed_POST(
  req: Request,
  context: { params: Promise<{ organizationId: string }> }
) {
  try {
    const actor = await requestActor(req, true, { verified: true });
    if (!(await isPlayClient()))
      throw new ForbiddenError("Google Play purchases are only available in the Android app.");
    if (!env.PLAY_BILLING_ENABLED || env.COMMUNITY_EDITION)
      throw new ValidationError("Subscriptions are not enabled on this deployment.");
    // Older TWA clients can restore already-bound subscriptions, but cannot attach
    // an organization identifier to a new purchase. Ask them to update first.
    if (!req.headers.get("user-agent")?.includes(ANDROID_WEBVIEW_MARKER))
      throw new ValidationError(
        "Update MenuMinute from Google Play before starting a subscription."
      );
    const { organizationId } = await context.params;
    await reservePlayPurchaseCall("intent", actor.userId, organizationId);
    const body: unknown = await boundedJson(req);
    const plan =
      body !== null && typeof body === "object" && "plan" in body ? body.plan : undefined;
    if (plan !== "ordering" && plan !== "kitchen_pro")
      throw new ValidationError("Invalid plan. Choose 'ordering' or 'kitchen_pro'");
    if (plan === "kitchen_pro" && !env.PLAY_KITCHEN_ENABLED)
      throw new ValidationError("Kitchen Pro is not available in the Android app yet.");
    const { sku, basePlanId } = playCatalog()[plan];
    const checkout = await withActor(actor, async (tx) => {
      const owner = await tx.execute<{ allowed: boolean }>(
        sql`SELECT app_private.org_admin(${organizationId},true,false) AS allowed`
      );
      if (!owner.rows[0]?.allowed)
        throw new ForbiddenError("Only organization owners can manage subscriptions");
      const row = await tx.execute<{ blocker: string | null }>(
        sql`SELECT app_private.play_checkout_blocker(${organizationId},${plan}) AS blocker`
      );
      const blocker = row.rows[0]?.blocker ?? null;
      if (blocker) return { blocker, binding: null };
      const attribution = await tx.execute<{ binding: string }>(
        sql`SELECT app_private.prepare_play_checkout(${organizationId},${plan},${playOrganizationBinding(organizationId)},${sku},${basePlanId}) AS binding`
      );
      const binding = attribution.rows[0]?.binding;
      if (!binding) throw new Error("Checkout attribution unavailable");
      return { blocker: null, binding };
    });
    const { blocker, binding } = checkout;
    if (blocker === "razorpay")
      throw new ValidationError(
        "This organization is already subscribed on the web. Manage that subscription from the website."
      );
    if (blocker === "kitchen_unavailable")
      throw new ValidationError("Kitchen Pro is not available yet.");
    if (blocker)
      throw new ValidationError("This organization already has an active plan or purchase.");
    if (!binding) throw new Error("Checkout attribution unavailable");
    return NextResponse.json(
      {
        product: plan,
        sku,
        basePlanId,
        obfuscatedAccountId: binding,
        paymentMethod: "https://play.google.com/billing",
      },
      { headers: noStore }
    );
  } catch (error) {
    return errorResponse(error, req);
  }
}

export const POST = observedRoute(observed_POST);
