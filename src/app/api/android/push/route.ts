import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { boundedBytes } from "@/lib/bounded-input";
import { env } from "@/lib/config/env";
import { observedRoute } from "@/lib/observed-route";
import { requestActor, requestContext, errorResponse } from "@/lib/request-context";
import { withActor, withOutlet, withOutletRead } from "@/modules/tenancy/service";
import { reservePushMutation } from "@/modules/pwa/push-rate-limit";

const noStore = { "cache-control": "private, no-store", vary: "Cookie" };
const installation = z.string().regex(/^[a-f0-9]{32}$/);
const input = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("subscribe"),
      installationId: installation,
      registrationToken: z
        .string()
        .min(32)
        .max(4096)
        .regex(/^[A-Za-z0-9_:.~-]+$/),
      newOrders: z.boolean(),
      kitchenUpdates: z.boolean(),
    })
    .strict(),
  z.object({ action: z.literal("unsubscribe"), installationId: installation }).strict(),
  z
    .object({
      action: z.literal("rotate"),
      installationId: installation,
      registrationToken: z
        .string()
        .min(32)
        .max(4096)
        .regex(/^[A-Za-z0-9_:.~-]+$/),
    })
    .strict(),
]);
const enabled = (outlet: string) =>
  env.ANDROID_PUSH_ENABLED &&
  (env.ANDROID_PUSH_ALL_OUTLETS || env.ANDROID_PUSH_OUTLET_IDS.includes(outlet));

async function get(req: Request) {
  try {
    const { actor, restaurant } = await requestContext(req);
    const id = installation.parse(new URL(req.url).searchParams.get("installationId"));
    const result = await withOutletRead(actor, restaurant.id, "orders.read", (tx) =>
      tx.execute<{ subscription: unknown; canKitchen: boolean }>(
        sql`select app_private.android_push_status(${restaurant.id},${id}) as subscription,
          app_private.kitchen_access(${restaurant.id}) as "canKitchen"`
      )
    );
    return NextResponse.json(
      {
        enabled: enabled(restaurant.id),
        outletId: restaurant.id,
        subscription: result.rows[0]?.subscription ?? null,
        canKitchen: result.rows[0]?.canKitchen === true,
      },
      { headers: noStore }
    );
  } catch (error) {
    const response = errorResponse(error, req);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}

async function post(req: Request) {
  try {
    const body = input.parse(JSON.parse((await boundedBytes(req, 5000)).toString("utf8")));
    if (body.action === "rotate") {
      // Rotation is scoped by session and installation only; no outlet context is needed.
      const actor = await requestActor(req, true);
      await reservePushMutation(actor, body.installationId);
      if (!env.ANDROID_PUSH_ENABLED)
        return NextResponse.json({ active: false }, { headers: noStore });
      const row = await withActor(actor, (tx) =>
        tx.execute<{ active: boolean }>(
          sql`select app_private.android_push_rotate(${body.installationId},${body.registrationToken}) as active`
        )
      );
      return NextResponse.json({ active: row.rows[0]?.active === true }, { headers: noStore });
    }
    const { actor, restaurant } = await requestContext(req, true);
    await reservePushMutation(actor, restaurant.id);
    if (body.action === "subscribe" && !enabled(restaurant.id))
      return NextResponse.json(
        { message: "Native alerts are not enabled." },
        { status: 403, headers: noStore }
      );
    if (body.action === "unsubscribe") {
      const result = await withOutlet(actor, restaurant.id, "orders.read", (tx) =>
        tx.execute<{ active: boolean }>(
          sql`select app_private.android_push_unsubscribe(${restaurant.id},${body.installationId}) as active`
        )
      );
      return NextResponse.json(
        { ok: true, active: result.rows[0]?.active === true },
        { headers: noStore }
      );
    }
    await withOutlet(actor, restaurant.id, "orders.read", (tx) =>
      tx.execute(
        sql`select app_private.android_push_subscribe(${restaurant.id},${body.installationId},${body.registrationToken},${body.newOrders},${body.kitchenUpdates})`
      )
    );
    return NextResponse.json({ ok: true }, { headers: noStore });
  } catch (error) {
    const response = errorResponse(error, req);
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
}

export const GET = observedRoute(get);
export const POST = observedRoute(post);
