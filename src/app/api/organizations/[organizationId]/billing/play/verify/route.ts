import { boundedJson } from "@/lib/bounded-input";
import { observedRoute } from "@/lib/observed-route";
import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import crypto from "node:crypto";
import { requestActor, errorResponse } from "@/lib/request-context";
import { withActor } from "@/modules/tenancy/service";
import { env } from "@/lib/config/env";
import { ForbiddenError, ValidationError } from "@/lib/errors";
import { isPlayClient } from "@/lib/app-distribution";
import {
  isPlausiblePurchaseToken,
  fetchPlaySubscription,
  lookupPlayPurchase,
  playOrganizationBinding,
  playProductForSku,
  reconcilePlayPurchase,
  recoverVerifiedPlayPurchase,
} from "@/modules/billing/play";
import { reservePlayPurchaseCall } from "@/modules/billing/play-rate-limit";

const noStore = { "cache-control": "private, no-store" };

/**
 * Called by the Play app after a purchase (and on every launch for restore). The client supplies only a
 * purchase token. We bind it to this owner's organization, re-query Google Play, and only then does the
 * restricted billing identity create the entitlement. The response never contains the token or grant ids.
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
    const { organizationId } = await context.params;
    await reservePlayPurchaseCall("verify", actor.userId, organizationId);
    const body: unknown = await boundedJson(req);
    const { purchaseToken, sku } =
      body !== null && typeof body === "object"
        ? (body as { purchaseToken?: unknown; sku?: unknown })
        : { purchaseToken: undefined, sku: undefined };
    if (!isPlausiblePurchaseToken(purchaseToken) || typeof sku !== "string")
      throw new ValidationError("Invalid purchase");
    const product = playProductForSku(sku);
    if (!product) throw new ValidationError("Unknown product");

    // Authorization before any privileged lookup or Google request.
    await withActor(actor, async (tx) => {
      const owner = await tx.execute<{ allowed: boolean }>(
        sql`SELECT app_private.org_admin(${organizationId},true,false) AS allowed`
      );
      if (!owner.rows[0]?.allowed)
        throw new ForbiddenError("Only organization owners can manage subscriptions");
    });

    // Restore enumerates purchases for the device's Play account, not the active
    // restaurant. Never claim an unbound token merely because a user presents it.
    const existing = await lookupPlayPurchase(purchaseToken);
    if (existing) {
      if (existing.organizationId !== organizationId || existing.product !== product)
        throw new ForbiddenError("Purchase does not belong to this organization.");
    } else {
      const verified = await fetchPlaySubscription(purchaseToken);
      if (verified.product !== product)
        throw new ForbiddenError("Purchase could not be associated with this organization.");
      const recovered = await recoverVerifiedPlayPurchase(purchaseToken, verified, organizationId);
      // PR A purchases opened before the durable mapping shipped can still be
      // explicitly restored by the owner when the original binding matches.
      if (
        !recovered &&
        (verified.obfuscatedProfileId ||
          verified.obfuscatedAccountId !== playOrganizationBinding(organizationId))
      )
        throw new ForbiddenError("Purchase could not be associated with this organization.");
    }

    // Owner-only binding of the verified token (database-enforced, never re-bindable).
    await withActor(actor, async (tx) => {
      await tx.execute(
        sql`SELECT app_private.register_play_purchase(${purchaseToken},${organizationId},${product})`
      );
    });
    const result = await reconcilePlayPurchase({
      eventId: `verify:${crypto.randomUUID()}`,
      token: purchaseToken,
    });
    return NextResponse.json(
      { state: result.state, entitled: result.entitled },
      { headers: noStore }
    );
  } catch (error) {
    return errorResponse(error, req);
  }
}

export const POST = observedRoute(observed_POST);
