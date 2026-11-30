import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { boundedJson } from "@/lib/bounded-input";
import { isPlayClient } from "@/lib/app-distribution";
import { ForbiddenError } from "@/lib/errors";
import { observedRoute } from "@/lib/observed-route";
import { errorResponse, requestActor } from "@/lib/request-context";
import { reservePlayPurchaseCall } from "@/modules/billing/play-rate-limit";
import { withActor } from "@/modules/tenancy/service";

async function observed_POST(
  req: Request,
  context: { params: Promise<{ organizationId: string }> }
) {
  try {
    const actor = await requestActor(req, true, { verified: true });
    if (!(await isPlayClient())) throw new ForbiddenError("Android checkout only");
    const { organizationId } = await context.params;
    await reservePlayPurchaseCall("intent", actor.userId, organizationId);
    const { attemptId } = z
      .object({ attemptId: z.uuid() })
      .strict()
      .parse(await boundedJson(req));
    await withActor(actor, (tx) =>
      tx.execute(sql`SELECT app_private.cancel_play_checkout(${organizationId},${attemptId})`)
    );
    return NextResponse.json({ ok: true }, { headers: { "cache-control": "private, no-store" } });
  } catch (error) {
    return errorResponse(error, req);
  }
}

export const POST = observedRoute(observed_POST);
