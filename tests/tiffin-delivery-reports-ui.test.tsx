// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { admin, fixture } from "./helpers";
import { insertOrderAsBooking } from "./tiffin-delivery-seed";
import { ReportsHub } from "../src/components/reports/reports-hub";
import { LiveOrdersBoard } from "../src/app/(dashboard)/dashboard/orders/live-orders-board";
import { reportQuerySchema } from "../src/modules/reports/contracts";
import { getReportsWorkspace } from "../src/modules/reports/service";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/reports",
  useRouter: () => ({ push: vi.fn(), refresh }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("../src/lib/sound-effects", () => ({
  playKitchenBell: vi.fn(),
  playWoodenTap: vi.fn(),
  isAudioSuspended: () => false,
  unlockAudio: async () => true,
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function reportData(withDelivery: boolean) {
  const f = await fixture();
  await admin(async (_db, pool) => {
    if (withDelivery)
      await pool.query(
        "update restaurants set outlet_type='tiffin',fulfillment_modes='{pickup,delivery}' where id=$1",
        [f.outlet.id]
      );
    let n = 9100;
    const add = (mode: string, total: number) => {
      const id = crypto.randomUUID();
      return insertOrderAsBooking(
        pool,
        id,
        `insert into orders(id,restaurant_id,order_number,status,fulfillment_mode,payment_status,
           currency,total_minor,subtotal_minor,tracking_token)
         values($1,$2,$3,'collected',$4,'unpaid','INR',$5,$5,$6)`,
        [id, f.outlet.id, n++, mode, total, crypto.randomUUID()]
      );
    };
    await add("pickup", 500);
    if (withDelivery) await add("delivery", 1000);
    else await add("dine_in", 300);
  });
  return getReportsWorkspace(
    f.actor,
    f.outlet.id,
    reportQuerySchema.parse({ tab: "overview", range: "today" })
  );
}
const options = () => screen.getAllByRole("option").map((o) => o.textContent);

describe("reports hub channels", () => {
  it("restaurant report: no Delivery row or option, dine-in and pickup rows intact", async () => {
    const data = await reportData(false);
    expect(data.executive.channelBreakdown.deliveryOrders).toBe(0);
    render(<ReportsHub initialData={data} />);
    expect(screen.getByText("Dine-In Tables")).toBeInTheDocument();
    expect(screen.getByText("Counter & Pickup")).toBeInTheDocument();
    expect(screen.queryByText("Delivery")).toBeNull();
    expect(options().filter((o) => /Only|All Channels/.test(o ?? ""))).toEqual([
      "All Channels",
      "Dine-in Only",
      "Pickup Only",
    ]);
  });

  it("tiffin report with deliveries: Delivery row and option appear", async () => {
    const data = await reportData(true);
    expect(data.executive.channelBreakdown.deliveryOrders).toBe(1);
    render(<ReportsHub initialData={data} />);
    expect(screen.getByText("Dine-In Tables")).toBeInTheDocument();
    expect(screen.getByText("Counter & Pickup")).toBeInTheDocument();
    expect(screen.getByText("Delivery")).toBeInTheDocument();
    expect(options()).toContain("Delivery Only");
  });
});

describe("live orders board filter", () => {
  const order = (id: string, mode: string) => ({
    id,
    restaurantId: "r",
    orderNumber: id === "a" ? 1 : 2,
    tableId: null,
    servicePoint: null,
    customerName: "Asha",
    customerPhone: null,
    fulfillmentMode: mode,
    requestedFulfillmentAt: null,
    status: "pending",
    paymentStatus: "unpaid",
    currency: "INR",
    subtotalMinor: 100,
    taxMinor: 0,
    totalMinor: 100,
    notes: null,
    rejectionReason: null,
    version: 1,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    expiresAt: null,
    kitchenManaged: false,
    canAccept: true,
    canPrepare: true,
    canComplete: true,
    canCancel: true,
    canManagePayment: true,
    items: [],
  });
  const pulse = { pending: 1, preparing: 0, ready: 0, active: 1, completedToday: 0 };
  function stub(orders: unknown[]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const body = String(url).includes("view=pulse") ? pulse : { orders, overflow: false };
        return {
          ok: true,
          status: 200,
          headers: new Headers(),
          json: async () => body,
        } as Response;
      })
    );
  }
  const board = () =>
    render(
      <LiveOrdersBoard
        organizationId="org"
        outletId="out"
        outletName="Kitchen"
        currency="INR"
        timezone="Asia/Kolkata"
      />
    );

  it("restaurant queue keeps exactly the three fulfilment options", async () => {
    stub([order("a", "dine_in"), order("b", "pickup")]);
    board();
    await waitFor(() => expect(screen.getAllByText("#1").length).toBeGreaterThan(0));
    const select = screen
      .getByLabelText("Fulfilment mode")
      .closest("label")!
      .querySelector("select")!;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "All fulfilment",
      "Dine-in",
      "Pickup",
    ]);
  });

  it("offers Delivery once a delivery ticket is in the queue", async () => {
    stub([order("a", "dine_in"), order("b", "delivery")]);
    board();
    await waitFor(() => expect(screen.getAllByText("#2").length).toBeGreaterThan(0));
    const select = screen
      .getByLabelText("Fulfilment mode")
      .closest("label")!
      .querySelector("select")!;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      "All fulfilment",
      "Dine-in",
      "Pickup",
      "Delivery",
    ]);
  });
});
