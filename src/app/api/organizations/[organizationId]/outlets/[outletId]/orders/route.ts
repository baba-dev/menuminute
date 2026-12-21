import { observedRoute } from "@/lib/observed-route";
import { NextResponse } from "next/server";
import { requestActor, errorResponse } from "@/lib/request-context";
import { listOutletOrdersPage } from "@/modules/orders/service";

async function observed_GET(
  req: Request,
  context: { params: Promise<{ organizationId: string; outletId: string }> }
) {
  try {
    const actor = await requestActor(req);
    const { organizationId, outletId } = await context.params;
    const url = new URL(req.url);
    const statusFilter = url.searchParams.get("status") || undefined;

    const { orders, truncated } = await listOutletOrdersPage(
      actor,
      outletId,
      statusFilter,
      organizationId
    );

    return NextResponse.json(orders, {
      status: 200,
      // The body stays a plain array; this header says older matching orders were left out.
      headers: { "cache-control": "no-store", "x-orders-truncated": truncated ? "true" : "false" },
    });
  } catch (err) {
    return errorResponse(err, req);
  }
}

export const GET = observedRoute(observed_GET);
