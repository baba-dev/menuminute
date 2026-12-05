import { observedRoute } from "@/lib/observed-route";
import { NextResponse } from "next/server";
import { errorResponse, requestActor } from "@/lib/request-context";
import { readJobCard } from "@/modules/tiffin/job-cards";
import { tiffinRoutesEnabled } from "@/modules/tiffin/rate-limit";

interface RouteParams {
  params: Promise<{ outletId: string }>;
}
// The body carries customer phone numbers and addresses: never cacheable.
const noStore = { "cache-control": "private, no-store" };
const notFound = () =>
  NextResponse.json({ message: "Not found" }, { status: 404, headers: noStore });

async function observed_GET(req: Request, { params }: RouteParams) {
  try {
    if (!tiffinRoutesEnabled()) return notFound();
    const actor = await requestActor(req);
    const { outletId } = await params;
    const url = new URL(req.url);
    const card = await readJobCard(actor, outletId, {
      date: url.searchParams.get("date") ?? undefined,
      slot: url.searchParams.get("slot") ?? undefined,
    });
    return NextResponse.json(card, { headers: noStore });
  } catch (err) {
    const res = errorResponse(err, req);
    res.headers.set("cache-control", "private, no-store");
    return res;
  }
}

export const GET = observedRoute(observed_GET);
