import { observedRoute } from "@/lib/observed-route";
import { NextResponse } from "next/server";
import { z } from "zod";
import { boundedJson } from "@/lib/bounded-input";
import { errorResponse, requestActor } from "@/lib/request-context";
import { tiffinRoutesEnabled } from "@/modules/tiffin/rate-limit";
import {
  listSubscriptions,
  saveSubscription,
  setSubscription,
  skipSubscriptionDate,
} from "@/modules/tiffin/subscriptions";

interface RouteParams {
  params: Promise<{ outletId: string }>;
}
const noStore = { "cache-control": "private, no-store" };
const notFound = () =>
  NextResponse.json({ message: "Not found" }, { status: 404, headers: noStore });
const putSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("save"), subscription: z.unknown() }).strict(),
  z.object({ kind: z.literal("set"), subscription: z.unknown() }).strict(),
  z.object({ kind: z.literal("skip"), subscription: z.unknown() }).strict(),
]);

async function observed_GET(req: Request, { params }: RouteParams) {
  try {
    if (!tiffinRoutesEnabled()) return notFound();
    const actor = await requestActor(req);
    return NextResponse.json(await listSubscriptions(actor, (await params).outletId), {
      headers: noStore,
    });
  } catch (err) {
    const res = errorResponse(err, req);
    res.headers.set("cache-control", "private, no-store");
    return res;
  }
}

async function observed_PUT(req: Request, { params }: RouteParams) {
  try {
    if (!tiffinRoutesEnabled()) return notFound();
    const actor = await requestActor(req, true);
    const { outletId } = await params;
    const body = putSchema.parse(await boundedJson(req));
    const result = await (async () => {
      switch (body.kind) {
        case "save":
          return saveSubscription(actor, outletId, body.subscription);
        case "set":
          return setSubscription(actor, outletId, body.subscription);
        case "skip":
          return skipSubscriptionDate(actor, outletId, body.subscription);
      }
    })();
    return NextResponse.json(result, { headers: noStore });
  } catch (err) {
    const res = errorResponse(err, req);
    res.headers.set("cache-control", "private, no-store");
    return res;
  }
}

export const GET = observedRoute(observed_GET);
export const PUT = observedRoute(observed_PUT);
