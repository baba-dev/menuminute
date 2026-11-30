import { z } from "zod";
import { MAX_CART_LINES, MAX_ITEM_QUANTITY } from "./guest-checkout";

/**
 * Every fulfillment mode staff surfaces understand. Guest checkout and the POS keep their own
 * narrower dine_in/pickup lists: `delivery` tickets are only created by the tiffin booking path.
 */
export const FULFILLMENT_MODES = ["dine_in", "pickup", "delivery"] as const;
export type FulfillmentMode = (typeof FULFILLMENT_MODES)[number];

export const orderItemSubmissionSchema = z.object({
  dishId: z.string().min(1).max(128),
  variantId: z.string().min(1).max(128).nullable().optional(),
  selectedAddOns: z
    .array(
      z.object({
        groupId: z.string().min(1).max(128),
        optionId: z.string().min(1).max(128),
      })
    )
    .max(150)
    .superRefine((items, ctx) => {
      const keys = items.map((item) => item.groupId + ":" + item.optionId);
      if (new Set(keys).size !== keys.length)
        ctx.addIssue({ code: "custom", message: "Duplicate add-on option" });
    })
    .default([]),
  quantity: z.number().int().min(1).max(MAX_ITEM_QUANTITY),
  itemNotes: z.string().trim().max(200).optional(),
});

export const orderSubmissionSchema = z
  .object({
    clientSubmissionKey: z.string().uuid(),
    quotedTotalMinor: z.number().int().min(0).max(2147483647),
    quotedTaxRevision: z.number().int().nonnegative().optional(),
    fulfillmentMode: z.enum(["dine_in", "pickup"]).default("dine_in"),
    requestedFulfillmentAt: z.iso.datetime().nullable().optional().default(null),
    customerName: z.string().trim().max(80).optional().default(""),
    customerPhone: z.string().trim().max(30).optional().default(""),
    notes: z.string().trim().max(500).optional().default(""),
    // The diner asked to reuse the contact saved on this device (httpOnly cookie). Resolved on
    // the server so the full phone never round-trips through the browser.
    useSavedContact: z.boolean().optional().default(false),
    items: z.array(orderItemSubmissionSchema).min(1).max(MAX_CART_LINES),
  })
  .superRefine((value, ctx) => {
    if (value.fulfillmentMode === "pickup" && !value.requestedFulfillmentAt) {
      ctx.addIssue({
        code: "custom",
        path: ["requestedFulfillmentAt"],
        message: "Choose a pickup time",
      });
    }
    if (value.fulfillmentMode !== "pickup" && value.requestedFulfillmentAt) {
      ctx.addIssue({
        code: "custom",
        path: ["requestedFulfillmentAt"],
        message: "Only pickup orders can be scheduled",
      });
    }
  });

export const orderTransitionSchema = z.object({
  targetStatus: z.enum([
    "accepted",
    "preparing",
    "ready",
    "served",
    "collected",
    "rejected",
    "cancelled",
  ]),
  paymentStatus: z.enum(["unpaid", "paid", "voided"]).optional(),
  reason: z.string().trim().max(300).optional(),
  expectedVersion: z.number().int().min(1),
});

export type OrderItemSubmission = z.infer<typeof orderItemSubmissionSchema>;
export type OrderSubmissionInput = z.infer<typeof orderSubmissionSchema>;
export type OrderTransitionInput = z.infer<typeof orderTransitionSchema>;

export type OrderStatus =
  | "pending"
  | "accepted"
  | "preparing"
  | "ready"
  | "served"
  | "collected"
  | "rejected"
  | "cancelled"
  | "expired";

export type PaymentStatus = "unpaid" | "paid" | "voided";

export const orderPaymentSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    paymentStatus: z.enum(["paid", "voided"]),
    paymentMethod: z.enum(["cash", "card", "other"]),
  })
  .strict();
