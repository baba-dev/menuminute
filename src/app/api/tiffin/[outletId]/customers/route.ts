import { observedRoute } from "@/lib/observed-route";
import { NextResponse } from "next/server";
import { z } from "zod";
import { boundedJson } from "@/lib/bounded-input";
import { errorResponse, requestActor } from "@/lib/request-context";
import {
  addLedgerEntry,
  archiveCustomer,
  eraseCustomer,
  issueCustomerLink,
  listCustomers,
  readDues,
  readLedger,
  revokeCustomerLink,
  saveCustomer,
} from "@/modules/tiffin/customers";
import { tiffinRoutesEnabled } from "@/modules/tiffin/rate-limit";

interface RouteParams {
  params: Promise<{ outletId: string }>;
}
// Customer phones/addresses and one-time link tokens: never cacheable.
const noStore = { "cache-control": "private, no-store" };
const notFound = () =>
  NextResponse.json({ message: "Not found" }, { status: 404, headers: noStore });
// The service re-validates each payload with its own strict schema.
const putSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("save"), customer: z.unknown() }).strict(),
  z.object({ kind: z.literal("archive"), customer: z.unknown() }).strict(),
  z.object({ kind: z.literal("erase"), customer: z.unknown() }).strict(),
  z.object({ kind: z.literal("linkIssue"), customer: z.unknown() }).strict(),
  z.object({ kind: z.literal("linkRevoke"), customer: z.unknown() }).strict(),
  z.object({ kind: z.literal("ledgerAdd"), entry: z.unknown() }).strict(),
]);

async function observed_GET(req: Request, { params }: RouteParams) {
  try {
    if (!tiffinRoutesEnabled()) return notFound();
    const actor = await requestActor(req);
    const { outletId } = await params;
    const url = new URL(req.url);
    const customerId = url.searchParams.get("ledgerFor");
    const body =
      url.searchParams.get("dues") !== null
        ? await readDues(actor, outletId)
        : customerId
          ? await readLedger(actor, outletId, { customerId })
          : await listCustomers(actor, outletId);
    return NextResponse.json(body, { headers: noStore });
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
          return saveCustomer(actor, outletId, body.customer);
        case "archive":
          return archiveCustomer(actor, outletId, body.customer);
        case "erase":
          return eraseCustomer(actor, outletId, body.customer);
        case "linkIssue":
          return issueCustomerLink(actor, outletId, body.customer);
        case "linkRevoke":
          return revokeCustomerLink(actor, outletId, body.customer);
        case "ledgerAdd":
          return addLedgerEntry(actor, outletId, body.entry);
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
