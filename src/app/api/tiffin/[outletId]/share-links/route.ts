import { observedRoute } from "@/lib/observed-route";
import { NextResponse } from "next/server";
import { boundedJson } from "@/lib/bounded-input";
import { errorResponse, requestActor } from "@/lib/request-context";
import { tiffinRoutesEnabled } from "@/modules/tiffin/rate-limit";
import { createShareLink, listShareLinks, revokeShareLink } from "@/modules/tiffin/share-links";

interface RouteParams {
  params: Promise<{ outletId: string }>;
}
// POST returns a one-time bearer token: never cacheable.
const noStore = { "cache-control": "private, no-store" };
const notFound = () =>
  NextResponse.json({ message: "Not found" }, { status: 404, headers: noStore });

async function handle(
  req: Request,
  { params }: RouteParams,
  mutate: boolean,
  run: (actor: Awaited<ReturnType<typeof requestActor>>, outletId: string) => Promise<unknown>,
  status = 200
) {
  try {
    if (!tiffinRoutesEnabled()) return notFound();
    const actor = await requestActor(req, mutate);
    return NextResponse.json(await run(actor, (await params).outletId), {
      status,
      headers: noStore,
    });
  } catch (err) {
    const res = errorResponse(err, req);
    res.headers.set("cache-control", "private, no-store");
    return res;
  }
}

async function observed_GET(req: Request, ctx: RouteParams) {
  return handle(req, ctx, false, (actor, outletId) => listShareLinks(actor, outletId));
}
async function observed_POST(req: Request, ctx: RouteParams) {
  return handle(
    req,
    ctx,
    true,
    async (actor, outletId) => createShareLink(actor, outletId, await boundedJson(req)),
    201
  );
}
async function observed_DELETE(req: Request, ctx: RouteParams) {
  return handle(req, ctx, true, async (actor, outletId) =>
    revokeShareLink(actor, outletId, await boundedJson(req))
  );
}

export const GET = observedRoute(observed_GET);
export const POST = observedRoute(observed_POST);
export const DELETE = observedRoute(observed_DELETE);
