import { observedRoute } from "@/lib/observed-route";
import { NextResponse } from "next/server";
import { z } from "zod";
import { boundedBytes } from "@/lib/bounded-input";
import { env } from "@/lib/config/env";
import { errorResponse } from "@/lib/request-context";
import { verifiedOrderSource } from "@/modules/orders/rate-limit";
import {
  reserveTiffinPublicSource,
  reserveTiffinPublicToken,
  tiffinRoutesEnabled,
} from "@/modules/tiffin/rate-limit";
import { readSubscriber, subscriberPause, subscriberSkip } from "@/modules/tiffin/subscriptions";

const BODY_LIMIT = 2048;
const tokenSchema = z.string().regex(/^[0-9a-f]{64}$/);
const noStore = { "cache-control": "private, no-store" };
// Identical for flag off, malformed, unknown, revoked, archived and unentitled links.
const notFound = () =>
  NextResponse.json({ message: "Not found" }, { status: 404, headers: noStore });
const tooMany = () =>
  NextResponse.json(
    { message: "Too many requests. Please try again shortly." },
    { status: 429, headers: noStore }
  );
const unavailable = () =>
  NextResponse.json({ message: "Temporarily unavailable" }, { status: 503, headers: noStore });
const actionSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("skip"), id: z.string(), date: z.string(), skip: z.boolean() })
    .strict(),
  z.object({ kind: z.literal("pause"), id: z.string(), paused: z.boolean() }).strict(),
]);

/** Shared gate: flag, (POST) origin and content type, verified source, then token syntax and limits. */
async function gate(req: Request, rawToken: string, mutate: boolean) {
  if (!tiffinRoutesEnabled()) return { response: notFound() };
  if (mutate) {
    if (req.headers.get("origin") !== new URL(env.APP_URL).origin)
      return {
        response: NextResponse.json(
          { message: "Invalid request origin" },
          { status: 403, headers: noStore }
        ),
      };
    if (!req.headers.get("content-type")?.startsWith("application/json"))
      return {
        response: NextResponse.json(
          { message: "JSON required" },
          { status: 415, headers: noStore }
        ),
      };
  }
  let source: string;
  try {
    source = verifiedOrderSource(req);
    if (!(await reserveTiffinPublicSource("sub", source))) return { response: tooMany() };
  } catch {
    return { response: unavailable() };
  }
  const token = tokenSchema.safeParse(rawToken);
  if (!token.success) return { response: notFound() };
  try {
    if (!(await reserveTiffinPublicToken("sub", source, token.data)))
      return { response: tooMany() };
  } catch {
    return { response: unavailable() };
  }
  return { token: token.data };
}

async function observed_GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const g = await gate(req, (await params).token, false);
    if (!g.token) return g.response!;
    const view = await readSubscriber(g.token);
    return view ? NextResponse.json(view, { headers: noStore }) : notFound();
  } catch (err) {
    const res = errorResponse(err, req);
    res.headers.set("cache-control", "private, no-store");
    return res;
  }
}

async function observed_POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  try {
    const g = await gate(req, (await params).token, true);
    if (!g.token) return g.response!;
    const declared = req.headers.get("content-length");
    if (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > BODY_LIMIT))
      return NextResponse.json({ message: "Request too large" }, { status: 413, headers: noStore });
    const body = actionSchema.parse(
      JSON.parse((await boundedBytes(req, BODY_LIMIT)).toString("utf8"))
    );
    const result =
      body.kind === "skip"
        ? await subscriberSkip(g.token, { id: body.id, date: body.date, skip: body.skip })
        : await subscriberPause(g.token, { id: body.id, paused: body.paused });
    return result ? NextResponse.json(result, { headers: noStore }) : notFound();
  } catch (err) {
    const res = errorResponse(err, req);
    res.headers.set("cache-control", "private, no-store");
    return res;
  }
}

export const GET = observedRoute(observed_GET);
export const POST = observedRoute(observed_POST);
