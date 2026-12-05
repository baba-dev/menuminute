// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { OrderTracker } from "../src/components/menu-product/order-tracker";
import { DateRangeBar } from "../src/components/reports/date-range-bar";
import { fulfillmentLabel } from "../src/lib/hospitality-order-status";
import { serviceName } from "../src/app/(dashboard)/dashboard/pos/pos-order-register";
import { reportQuerySchema } from "../src/modules/reports/contracts";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("../src/lib/sound-effects", () => ({
  playKitchenBell: vi.fn(),
  playWoodenTap: vi.fn(),
  isAudioSuspended: () => false,
  unlockAudio: async () => true,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const tracking = (fulfillmentMode: string, status: string) => ({
  order: {
    id: "o1",
    orderNumber: 12,
    status,
    paymentStatus: "unpaid",
    fulfillmentMode,
    currency: "INR",
    subtotalMinor: 1000,
    taxMinor: 0,
    totalMinor: 1000,
    notes: null,
    rejectionReason: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    point: null,
  },
  outlet: { name: "Home Chef", currency: "INR" },
  items: [],
  events: [],
});

function stubFetch(...payloads: unknown[]) {
  let i = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      const body = payloads[Math.min(i++, payloads.length - 1)];
      return { ok: true, status: 200, json: async () => body } as Response;
    })
  );
}
async function renderTracker(mode: string, status: string) {
  stubFetch(tracking(mode, status));
  render(<OrderTracker orderId="o1" trackingToken="cap-token" token="tok" />);
  await waitFor(() => expect(screen.getByText(/Order #|#12/)).toBeInTheDocument());
}

describe("guest order tracker copy", () => {
  it("delivery: ready reads Ready for delivery and the last step is Delivered", async () => {
    await renderTracker("delivery", "ready");
    expect(screen.getByText("Ready for delivery")).toBeInTheDocument();
    expect(
      screen.getAllByText("Your order is ready for delivery. The kitchen will bring it to you.")
        .length
    ).toBeGreaterThan(0);
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(screen.queryByText("Served")).toBeNull();
    expect(screen.getByText("Delivery")).toBeInTheDocument(); // badge
  });

  it("delivery: collected reads Order Delivered", async () => {
    await renderTracker("delivery", "collected");
    expect(screen.getByText("Order Delivered")).toBeInTheDocument();
    expect(
      screen.getByText("Your order has been delivered. We hope you enjoy your meal!")
    ).toBeInTheDocument();
    expect(screen.queryByText("Order Complete")).toBeNull();
  });

  it("delivery: announces the move to ready and delivered", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      stubFetch(tracking("delivery", "preparing"), tracking("delivery", "ready"));
      render(<OrderTracker orderId="o1" trackingToken="cap-token" token="tok" />);
      await waitFor(() => expect(screen.getByText(/#12/)).toBeInTheDocument());
      await vi.advanceTimersByTimeAsync(4500);
      await waitFor(() =>
        expect(screen.getAllByText("Your order is ready for delivery!").length).toBeGreaterThan(0)
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it("pickup keeps the exact pre-change strings", async () => {
    await renderTracker("pickup", "ready");
    expect(screen.getByText("Ready at pickup counter")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Your order is ready for pickup. Check the restaurant’s collection instructions."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Served")).toBeInTheDocument();
    expect(screen.getByText("Pickup")).toBeInTheDocument();
    expect(screen.queryByText("Delivered")).toBeNull();
  });

  it("pickup complete keeps Order Complete", async () => {
    await renderTracker("pickup", "collected");
    expect(screen.getByText("Order Complete")).toBeInTheDocument();
    expect(
      screen.getByText("We hope you enjoy your meal! Thank you for dining with us.")
    ).toBeInTheDocument();
  });

  it("dine_in keeps the exact pre-change strings", async () => {
    await renderTracker("dine_in", "ready");
    expect(screen.getByText("Serving to table")).toBeInTheDocument();
    expect(
      screen.getByText("Your order is ready for serving. Please wait for the restaurant team.")
    ).toBeInTheDocument();
    expect(screen.getByText("Served")).toBeInTheDocument();
    expect(screen.getByText("Dine In")).toBeInTheDocument();
  });

  it("the pre-change base copy still matches these literals", () => {
    // Characterisation: the same strings exist verbatim in the pre-task source (d9fd9aa).
    const head = readFileSync("src/components/menu-product/order-tracker.tsx", "utf8");
    for (const literal of [
      "Ready at pickup counter",
      "Serving to table",
      "Your order is ready for pickup. Check the restaurant’s collection instructions.",
      "Your order is ready for serving. Please wait for the restaurant team.",
      "We hope you enjoy your meal! Thank you for dining with us.",
    ])
      expect(head).toContain(literal);
  });
});

describe("reports channel filter", () => {
  const query = (fulfillmentMode: "all" | "delivery") =>
    reportQuerySchema.parse({ fulfillmentMode });
  const options = () => screen.getAllByRole("option").map((o) => o.textContent);

  it("lists exactly All/Dine-in/Pickup when there is no delivery", () => {
    render(<DateRangeBar query={query("all")} dateLabel="Today" onChange={vi.fn()} />);
    expect(options()).toEqual(["All Channels", "Dine-in Only", "Pickup Only"]);
  });

  it("adds Delivery Only when the report has delivery orders", () => {
    render(<DateRangeBar query={query("all")} dateLabel="Today" showDelivery onChange={vi.fn()} />);
    expect(options()).toEqual(["All Channels", "Dine-in Only", "Pickup Only", "Delivery Only"]);
  });

  it("keeps Delivery Only while delivery is the selected filter", () => {
    render(<DateRangeBar query={query("delivery")} dateLabel="Today" onChange={vi.fn()} />);
    expect(options()).toContain("Delivery Only");
  });
});

describe("POS receipt and register wording", () => {
  it("labels the three modes, and the receipt page uses the shared label", () => {
    expect(fulfillmentLabel("delivery")).toBe("Delivery");
    expect(fulfillmentLabel("pickup")).toBe("Pickup");
    expect(fulfillmentLabel("dine_in")).toBe("Dine-in");
    const page = readFileSync(
      "src/app/(dashboard)/dashboard/pos/receipts/[saleId]/page.tsx",
      "utf8"
    );
    expect(page).toContain("fulfillmentLabel(receipt.fulfillmentMode)");
    expect(page).not.toContain('=== "dine_in" ? "Dine-in" : "Pickup"');
  });

  it("register status wording: Delivered for delivery, unchanged otherwise", () => {
    expect(serviceName("collected", "delivery")).toBe("Delivered");
    expect(serviceName("ready", "delivery")).toBe("Ready for delivery");
    expect(serviceName("collected", "pickup")).toBe("Collected");
    expect(serviceName("collected")).toBe("Collected");
    expect(serviceName("ready", "dine_in")).toBe("Ready");
    expect(serviceName("served", "dine_in")).toBe("Served");
    expect(serviceName("weird")).toBe("weird");
  });
});
