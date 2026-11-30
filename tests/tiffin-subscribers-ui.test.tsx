// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { toMinorUnits } from "../src/components/tiffin/money-input";
import { CustomersManager } from "../src/app/(dashboard)/dashboard/tiffin/customers/customers-manager";
import { SubscriptionsManager } from "../src/app/(dashboard)/dashboard/tiffin/subscriptions/subscriptions-manager";
import { SubscriberPage } from "../src/app/(public-menu)/s/[token]/subscriber-view";
import type { SubscriberView } from "../src/modules/tiffin/subscriptions";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

describe("money input", () => {
  it("converts exact amounts only", () => {
    expect(toMinorUnits("250", "INR")).toBe("25000");
    expect(toMinorUnits("250.5", "INR")).toBe("25050");
    expect(toMinorUnits("0.05", "INR")).toBe("5");
    expect(toMinorUnits("250.555", "INR")).toBeNull();
    expect(toMinorUnits("abc", "INR")).toBeNull();
    expect(toMinorUnits("0", "INR")).toBeNull();
    expect(toMinorUnits("-5", "INR")).toBeNull();
    expect(toMinorUnits("-5", "INR", true)).toBe("-500");
    expect(toMinorUnits("500", "JPY")).toBe("500");
    expect(toMinorUnits("5.5", "JPY")).toBeNull();
    expect(toMinorUnits("1000000000000", "INR")).toBeNull();
  });
});

const customer = (over: Record<string, unknown> = {}) => ({
  id: "c1",
  name: "Meera Iyer",
  phone: "+919800000001",
  areaId: null,
  address: null,
  notes: null,
  status: "active" as const,
  hasLink: false,
  balanceMinor: "-26000",
  ...over,
});

