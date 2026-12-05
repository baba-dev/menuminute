import { sql } from "drizzle-orm";
import { z } from "zod";
import { ValidationError } from "@/lib/errors";
import type { Actor } from "@/modules/tenancy/service";
import { tiffinFlagEnabled } from "./contracts";
import { ownerRun } from "./owner-run";

/**
 * Owner-managed customers and the prepaid ledger. The ledger is a record the owner keeps; the app never moves
 * money. All authorization (membership, outlet scope, Ordering entitlement) is enforced in the SQL functions.
 */
export type TiffinCustomer = {
  id: string;
  name: string;
  phone: string | null;
  areaId: string | null;
  address: string | null;
  notes: string | null;
  status: "active" | "archived" | "erased";
  hasLink: boolean;
  /** Decimal string of minor units; negative means the customer owes. */
  balanceMinor: string;
};
export type LedgerEntry = {
  id: string;
  kind: "top_up" | "meal_deduction" | "reversal" | "adjustment";
  amountMinor: string;
  reasonCode: string;
  reversesEntryId: string | null;
  reversed: boolean;
  createdAt: string;
};
export type Ledger = { currency: string; balanceMinor: string; entries: LedgerEntry[] };
export type Due = { customerId: string; name: string; phone: string; balanceMinor: string };

const id = z.string().min(1).max(64);
const E164 = /^\+[1-9][0-9]{7,14}$/;
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

export const customerSaveSchema = z
  .object({
    id: id.optional(),
    name: z.string().trim().min(1).max(80),
    phone: z.string().regex(E164, "Enter the phone number with a country code, like +919876543210"),
    areaId: id.nullable().optional(),
    address: optionalText(300),
    notes: optionalText(300),
  })
  .strict();
export const ledgerAddSchema = z
  .object({
    customerId: id,
    kind: z.enum(["top_up", "adjustment", "reversal"]),
    amountMinor: z
      .string()
      .regex(/^-?[1-9][0-9]{0,10}$/)
      .optional(),
    reasonCode: z.enum([
      "cash",
      "upi",
      "bank",
      "other_payment",
      "correction",
      "refund",
      "goodwill",
      "other",
    ]),
    reversesEntryId: id.optional(),
    idempotencyKey: z.string().trim().min(1).max(128),
  })
  .strict();
const idOnly = z.object({ id }).strict();
const archiveSchema = z.object({ id, archived: z.boolean() }).strict();
const customerOnly = z.object({ customerId: id }).strict();

function parse<S extends z.ZodType>(schema: S, raw: unknown, message: string): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (parsed.success) return parsed.data;
  const fields: Record<string, string[]> = {};
  for (const issue of parsed.error.issues)
    (fields[issue.path.join(".") || "_"] ??= []).push(issue.message);
  throw new ValidationError(message, fields);
}
function requireFlag() {
  if (!tiffinFlagEnabled()) throw new ValidationError("Customers are unavailable");
}

export async function listCustomers(actor: Actor, outletId: string): Promise<TiffinCustomer[]> {
  requireFlag();
  return ownerRun(actor, outletId, sql`select app_private.tiffin_customer_list(${outletId}) as r`);
}
export async function saveCustomer(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const body = JSON.stringify(parse(customerSaveSchema, raw, "Check the customer details"));
  return ownerRun<Omit<TiffinCustomer, "hasLink" | "balanceMinor">>(
    actor,
    outletId,
    sql`select app_private.tiffin_customer_save(${outletId},${body}::jsonb) as r`
  );
}
export async function archiveCustomer(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const { id: customer, archived } = parse(archiveSchema, raw, "Invalid request");
  return ownerRun<{ id: string; status: string }>(
    actor,
    outletId,
    sql`select app_private.tiffin_customer_archive(${outletId},${customer},${archived}) as r`
  );
}
export async function eraseCustomer(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const { id: customer } = parse(idOnly, raw, "Invalid request");
  return ownerRun<{ id: string; status: string }>(
    actor,
    outletId,
    sql`select app_private.tiffin_customer_erase(${outletId},${customer}) as r`
  );
}
/** Returns the one-time private-link token; any previous link stops working. */
export async function issueCustomerLink(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const { id: customer } = parse(idOnly, raw, "Invalid request");
  return ownerRun<{ id: string; token: string }>(
    actor,
    outletId,
    sql`select app_private.tiffin_customer_link_issue(${outletId},${customer}) as r`
  );
}
export async function revokeCustomerLink(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const { id: customer } = parse(idOnly, raw, "Invalid request");
  return ownerRun<{ id: string; revoked: true }>(
    actor,
    outletId,
    sql`select app_private.tiffin_customer_link_revoke(${outletId},${customer}) as r`
  );
}
export async function addLedgerEntry(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const body = JSON.stringify(parse(ledgerAddSchema, raw, "Check the ledger entry"));
  return ownerRun<{ id: string; kind: string; amountMinor: string; isDuplicate: boolean }>(
    actor,
    outletId,
    sql`select app_private.tiffin_ledger_add(${outletId},${body}::jsonb) as r`
  );
}
export async function readLedger(actor: Actor, outletId: string, raw: unknown): Promise<Ledger> {
  requireFlag();
  const { customerId } = parse(customerOnly, raw, "Invalid request");
  return ownerRun(
    actor,
    outletId,
    sql`select app_private.tiffin_ledger_read(${outletId},${customerId}) as r`,
    "menu.write"
  );
}
export async function readDues(actor: Actor, outletId: string): Promise<Due[]> {
  requireFlag();
  return ownerRun(actor, outletId, sql`select app_private.tiffin_dues_read(${outletId}) as r`);
}
