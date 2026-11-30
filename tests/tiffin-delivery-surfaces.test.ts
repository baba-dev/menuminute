import { afterEach, afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { nanoid } from "nanoid";
import { admin, fixture } from "./helpers";
import { insertOrderAsBooking } from "./tiffin-delivery-seed";
import { env } from "../src/lib/config/env";
import {
  FULFILLMENT_MODES,
  orderSubmissionSchema,
  type FulfillmentMode,
} from "../src/modules/orders/contracts";
import { readPendingGuestOrder } from "../src/modules/orders/guest-checkout";
import { historyQuerySchema } from "../src/modules/orders/workspace";
import { actionFor, filterRail, statusLabelFor } from "../src/modules/orders/presentation";
import { fulfillmentLabel, getGuestOrderNote } from "../src/lib/hospitality-order-status";
import { buildThermalReceipt } from "../src/modules/pos/thermal-view";
import type { PosReceipt } from "../src/modules/pos/service";
import { posSubmissionSchema } from "../src/modules/pos/service";
import type { MerchantOrder } from "../src/components/orders/types";
import { reportQuerySchema } from "../src/modules/reports/contracts";
import { getReportsWorkspace } from "../src/modules/reports/service";
import {
  createRestaurant,
  createRestaurantSchema,
  tiffinFulfillmentModes,
} from "../src/modules/restaurants/service";
import { listOrganizations, manageOrganization } from "../src/modules/organizations/service";
import { provisionOnboarding, saveOnboarding } from "../src/modules/onboarding/service";
import { createConversation } from "../src/modules/intelligence/store";
import { executeProposeTool } from "../src/modules/intelligence/propose-tools";
import { decideAction } from "../src/modules/intelligence/action-requests";
import { users } from "../src/db/schema";

const uuid = () => crypto.randomUUID();
const base = {
  name: "Home Chef Kitchen",
  country: "IN",
  currency: "INR",
  timezone: "Asia/Kolkata",
};

afterEach(() => vi.unstubAllEnvs());

describe("FULFILLMENT_MODES contract", () => {
  it("is the single staff-facing list of modes", () => {
    expect([...FULFILLMENT_MODES]).toEqual(["dine_in", "pickup", "delivery"]);
    const mode: FulfillmentMode = "delivery";
    expect(FULFILLMENT_MODES).toContain(mode);
  });

  it("keeps guest checkout and POS on dine_in and pickup only", () => {
    const item = { dishId: "d1", quantity: 1 };
    const submission = {
      clientSubmissionKey: uuid(),
      quotedTotalMinor: 100,
      items: [item],
    };
    expect(
      orderSubmissionSchema.safeParse({ ...submission, fulfillmentMode: "dine_in" }).success
    ).toBe(true);
    expect(
      orderSubmissionSchema.safeParse({
        ...submission,
        fulfillmentMode: "pickup",
        requestedFulfillmentAt: "2030-01-01T10:00:00.000Z",
      }).success
    ).toBe(true);
    expect(
      orderSubmissionSchema.safeParse({ ...submission, fulfillmentMode: "delivery" }).success
    ).toBe(false);
    const pending = (fulfillmentMode: string) =>
      JSON.stringify({
        savedAt: Date.now(),
        body: {
          token: "tok",
          clientSubmissionKey: uuid(),
          quotedTotalMinor: 100,
          fulfillmentMode,
          requestedFulfillmentAt: null,
          customerName: "",
          customerPhone: "",
          notes: "",
          items: [
            { dishId: "d1", variantId: null, selectedAddOns: [], quantity: 1, itemNotes: "" },
          ],
        },
      });
    expect(readPendingGuestOrder(pending("dine_in"), "tok")).not.toBeNull();
    expect(readPendingGuestOrder(pending("delivery"), "tok")).toBeNull();
    const posIssues = posSubmissionSchema.safeParse({ fulfillmentMode: "delivery" });
    expect(posIssues.success).toBe(false);
    expect(
      posIssues.error?.issues.find((i) => i.path.join(".") === "fulfillmentMode")
    ).toBeDefined();
  });
});

describe("orders workspace and presentation", () => {
  it("accepts delivery in the history filter and still defaults to all", () => {
    expect(historyQuerySchema.parse({ mode: "delivery" }).mode).toBe("delivery");
    expect(historyQuerySchema.parse({}).mode).toBe("all");
    expect(historyQuerySchema.safeParse({ mode: "other" }).success).toBe(false);
  });

  const order = (mode: string, status = "ready"): MerchantOrder =>
    ({
      id: mode,
      orderNumber: 7,
      customerName: "Asha",
      servicePoint: null,
      fulfillmentMode: mode,
      status,
      canAccept: true,
      canPrepare: true,
      canComplete: true,
      kitchenManaged: false,
    }) as unknown as MerchantOrder;

  it("filters the rail by delivery without touching other modes", () => {
    const all = [order("dine_in"), order("pickup"), order("delivery")];
    expect(filterRail(all, "", "delivery").map((o) => o.fulfillmentMode)).toEqual(["delivery"]);
    expect(filterRail(all, "", "all")).toHaveLength(3);
    expect(filterRail(all, "", "pickup").map((o) => o.fulfillmentMode)).toEqual(["pickup"]);
  });

  it("completes a ready delivery ticket as collected, shown as Delivered", () => {
    expect(actionFor(order("delivery"))).toEqual({ label: "Mark Delivered", status: "collected" });
    expect(actionFor(order("pickup"))).toEqual({ label: "Mark Collected", status: "collected" });
    expect(actionFor(order("dine_in"))).toEqual({ label: "Mark Served", status: "served" });
  });

  it("labels delivery statuses and leaves other modes untouched", () => {
    expect(statusLabelFor("ready", "delivery")).toBe("Ready for delivery");
    expect(statusLabelFor("collected", "delivery")).toBe("Delivered");
    expect(statusLabelFor("accepted", "delivery")).toBe("Accepted");
    expect(statusLabelFor("ready", "pickup")).toBe("Ready for handoff");
    expect(statusLabelFor("collected", "pickup")).toBe("Collected");
    expect(statusLabelFor("served", "dine_in")).toBe("Served");
    expect(statusLabelFor("ready", "dine_in")).toBe("Ready for handoff");
  });

  it("names the three modes", () => {
    expect(fulfillmentLabel("delivery")).toBe("Delivery");
    expect(fulfillmentLabel("pickup")).toBe("Pickup");
    expect(fulfillmentLabel("dine_in")).toBe("Dine-in");
  });
});

describe("guest status copy", () => {
  it("reads as delivery for delivery tickets only", () => {
    expect(getGuestOrderNote("ready", "delivery", null)).toMatch(/ready for delivery/i);
    expect(getGuestOrderNote("collected", "delivery", null)).toMatch(/delivered/i);
    expect(getGuestOrderNote("ready", "pickup", null)).toBe(
      "Your order is ready for pickup. Please follow the restaurant's collection instructions."
    );
    expect(getGuestOrderNote("collected", "pickup", null)).toBe(
      "Your order has been marked complete by the restaurant."
    );
    expect(getGuestOrderNote("ready", "dine_in", "T4")).toBe(
      "Your order is ready for handoff at T4."
    );
  });
});

describe("thermal receipt service line", () => {
  const receipt = (mode: string) =>
    ({
      sellerName: "Home Chef",
      sellerAddress: null,
      orderNumber: 12,
      createdAt: "2026-11-30T05:00:00.000Z",
      fulfillmentMode: mode,
      customerName: "Asha",
      customerPhone: null,
      tableNumber: "4",
      tableLabel: null,
      paymentStatus: "pending",
      paymentMethod: null,
      currency: "INR",
      items: [],
      taxApplied: false,
      subtotalMinor: "1000",
      totalMinor: "1000",
    }) as unknown as PosReceipt;
  const outlet = { name: "Home Chef", timezone: "Asia/Kolkata" };

  it("prints Delivery without a table for delivery tickets", () => {
    const view = buildThermalReceipt(receipt("delivery"), outlet);
    expect(view.service).toBe("Delivery");
    expect(view.table).toBeNull();
  });

  it("keeps dine-in and pickup receipts as they were", () => {
    expect(buildThermalReceipt(receipt("pickup"), outlet)).toMatchObject({
      service: "Pickup",
      table: null,
    });
    expect(buildThermalReceipt(receipt("dine_in"), outlet)).toMatchObject({
      service: "Dine-in",
      table: "4",
    });
  });
});

describe("tiffinFulfillmentModes", () => {
  it("defaults to pickup and accepts non-empty subsets of pickup and delivery", () => {
    expect(tiffinFulfillmentModes(undefined)).toEqual(["pickup"]);
    expect(tiffinFulfillmentModes(["pickup"])).toEqual(["pickup"]);
    expect(tiffinFulfillmentModes(["delivery"])).toEqual(["delivery"]);
    expect(tiffinFulfillmentModes(["pickup", "delivery"])).toEqual(["pickup", "delivery"]);
    expect(tiffinFulfillmentModes(["delivery", "pickup"])).toEqual(["pickup", "delivery"]);
  });

  it.each([
    [["dine_in"]],
    [["dine_in", "pickup"]],
    [["pickup", "dine_in", "delivery"]],
    [[]],
    [["x"]],
  ])("rejects %j with the delivery-aware message", (modes) => {
    expect(() => tiffinFulfillmentModes(modes)).toThrow(
      "Tiffin outlets support pickup and delivery only."
    );
  });
});

async function owner() {
  const userId = nanoid();
  await admin(async (db) => {
    await db.insert(users).values({
      id: userId,
      email: `${userId}@test.invalid`,
      name: "Tiffin Owner",
      emailVerified: true,
    });
  });
  return { userId };
}
async function outletCount(userId: string) {
  return admin(async (_d, pool) => {
    const r = await pool.query<{ n: number }>(
      `select count(*)::int as n from restaurants r
         join organization_members m on m.organization_id=r.organization_id where m.user_id=$1`,
      [userId]
    );
    return r.rows[0]!.n;
  });
}
const modesOf = (id: string) =>
  admin(async (_d, pool) => {
    const r = await pool.query("select fulfillment_modes from restaurants where id=$1", [id]);
    return r.rows[0].fulfillment_modes as string[];
  });

describe("delivery is allowed for tiffin outlets only", () => {
  it("the shared schema parses delivery; the service gates it by outlet type", async () => {
    expect(
      createRestaurantSchema.safeParse({
        ...base,
        outletType: "tiffin",
        fulfillmentModes: ["pickup", "delivery"],
      }).success
    ).toBe(true);
  });

  it.each(["restaurant", "cafe", "takeout", "cloud_kitchen", "hotel", "mixed"] as const)(
    "createRestaurant rejects delivery for a %s outlet and creates nothing",
    async (outletType) => {
      const actor = await owner();
      await expect(
        createRestaurant(actor.userId, {
          ...base,
          outletType,
          fulfillmentModes: ["pickup", "delivery"],
        })
      ).rejects.toMatchObject({ statusCode: 422 });
      expect(await outletCount(actor.userId)).toBe(0);
    }
  );

  it("createRestaurant stores pickup+delivery for tiffin", async () => {
    vi.stubEnv("TIFFIN_ENABLED", "true");
    const actor = await owner();
    const outlet = await createRestaurant(actor.userId, {
      ...base,
      outletType: "tiffin",
      fulfillmentModes: ["delivery", "pickup"],
    });
    expect(outlet.fulfillmentModes).toEqual(["pickup", "delivery"]);
  });

  it("organization outlet create/update gate delivery and keep it on unrelated updates", async () => {
    vi.stubEnv("TIFFIN_ENABLED", "true");
    const f = await fixture();
    const org = f.outlet.organizationId;
    const run = async (command: unknown) => {
      const version = (await listOrganizations(f.actor))[0]!.version;
      return manageOrganization(f.actor, org, {
        key: crypto.randomUUID(),
        expectedVersion: version,
        command,
      });
    };
    for (const outletType of ["restaurant", "cafe", "takeout", "cloud_kitchen"]) {
      await expect(
        run({
          action: "outlet.create",
          data: { ...base, outletType, fulfillmentModes: ["pickup", "delivery"] },
        })
      ).rejects.toMatchObject({ statusCode: 422 });
    }
    await expect(
      run({
        action: "outlet.update",
        data: { outletId: f.outlet.id, fulfillmentModes: ["dine_in", "delivery"] },
      })
    ).rejects.toMatchObject({ statusCode: 422 });
    expect(await modesOf(f.outlet.id)).toEqual(["dine_in"]);

    const tiffinId = String(
      (
        await run({
          action: "outlet.create",
          data: { ...base, outletType: "tiffin", fulfillmentModes: ["pickup", "delivery"] },
        })
      ).outletId
    );
    expect(await modesOf(tiffinId)).toEqual(["pickup", "delivery"]);
    await run({ action: "outlet.update", data: { outletId: tiffinId, name: "Renamed Kitchen" } });
    expect(await modesOf(tiffinId)).toEqual(["pickup", "delivery"]);
    await run({
      action: "outlet.update",
      data: { outletId: tiffinId, fulfillmentModes: ["delivery"] },
    });
    expect(await modesOf(tiffinId)).toEqual(["delivery"]);
    await expect(
      run({ action: "outlet.update", data: { outletId: tiffinId, fulfillmentModes: ["dine_in"] } })
    ).rejects.toMatchObject({ statusCode: 422 });
  });

  it("onboarding saves and provisions delivery for tiffin and rejects it for other types", async () => {
    vi.stubEnv("TIFFIN_ENABLED", "true");
    const bad = await owner();
    for (const outletType of ["restaurant", "cafe", "takeout", "cloud_kitchen"] as const) {
      await expect(
        saveOnboarding(bad, { ...base, outletType, fulfillmentModes: ["pickup", "delivery"] })
      ).rejects.toMatchObject({ statusCode: 422 });
    }
    const actor = await owner();
    await saveOnboarding(actor, {
      ...base,
      outletType: "tiffin",
      fulfillmentModes: ["pickup", "delivery"],
    });
    const done = await provisionOnboarding(actor);
    expect(done).toMatchObject({ status: "completed" });
    expect(await modesOf(done!.outletId)).toEqual(["pickup", "delivery"]);
  });
});

describe("reports count delivery separately", () => {
  async function seedModes() {
    const f = await fixture();
    await admin(async (_db, pool) => {
      await pool.query(
        "update restaurants set outlet_type='tiffin',fulfillment_modes=$2::text[] where id=$1",
        [f.outlet.id, ["pickup", "delivery"]]
      );
      let n = 8000;
      const add = (mode: string, total: number, status: string) => {
        const id = uuid();
        return insertOrderAsBooking(
          pool,
          id,
          `insert into orders(id,restaurant_id,order_number,status,fulfillment_mode,payment_status,
             currency,total_minor,subtotal_minor,tracking_token)
           values($1,$2,$3,$4,$5,'unpaid','INR',$6,$6,$7)`,
          [id, f.outlet.id, n++, status, mode, total, uuid()]
        );
      };
      await add("delivery", 1000, "collected");
      await add("delivery", 400, "cancelled");
      await add("pickup", 500, "collected");
      await add("dine_in", 300, "served");
    });
    return f;
  }
  const query = (fulfillmentMode: string) =>
    reportQuerySchema.parse({ tab: "overview", range: "today", fulfillmentMode });

  it("reports delivery in its own channel and keeps dine-in and pickup totals", async () => {
    const f = await seedModes();
    const all = await getReportsWorkspace(f.actor, f.outlet.id, query("all"));
    expect(all.executive.totalOrders).toBe(4);
    expect(all.executive.channelBreakdown).toEqual({
      dineInOrders: 1,
      dineInSalesMinor: 300,
      pickupOrders: 1,
      pickupSalesMinor: 500,
      deliveryOrders: 2,
      deliverySalesMinor: 1000,
    });
    expect(all.executive.grossSalesMinor).toBe(1800);
  });

  it("filters by delivery and leaves dine-in and pickup filters unchanged", async () => {
    const f = await seedModes();
    const delivery = await getReportsWorkspace(f.actor, f.outlet.id, query("delivery"));
    expect(delivery.executive.totalOrders).toBe(2);
    expect(delivery.executive.grossSalesMinor).toBe(1000);
    expect(delivery.executive.channelBreakdown.dineInOrders).toBe(0);
    expect(delivery.executive.channelBreakdown.pickupOrders).toBe(0);
    const pickup = await getReportsWorkspace(f.actor, f.outlet.id, query("pickup"));
    expect(pickup.executive.totalOrders).toBe(1);
    expect(pickup.executive.channelBreakdown.deliveryOrders).toBe(0);
    const dineIn = await getReportsWorkspace(f.actor, f.outlet.id, query("dine_in"));
    expect(dineIn.executive.totalOrders).toBe(1);
  });

  it("accepts delivery for the kitchen projection", async () => {
    const f = await seedModes();
    const kitchen = await getReportsWorkspace(
      f.actor,
      f.outlet.id,
      reportQuerySchema.parse({ tab: "kitchen", range: "today", fulfillmentMode: "delivery" })
    );
    expect(kitchen.kitchenVelocity.available).toBe(true);
  });

  it("rejects an unknown mode in the query contract", () => {
    expect(reportQuerySchema.safeParse({ fulfillmentMode: "courier" }).success).toBe(false);
  });
});

describe("assistant order transitions for delivery", () => {
  const mutable = env as unknown as Record<string, unknown>;
  let previous: unknown;
  beforeAll(() => {
    previous = mutable["AI_ASSISTANT_ACTIONS_ENABLED"];
    mutable["AI_ASSISTANT_ACTIONS_ENABLED"] = true;
  });
  afterAll(() => {
    mutable["AI_ASSISTANT_ACTIONS_ENABLED"] = previous;
  });

  async function seed() {
    const f = await fixture();
    await admin(async (_db, pool) => {
      await pool.query(
        "update restaurants set outlet_type='tiffin',fulfillment_modes=$2::text[] where id=$1",
        [f.outlet.id, ["pickup", "delivery"]]
      );
    });
    const scope = {
      actor: f.actor,
      organizationId: f.outlet.organizationId,
      outletId: f.outlet.id,
    };
    const conversation = await createConversation(scope, uuid());
    const ctx = { ...scope, conversationId: conversation.id };
    const ids = { ready: uuid(), pending: uuid() };
    const base = 2000 + Math.floor(Math.random() * 6000);
    await admin(async (_db, pool) => {
      const add = (id: string, n: number, status: string) =>
        insertOrderAsBooking(
          pool,
          id,
          `insert into orders(id,restaurant_id,tracking_token,order_number,status,
             fulfillment_mode,payment_status,currency,total_minor,expires_at)
           values($1,$2,$3,$4,$5,'delivery','unpaid','INR',21000,now()+interval '1 hour')`,
          [id, f.outlet.id, uuid(), n, status]
        );
      await add(ids.ready, base, "ready");
      await add(ids.pending, base + 1, "pending");
    });
    const status = (id: string) =>
      admin(
        async (_db, pool) =>
          (await pool.query("select status from orders where id=$1", [id])).rows[0].status as string
      );
    return { ctx, ids, base, status };
  }

  it("lets a ready delivery ticket be marked delivered, only on confirm", async () => {
    const { ctx, ids, base, status } = await seed();
    const prep = await executeProposeTool(ctx, "propose.orderStatus", {
      orderNumber: base,
      targetStatus: "collected",
    });
    expect(prep.data).toMatchObject({
      prepared: true,
      summary: `Mark order #${base} (delivery) as delivered`,
    });
    expect(await status(ids.ready)).toBe("ready");
    const done = await decideAction(ctx, (prep.data as { requestId: string }).requestId, {
      key: uuid(),
      decision: "confirm",
    });
    expect(done).toMatchObject({ status: "confirmed" });
    expect(await status(ids.ready)).toBe("collected");
  });

  it("still refuses served and out-of-order steps for delivery", async () => {
    const { ctx, base } = await seed();
    const served = await executeProposeTool(ctx, "propose.orderStatus", {
      orderNumber: base,
      targetStatus: "served",
    });
    expect(served.data).toMatchObject({ prepared: false });
    expect((served.data as { reason: string }).reason).toMatch(/delivery order/);
    const early = await executeProposeTool(ctx, "propose.orderStatus", {
      orderNumber: base + 1,
      targetStatus: "collected",
    });
    expect(early.data).toMatchObject({ prepared: false });
    expect((early.data as { reason: string }).reason).toMatch(/can't go straight/);
  });
});
