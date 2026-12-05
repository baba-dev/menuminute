import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { observedRoute } from "@/lib/observed-route";
import { requestActor, errorResponse } from "@/lib/request-context";
import { withActor } from "@/modules/tenancy/service";

const headers = { "cache-control": "private, no-store", vary: "Cookie" };

async function observed_GET(req: Request) {
  try {
    const actor = await requestActor(req);
    const delivery = z.uuid().parse(new URL(req.url).searchParams.get("delivery"));
    const result = await withActor(actor, (tx) =>
      tx.execute<{ destination: { outletId: string; kind: string } | null }>(
        sql`select app_private.android_push_destination(${delivery}) as destination`
      )
    );
    const destination = result.rows[0]?.destination;
    if (!destination)
      return NextResponse.json({ message: "Alert unavailable" }, { status: 404, headers });
    return NextResponse.json(
      {
        outletId: destination.outletId,
        workspace: destination.kind === "kitchen.changed" ? "kitchen" : "orders",
      },
      { headers }
    );
  } catch (error) {
    const response = errorResponse(error, req);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}

export const GET = observedRoute(observed_GET);
