import { sql } from "drizzle-orm";
import { z } from "zod";
import { getPool } from "@/db";
import { ValidationError } from "@/lib/errors";
import { withOutlet, type Actor } from "@/modules/tenancy/service";
import { SLOT_KINDS, tiffinFlagEnabled, tiffinQuoteInputSchema, type SlotKind } from "./contracts";
import { mapTiffinError } from "./service";

/**
 * Revocable read-only links to one job card view. The plain token exists only in the create response;
 * PostgreSQL stores a SHA-256 hash. The public reader returns null, indistinguishably, for every
 * non-match, and never returns phone/address except in the route view the link was created for.
 */
export const SHARE_VIEWS = ["prep", "packing", "route"] as const;
export type ShareView = (typeof SHARE_VIEWS)[number];

export type ShareLink = {
  id: string;
  date: string;
  slot: SlotKind;
  view: ShareView;
  expiresAt: string;
  revoked: boolean;
  expired: boolean;
};
export type CreatedShareLink = Omit<ShareLink, "revoked" | "expired"> & { token: string };

export type SharedJobCard = {
  view: ShareView;
  date: string;
  slotKind: SlotKind;
  outletName: string;
  currency: string;
  locked: boolean;
  cutoffAt: string;
  meals: number;
  bookingCount: number;
  pendingCount: number;
  truncated: boolean;
  prepStale: boolean;
  prep?: {
    combos: { id: string; name: string; quantity: number }[];
    dishes: { label: string; quantity: number }[];
    addons: { label: string; quantity: number }[];
  };
  packing?: {
    orderNumber: number;
    customerName: string | null;
    lines: {
      comboId: string | null;
      name: string;
      quantity: number;
      summary: string | null;
      addons: string[];
    }[];
    fulfillmentMode: string;
    pending: boolean;
  }[];
  route?:
    | {
        areaName: string | null;
        stops: {
          orderNumber: number;
          customerName: string | null;
          customerPhone: string | null;
          address: string | null;
          notes: string | null;
          amountDueMinor: string;
          paymentStatus: string;
        }[];
      }[]
    | null;
};

const createSchema = z
  .object({
    date: tiffinQuoteInputSchema.shape.localDate,
    slot: z.enum(SLOT_KINDS),
    view: z.enum(SHARE_VIEWS),
  })
  .strict();
const revokeSchema = z.object({ id: z.string().min(1).max(64) }).strict();
// The token is two version-4 UUIDs without dashes: 64 lowercase hex characters.
const TOKEN_RE = /^[0-9a-f]{64}$/;

function requireFlag() {
  if (!tiffinFlagEnabled()) throw new ValidationError("Share links are unavailable");
}
function parse<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ValidationError("Invalid share link request");
  return parsed.data;
}
async function run<T>(actor: Actor, outletId: string, query: ReturnType<typeof sql>): Promise<T> {
  try {
    return await withOutlet(actor, outletId, "menu.write", async (tx) => {
      const result = await tx.execute<{ r: T }>(query);
      return result.rows[0]!.r;
    });
  } catch (error) {
    mapTiffinError(error);
  }
}

export async function createShareLink(
  actor: Actor,
  outletId: string,
  raw: unknown
): Promise<CreatedShareLink> {
  requireFlag();
  const body = JSON.stringify(parse(createSchema, raw));
  return run(
    actor,
    outletId,
    sql`select app_private.tiffin_share_create(${outletId},${body}::jsonb) as r`
  );
}

export async function revokeShareLink(actor: Actor, outletId: string, raw: unknown) {
  requireFlag();
  const { id } = parse(revokeSchema, raw);
  return run<{ id: string; revoked: true }>(
    actor,
    outletId,
    sql`select app_private.tiffin_share_revoke(${outletId},${id}) as r`
  );
}

export async function listShareLinks(actor: Actor, outletId: string): Promise<ShareLink[]> {
  requireFlag();
  return run(actor, outletId, sql`select app_private.tiffin_share_list(${outletId}) as r`);
}

/** Public. Null for a malformed token, flag off, and every database non-match alike. */
export async function readSharedJobCard(token: string): Promise<SharedJobCard | null> {
  if (!tiffinFlagEnabled() || !TOKEN_RE.test(token)) return null;
  try {
    const result = await getPool().query<{ r: SharedJobCard | null }>(
      "select app_private.tiffin_share_read($1) as r",
      [token]
    );
    return result.rows[0]?.r ?? null;
  } catch {
    return null;
  }
}