describe("customers manager", () => {
  it("flags owing subscribers and states the ledger is a record, not an invoice", () => {
    render(
      <CustomersManager outletId="o1" currency="INR" areas={[]} initialCustomers={[customer()]} />
    );
    expect(screen.getByRole("status").textContent).toMatch(/owes a balance/);
    expect(screen.getByText(/not an invoice/i)).toBeTruthy();
    expect(screen.getByText(/a low balance never stops a meal/i)).toBeTruthy();
  });

  it("adds a customer with a normalized phone and shows server errors in an alert", async () => {
    const fn = vi.fn().mockResolvedValueOnce(json({ message: "Customer already exists" }, 422));
    vi.stubGlobal("fetch", fn);
    render(<CustomersManager outletId="o1" currency="INR" areas={[]} initialCustomers={[]} />);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Asha" } });
    fireEvent.change(screen.getByLabelText("Phone with country code"), {
      target: { value: "+91 98765-43210" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add subscriber" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Customer already exists");
    expect(JSON.parse(fn.mock.calls[0]![1].body)).toEqual({
      kind: "save",
      customer: { name: "Asha", phone: "+919876543210", areaId: null, address: "", notes: "" },
    });
  });

  it("records a payment as exact minor units with a fresh idempotency key", async () => {
    const fn = vi
      .fn()
      // ledger load
      .mockResolvedValueOnce(json({ currency: "INR", balanceMinor: "-26000", entries: [] }))
      // top-up
      .mockResolvedValueOnce(
        json({ id: "e1", kind: "top_up", amountMinor: "150050", isDuplicate: false })
      )
      // refresh list + reload ledger
      .mockResolvedValue(json([customer({ balanceMinor: "124050" })]));
    vi.stubGlobal("fetch", fn);
    render(
      <CustomersManager outletId="o1" currency="INR" areas={[]} initialCustomers={[customer()]} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Open ledger for Meera Iyer" }));
    fireEvent.change(await screen.findByLabelText("Payment received (INR)"), {
      target: { value: "1500.50" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    await waitFor(() => expect(fn.mock.calls.length).toBeGreaterThanOrEqual(2));
    const body = JSON.parse(fn.mock.calls[1]![1].body);
    expect(body).toMatchObject({
      kind: "ledgerAdd",
      entry: { customerId: "c1", kind: "top_up", amountMinor: "150050", reasonCode: "upi" },
    });
    expect(body.entry.idempotencyKey).toMatch(/[0-9a-f-]{36}/);
  });

  it("rejects an inexact payment amount without calling the server", async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(json({ currency: "INR", balanceMinor: "0", entries: [] }));
    vi.stubGlobal("fetch", fn);
    render(
      <CustomersManager
        outletId="o1"
        currency="INR"
        areas={[]}
        initialCustomers={[customer({ balanceMinor: "0" })]}
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Open ledger for Meera Iyer" }));
    fireEvent.change(await screen.findByLabelText("Payment received (INR)"), {
      target: { value: "12.345" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Record payment" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/Enter an amount/);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("shows a new private link once, with a copy warning", async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(json({ id: "c1", token: "a".repeat(64) }))
      .mockResolvedValue(json([customer({ hasLink: true })]));
    vi.stubGlobal("fetch", fn);
    render(
      <CustomersManager outletId="o1" currency="INR" areas={[]} initialCustomers={[customer()]} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Create private link for Meera Iyer" }));
    const input = (await screen.findByLabelText("Private link")) as HTMLInputElement;
    expect(input.value).toMatch(new RegExp(`/s/${"a".repeat(64)}$`));
    expect(screen.getByText(/not shown again/)).toBeTruthy();
  });
});

describe("subscriptions manager", () => {
  const combos = [
    {
      id: "k1",
      name: "Veg Thali",
      priceMinor: 12000,
      addons: [{ id: "a1", label: "Extra roti", priceMinor: 1000 }],
    },
  ];
  it("sends the exact subscription body and refreshes", async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(json({ id: "s1" }))
      .mockResolvedValue(json([]));
    vi.stubGlobal("fetch", fn);
    render(
      <SubscriptionsManager
        outletId="o1"
        currency="INR"
        today="2030-01-01"
        customers={[customer()]}
        combos={combos}
        initialSubscriptions={[]}
      />
    );
    fireEvent.click(screen.getByLabelText(/Extra roti/));
    fireEvent.change(screen.getByLabelText("Portions per meal"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "Add subscription" }));
    await waitFor(() => expect(fn).toHaveBeenCalled());
    expect(JSON.parse(fn.mock.calls[0]![1].body)).toEqual({
      kind: "save",
      subscription: {
        customerId: "c1",
        slotKind: "lunch",
        weekdays: [1, 2, 3, 4, 5],
        comboId: "k1",
        addonIds: ["a1"],
        quantity: 2,
        fulfillmentMode: "pickup",
        startDate: "2030-01-01",
        endDate: null,
      },
    });
  });

  it("explains it needs a subscriber and a combo first", () => {
    render(
      <SubscriptionsManager
        outletId="o1"
        currency="INR"
        today="2030-01-01"
        customers={[]}
        combos={[]}
        initialSubscriptions={[]}
      />
    );
    expect(screen.getByText(/Add at least one subscriber and one combo/)).toBeTruthy();
  });
});

describe("subscriber page", () => {
  const view: SubscriberView = {
    outletName: "Home Kitchen",
    currency: "INR",
    firstName: "Meera",
    balanceMinor: "-26000",
    owed: true,
    subscriptions: [
      {
        id: "s1",
        slotKind: "lunch",
        weekdays: [1, 3],
        comboName: "Veg Thali",
        quantity: 2,
        paused: false,
        startDate: "2030-01-01",
        endDate: null,
      },
    ],
    upcoming: [
      {
        subscriptionId: "s1",
        date: "2030-01-02",
        slotKind: "lunch",
        comboName: "Veg Thali",
        quantity: 2,
        state: "booked",
        canChange: true,
      },
      {
        subscriptionId: "s1",
        date: "2030-01-04",
        slotKind: "lunch",
        comboName: "Veg Thali",
        quantity: 2,
        state: "planned",
        canChange: false,
      },
    ],
  };
  const token = "b".repeat(64);

  it("states the balance is owner-recorded and not an invoice, and never shows contact details", () => {
    const { container } = render(<SubscriberPage token={token} initial={view} />);
    expect(screen.getByText(/not an invoice or a payment/)).toBeTruthy();
    expect(screen.getByText(/to be settled with the outlet/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/\+91|Iyer/);
  });

  it("skips a booked meal with the exact request, then reloads; closed meals have no button", async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(json({ skipped: true }))
      .mockResolvedValueOnce(
        json({ ...view, upcoming: [{ ...view.upcoming[0]!, state: "skipped" }] })
      );
    vi.stubGlobal("fetch", fn);
    render(<SubscriberPage token={token} initial={view} />);
    expect(screen.getByText("Booking has closed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Skip lunch on 2030-01-02" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Restore lunch on 2030-01-02" })).toBeTruthy()
    );
    expect(fn.mock.calls[0]![0]).toBe(`/api/public-tiffin/subscriber/${token}`);
    expect(JSON.parse(fn.mock.calls[0]![1].body)).toEqual({
      kind: "skip",
      id: "s1",
      date: "2030-01-02",
      skip: true,
    });
  });

  it("pauses a plan and shows server refusals in an alert", async () => {
    const fn = vi.fn().mockResolvedValueOnce(json({ message: "This meal has closed" }, 422));
    vi.stubGlobal("fetch", fn);
    render(<SubscriberPage token={token} initial={view} />);
    fireEvent.click(screen.getByRole("button", { name: "Pause Veg Thali lunch" }));
    expect((await screen.findByRole("alert")).textContent).toBe("This meal has closed");
    expect(JSON.parse(fn.mock.calls[0]![1].body)).toEqual({
      kind: "pause",
      id: "s1",
      paused: true,
    });
  });
});
