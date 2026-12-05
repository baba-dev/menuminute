// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { JobCardView } from "../src/app/(dashboard)/dashboard/tiffin/job-cards/job-card";
import { ShareLinks } from "../src/app/(dashboard)/dashboard/tiffin/job-cards/share-links";
import { AreasEditor } from "../src/app/(dashboard)/dashboard/tiffin/areas/areas-editor";
import type { JobCard } from "../src/modules/tiffin/job-cards";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const base: JobCard = {
  date: "2030-01-02",
  slotKind: "lunch",
  locked: true,
  cutoffAt: "2030-01-02T04:30:00Z",
  pendingCount: 1,
  meals: 4,
  bookingCount: 2,
  truncated: false,
  prepStale: false,
  prep: {
    combos: [
      { id: "c1", name: "Veg Thali", quantity: 3 },
      { id: "c2", name: "Snack Box", quantity: 1 },
    ],
    dishes: [
      { label: "Dal", quantity: 3 },
      { label: "Roti", quantity: 12 },
    ],
    addons: [{ label: "Extra roti", quantity: 3 }],
  },
  packing: [
    {
      orderNumber: 7,
      customerName: "Asha Rao",
      lines: [
        {
          comboId: "c1",
          name: "Veg Thali",
          quantity: 3,
          summary: "Dal x1, Roti x4",
          addons: ["Extra roti"],
        },
      ],
      fulfillmentMode: "delivery",
      status: "pending",
      pending: true,
      notes: "No onion",
    },
  ],
  route: [
    {
      areaName: "Indiranagar",
      stops: [
        {
          orderNumber: 7,
          customerName: "Asha Rao",
          customerPhone: "+919876543210",
          address: "12 Rose Lane",
          notes: "Ring twice",
          amountDueMinor: "39000",
          paymentStatus: "unpaid",
        },
      ],
    },
    {
      areaName: null,
      stops: [
        {
          orderNumber: 9,
          customerName: "Ben",
          customerPhone: null,
          address: "4 Hill Rd",
          notes: null,
          amountDueMinor: "0",
          paymentStatus: "paid",
        },
      ],
    },
  ],
  routeLocked: false,
  routeRestricted: false,
};
const render_ = (card: JobCard, view: "prep" | "packing" | "route") =>
  render(<JobCardView card={card} view={view} title="Test sheet" currency="INR" />);

