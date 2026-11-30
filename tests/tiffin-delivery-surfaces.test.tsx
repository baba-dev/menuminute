// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { StepOperations } from "../src/components/onboarding/wizard-steps/step-operations";
import { initialWizardDraft, type WizardDraft } from "../src/components/onboarding/wizard-types";
import { OutletAtelier } from "../src/app/(dashboard)/dashboard/settings/outlet-atelier";
import { Ticket } from "../src/components/orders/ticket";
import type { MerchantOrder } from "../src/components/orders/types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/settings",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

afterEach(() => cleanup());

function Harness({ initial }: { initial: WizardDraft }) {
  const [draft, setDraft] = useState(initial);
  return (
    <StepOperations
      draft={draft}
      onChange={(key, value) => setDraft((d) => ({ ...d, [key]: value }))}
    />
  );
}
const modeBoxes = () =>
  screen
    .getAllByRole("checkbox")
    .filter((box) => box.className.includes("wizard-mode-checkbox")) as HTMLInputElement[];

describe("onboarding step operations", () => {
  const tiffin: WizardDraft = {
    ...initialWizardDraft,
    outletType: "tiffin",
    fulfillmentModes: ["pickup"],
  };

  it("offers Pickup and Owner delivery for tiffin, with Dine-in disabled", () => {
    render(<Harness initial={tiffin} />);
    const dineIn = screen.getByRole("checkbox", { name: /Dine-in/ }) as HTMLInputElement;
    expect(dineIn.disabled).toBe(true);
    expect(dineIn.checked).toBe(false);
    const delivery = screen.getByRole("checkbox", { name: /Owner delivery/ }) as HTMLInputElement;
    expect(delivery.disabled).toBe(false);
    expect(delivery.checked).toBe(false);
    expect((screen.getByRole("checkbox", { name: /Pickup/ }) as HTMLInputElement).checked).toBe(
      true
    );
    fireEvent.click(delivery);
    expect(
      (screen.getByRole("checkbox", { name: /Owner delivery/ }) as HTMLInputElement).checked
    ).toBe(true);
  });

  it("never lets the last tiffin mode be switched off and ignores Dine-in", () => {
    render(<Harness initial={tiffin} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Pickup/ }));
    expect((screen.getByRole("checkbox", { name: /Pickup/ }) as HTMLInputElement).checked).toBe(
      true
    );
    fireEvent.click(screen.getByRole("checkbox", { name: /Dine-in/ }));
    expect((screen.getByRole("checkbox", { name: /Dine-in/ }) as HTMLInputElement).checked).toBe(
      false
    );
  });

  it.each(["restaurant", "cafe", "takeout", "cloud_kitchen", "hotel", "mixed"] as const)(
    "does not offer delivery for a %s outlet",
    (outletType) => {
      render(<Harness initial={{ ...initialWizardDraft, outletType }} />);
      expect(screen.queryByRole("checkbox", { name: /delivery/i })).toBeNull();
      expect(modeBoxes().map((box) => box.checked)).toHaveLength(2);
    }
  );
});

describe("settings outlet essentials", () => {
  const outlet = (outletType: string, fulfillmentModes: string[]) => ({
    name: "Kitchen",
    slug: "kitchen",
    publicId: "pub",
    country: "IN",
    currency: "INR",
    timezone: "Asia/Kolkata",
    outletType,
    fulfillmentModes,
    isActive: true,
    isDemoData: false,
    profileVersion: 1,
  });
  const renderSettings = (outletType: string, modes: string[]) =>
    render(
      <OutletAtelier
        organizationId="org"
        organizationVersion={1}
        outletId="out"
        outlet={outlet(outletType, modes)}
        initial={{} as never}
        canManage
        tiffinOffered
      />
    );

  it("shows Pickup and Owner delivery for a tiffin outlet and no usable Dine-in", () => {
    renderSettings("tiffin", ["pickup", "delivery"]);
    expect((screen.getByRole("checkbox", { name: "Dine-in" }) as HTMLInputElement).disabled).toBe(
      true
    );
    expect(
      (screen.getByRole("checkbox", { name: "Owner delivery" }) as HTMLInputElement).checked
    ).toBe(true);
    expect((screen.getByRole("checkbox", { name: "Pickup" }) as HTMLInputElement).checked).toBe(
      true
    );
  });

  it("leaves restaurant settings exactly as before", () => {
    renderSettings("restaurant", ["dine_in"]);
    expect(screen.getByRole("checkbox", { name: "Dine-in" })).toBeEnabled();
    expect(screen.getByRole("checkbox", { name: "Pickup / takeout" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: /delivery/i })).toBeNull();
  });

  it("drops owner delivery when switching a tiffin outlet to another type", () => {
    renderSettings("tiffin", ["pickup", "delivery"]);
    fireEvent.change(screen.getByLabelText("Outlet type"), { target: { value: "takeout" } });
    expect(screen.queryByRole("checkbox", { name: /delivery/i })).toBeNull();
  });
});

describe("staff ticket", () => {
  const order = (fulfillmentMode: string, status: string): MerchantOrder =>
    ({
      id: "o1",
      restaurantId: "r1",
      orderNumber: 21,
      tableId: null,
      servicePoint: null,
      customerName: "Asha",
      customerPhone: null,
      fulfillmentMode,
      requestedFulfillmentAt: null,
      status,
      paymentStatus: "unpaid",
      currency: "INR",
      subtotalMinor: 1000,
      taxMinor: 0,
      totalMinor: 1000,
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
    }) as MerchantOrder;
  const renderTicket = (mode: string, status: string) =>
    render(
      <Ticket
        order={order(mode, status)}
        now={Date.now()}
        open={vi.fn()}
        perform={vi.fn()}
        decline={vi.fn()}
        pay={vi.fn()}
        busy={false}
        readOnly={false}
        timezone="Asia/Kolkata"
      />
    );

  it("reads Delivered and Delivery for a delivered ticket", () => {
    renderTicket("delivery", "collected");
    expect(screen.getByText("Delivered")).toBeInTheDocument();
    expect(screen.getByText(/^Delivery/)).toBeInTheDocument();
  });

  it("offers Mark Delivered on a ready delivery ticket and keeps pickup as it was", () => {
    renderTicket("delivery", "ready");
    expect(screen.getByText("Ready for delivery")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Mark Delivered/ })).toBeInTheDocument();
    cleanup();
    renderTicket("pickup", "ready");
    expect(screen.getByText("Ready for handoff")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Mark Collected/ })).toBeInTheDocument();
  });
});
