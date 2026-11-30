import { z } from "zod";

export const TIFFIN_OUTLET_TYPE = "tiffin" as const;
export const SLOT_KINDS = ["lunch", "dinner"] as const;
export type SlotKind = (typeof SLOT_KINDS)[number];

const MAX_PRICE_MINOR = 2147483647;

export const slotInputSchema = z
  .object({
    kind: z.enum(SLOT_KINDS),
    startMinute: z.number().int().min(0).max(1439),
    endMinute: z.number().int().min(1).max(1440),
    cutoffMinutesBefore: z.number().int().min(0).max(10080),
    capacity: z.number().int().min(1).max(MAX_PRICE_MINOR).nullable(),
  })
  .refine((slot) => slot.endMinute > slot.startMinute, {
    message: "endMinute must be after startMinute",
    path: ["endMinute"],
  });

export const comboInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().max(300).default(""),
  priceMinor: z.number().int().min(0).max(MAX_PRICE_MINOR),
  items: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(80),
        quantity: z.number().int().min(1).max(99),
      })
    )
    .min(1)
    .max(20),
  addons: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(80),
        priceMinor: z.number().int().min(0).max(MAX_PRICE_MINOR),
      })
    )
    .max(20),
});

export const areaInputSchema = z.object({ name: z.string().trim().min(1).max(60) });

const idList = z
  .array(z.string().min(1).max(64))
  .max(50)
  .refine((ids) => new Set(ids).size === ids.length, { message: "comboIds must be unique" });

const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const d = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }, "Not a valid calendar date");

export const comboSaveSchema = comboInputSchema
  .extend({ id: z.string().min(1).max(64).optional() })
  .strict();

export const weekSetSchema = z
  .object({
    slotKind: z.enum(SLOT_KINDS),
    weekday: z.number().int().min(0).max(6),
    comboIds: idList,
  })
  .strict();

export const overrideSetSchema = z
  .object({
    slotKind: z.enum(SLOT_KINDS),
    localDate,
    closed: z.boolean(),
    comboIds: idList,
  })
  .strict();

/** Slot save: the slot fields plus the optional `enabled` switch accepted by tiffin_slot_save. */
export const slotSaveSchema = z
  .object({ ...slotInputSchema.shape, enabled: z.boolean().optional() })
  .strict()
  .refine((slot) => slot.endMinute > slot.startMinute, {
    message: "endMinute must be after startMinute",
    path: ["endMinute"],
  });

/** Archive (archived: true) or restore (archived: false) one combo by id. */
export const comboArchiveSchema = z
  .object({ id: z.string().min(1).max(64), archived: z.boolean() })
  .strict();

/** Removes the override for one slot and date, restoring the weekday menu. */
export const overrideClearSchema = z
  .object({ slotKind: z.enum(SLOT_KINDS), localDate, clear: z.literal(true) })
  .strict();

export const tiffinQuoteInputSchema = z
  .object({
    localDate,
    slotKind: z.enum(SLOT_KINDS),
    lines: z
      .array(
        z
          .object({
            comboId: z.string().min(1).max(64),
            addonIds: z.array(z.string().min(1).max(64)).max(20),
            quantity: z.number().int().positive().safe(),
          })
          .strict()
      )
      .min(1)
      .max(100),
  })
  .strict();

const strictFlag = z.enum(["true", "false"]).transform((v) => v === "true");

/** Parses only TIFFIN_ENABLED at call time (fail closed: unset is off, other values throw). */
export function tiffinFlagEnabled(): boolean {
  const raw = process.env["TIFFIN_ENABLED"];
  return raw === undefined ? false : strictFlag.parse(raw);
}

export function tiffinEnabled(): boolean {
  return tiffinFlagEnabled();
}

/**
 * Booking hints the public week function adds to the outlet and to every slot (migration 0120). Strict:
 * an unexpected key or shape is a contract break, not something to render. Neither booking counts nor the
 * capacity are part of it.
 */
export const publicWeekOutletHintsSchema = z
  .object({
    fulfillmentModes: z.array(z.enum(["pickup", "delivery"])).max(2),
    deliveryAreas: z
      .array(z.object({ id: z.string().min(1).max(64), name: z.string().min(1).max(60) }).strict())
      .max(100),
  })
  .strict();
export const publicWeekSlotHintsSchema = z
  .object({
    cutoffAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
    soldOut: z.boolean(),
  })
  .strict();

/** Days after a booking's meal date that its delivery address, delivery notes and guest phone are erased. */
export const TIFFIN_ADDRESS_RETENTION_DAYS = 90;