describe("job card views", () => {
  it("prep shows combo, dish and add-on totals and the locked/pending banners", () => {
    render_(base, "prep");
    expect(screen.getByText("Veg Thali")).toBeTruthy();
    expect(screen.getByText("12")).toBeTruthy();
    expect(screen.getByText("Extra roti")).toBeTruthy();
    expect(screen.getByText(/has closed/)).toBeTruthy();
    expect(screen.getByRole("status").textContent).toMatch(/1 booking is not yet accepted/);
  });

  it("open booking shows the still-open notice", () => {
    render_({ ...base, locked: false }, "prep");
    expect(screen.getByText(/still open/)).toBeTruthy();
  });

  it("packing lists each order with the booked summary, pending flag and note", () => {
    render_(base, "packing");
    expect(screen.getByText("#7")).toBeTruthy();
    expect(screen.getByText(/Dal x1, Roti x4 each/)).toBeTruthy();
    expect(screen.getByText(/Not yet accepted/)).toBeTruthy();
    expect(screen.getByText(/No onion/)).toBeTruthy();
    expect(screen.getByText("Delivery")).toBeTruthy();
  });

  it("route groups stops by area with a No area group and formats money", () => {
    render_(base, "route");
    expect(screen.getByRole("heading", { name: "Indiranagar" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "No area" })).toBeTruthy();
    expect(screen.getByText("12 Rose Lane")).toBeTruthy();
    expect(screen.getByText("+919876543210")).toBeTruthy();
    expect(screen.getByText("Paid")).toBeTruthy();
    expect(screen.getByText(/390/)).toBeTruthy();
  });

  it("Free outlets see an upsell and no customer contact data on the route view", () => {
    const free = { ...base, route: null, routeLocked: true };
    const { container } = render_(free, "route");
    expect(screen.getByText(/part of the Ordering plan/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/Rose Lane|9876543210/);
  });

  it("a role without order access sees an explanation, not stops", () => {
    const { container } = render_({ ...base, route: null, routeRestricted: true }, "route");
    expect(screen.getByText(/cannot see customer phone numbers/)).toBeTruthy();
    expect(container.textContent).not.toMatch(/Rose Lane/);
  });

  it("warns when dish totals may be stale or the day was truncated", () => {
    render_({ ...base, prepStale: true, truncated: true, bookingCount: 700 }, "prep");
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent);
    expect(alerts.some((t) => /edited after some bookings/.test(t ?? ""))).toBe(true);
    expect(alerts.some((t) => /first 500/.test(t ?? ""))).toBe(true);
  });

  it("empty day says so instead of an empty table", () => {
    render_(
      {
        ...base,
        prep: { combos: [], dishes: [], addons: [] },
        packing: [],
        meals: 0,
        bookingCount: 0,
        pendingCount: 0,
      },
      "prep"
    );
    expect(screen.getByText(/No bookings for this meal yet/)).toBeTruthy();
  });

  it("the print stylesheet hides workspace chrome and prints black on white", () => {
    const css = readFileSync("src/app/(dashboard)/dashboard/tiffin/job-cards/print.css", "utf8");
    expect(css).toMatch(/@media print/);
    expect(css).toMatch(/body:has\(\.tiffin-sheet\) \*\s*\{\s*visibility: hidden/);
    expect(css).toMatch(/\.tiffin-sheet,?[\s\S]*visibility: visible/);
    expect(css).toMatch(/background: #fff/);
    expect(css).toMatch(/color: #000/);
  });
});

describe("areas editor", () => {
  const fetchMock = () => {
    const fn = vi.fn();
    vi.stubGlobal("fetch", fn);
    return fn;
  };
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("adds an area with the exact request body and lists it sorted", async () => {
    const fn = fetchMock();
    fn.mockResolvedValueOnce(ok({ id: "a2", name: "Adyar" }));
    render(<AreasEditor outletId="o1" initialAreas={[{ id: "a1", name: "Zone Z" }]} />);
    fireEvent.change(screen.getByLabelText("New area name"), { target: { value: "Adyar" } });
    fireEvent.click(screen.getByRole("button", { name: "Add area" }));
    await waitFor(() => expect(screen.getByText("Adyar")).toBeTruthy());
    expect(fn).toHaveBeenCalledWith(
      "/api/tiffin/o1/areas",
      expect.objectContaining({ method: "PUT", body: JSON.stringify({ name: "Adyar" }) })
    );
  });

  it("shows a server error in an alert and keeps the list unchanged", async () => {
    const fn = fetchMock();
    fn.mockResolvedValueOnce(
      new Response(JSON.stringify({ message: "Area already exists" }), { status: 422 })
    );
    render(<AreasEditor outletId="o1" initialAreas={[{ id: "a1", name: "Zone Z" }]} />);
    fireEvent.change(screen.getByLabelText("New area name"), { target: { value: "zone z" } });
    fireEvent.click(screen.getByRole("button", { name: "Add area" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("Area already exists");
    expect(screen.getAllByText("Zone Z")).toHaveLength(1);
  });

  it("renames and removes with the right requests", async () => {
    const fn = fetchMock();
    fn.mockResolvedValueOnce(ok({ id: "a1", name: "Zone Y" }));
    fn.mockResolvedValueOnce(ok({ id: "a1", deleted: true }));
    vi.stubGlobal("confirm", () => true);
    render(<AreasEditor outletId="o1" initialAreas={[{ id: "a1", name: "Zone Z" }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Rename Zone Z" }));
    fireEvent.change(screen.getByLabelText("Area name"), { target: { value: "Zone Y" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.getByText("Zone Y")).toBeTruthy());
    expect(fn.mock.calls[0]![1]).toMatchObject({
      method: "PUT",
      body: JSON.stringify({ id: "a1", name: "Zone Y" }),
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove Zone Y" }));
    await waitFor(() => expect(screen.queryByText("Zone Y")).toBeNull());
    expect(fn.mock.calls[1]![1]).toMatchObject({
      method: "DELETE",
      body: JSON.stringify({ id: "a1" }),
    });
    expect(screen.getByText(/No delivery areas yet/)).toBeTruthy();
  });

  it("disables adding at the 50 area limit", () => {
    const many = Array.from({ length: 50 }, (_, i) => ({ id: `a${i}`, name: `Area ${i}` }));
    render(<AreasEditor outletId="o1" initialAreas={many} />);
    expect((screen.getByLabelText("New area name") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/limit of 50/)).toBeTruthy();
  });
});

describe("share links controls", () => {
  const link = {
    id: "l1",
    date: "2030-01-02",
    slot: "lunch",
    view: "route",
    expiresAt: "2030-01-02T14:30:00Z",
    revoked: false,
    expired: false,
  };

  it("creates a link, shows the full URL once with a warning and the exact request", async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ...link, id: "l2", token: "f".repeat(64) }), { status: 201 })
      );
    vi.stubGlobal("fetch", fn);
    render(
      <ShareLinks outletId="o1" date="2030-01-02" slot="lunch" view="route" initialLinks={[]} />
    );
    expect(screen.getByText(/phone numbers and addresses/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create share link" }));
    const input = (await screen.findByLabelText("Share link")) as HTMLInputElement;
    expect(input.value).toMatch(new RegExp(`/j/${"f".repeat(64)}$`));
    expect(screen.getByText(/not shown again/)).toBeTruthy();
    expect(fn).toHaveBeenCalledWith(
      "/api/tiffin/o1/share-links",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ date: "2030-01-02", slot: "lunch", view: "route" }),
      })
    );
  });

  it("revokes a link and removes it from the active list", async () => {
    const fn = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "l1", revoked: true }), { status: 200 })
      );
    vi.stubGlobal("fetch", fn);
    render(
      <ShareLinks outletId="o1" date="2030-01-02" slot="lunch" view="route" initialLinks={[link]} />
    );
    fireEvent.click(screen.getByRole("button", { name: /Revoke route link/ }));
    await waitFor(() => expect(screen.getByText(/No active share links/)).toBeTruthy());
    expect(fn.mock.calls[0]![1]).toMatchObject({
      method: "DELETE",
      body: JSON.stringify({ id: "l1" }),
    });
  });

  it("shows server errors in an alert", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce(
        new Response(JSON.stringify({ message: "Share links need the Ordering plan" }), {
          status: 422,
        })
      )
    );
    render(
      <ShareLinks outletId="o1" date="2030-01-02" slot="lunch" view="prep" initialLinks={[]} />
    );
    fireEvent.click(screen.getByRole("button", { name: "Create share link" }));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Share links need the Ordering plan"
    );
  });
});
