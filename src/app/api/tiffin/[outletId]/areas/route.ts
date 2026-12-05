import { observedRoute } from "@/lib/observed-route";
import { NextResponse } from "next/server";
import { boundedJson } from "@/lib/bounded-input";
import { errorResponse, requestActor } from "@/lib/request-context";
import { tiffinRoutesEnabled } from "@/modules/tiffin/rate-limit";
import { deleteArea, listAreas, saveArea } from "@/modules/tiffin/service";

interface RouteParams {
  params: Promise<{ outletId: string }>;
}

const notFound = () => NextResponse.json({ message: "Not found" }, { status: 404 });

async function observed_GET(req: Request, { params }: RouteParams) {
  try {
    if (!tiffinRoutesEnabled()) return notFound();
    const actor = await requestActor(req);
    return NextResponse.json(await listAreas(actor, (await params).outletId));
  } catch (err) {
    return errorResponse(err, req);
  }
}

// PUT adds ({name}) or renames ({id,name}); the service validates the body strictly.
async function observed_PUT(req: Request, { params }: RouteParams) {
  try {
    if (!tiffinRoutesEnabled()) return notFound();
    const actor = await requestActor(req, true);
    const { outletId } = await params;
    return NextResponse.json(await saveArea(actor, outletId, await boundedJson(req)));
  } catch (err) {
    return errorResponse(err, req);
  }
}

async function observed_DELETE(req: Request, { params }: RouteParams) {
  try {
    if (!tiffinRoutesEnabled()) return notFound();
    const actor = await requestActor(req, true);
    const { outletId } = await params;
    return NextResponse.json(await deleteArea(actor, outletId, await boundedJson(req)));
  } catch (err) {
    return errorResponse(err, req);
  }
}

export const GET = observedRoute(observed_GET);
export const PUT = observedRoute(observed_PUT);
export const DELETE = observedRoute(observed_DELETE);
