// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PublicWeek } from "../src/components/tiffin/public-week";
import {
  PublicBooking,
  normalizeTiffinPhone,
  type BookingWeek,
} from "../src/components/tiffin/public-booking";

const TOKEN = "tok_abc-123";
const PAST = "2020-01-01T00:00:00.000Z";
const FUTURE = "2999-01-01T00:00:00.000Z";

const thali = {
  id: "c1",
  name: "Home thali",
  description: "Cooked fresh at home",
  priceMinor: "12000",
  items: [{ label: "Dal", quantity: 1 }],
  addons: [{ id: "a1", label: "Raita", priceMinor: "2500" }],
};
const snack = { ...thali, id: "c2", name: "Snack box", description: "", addons: [] };

type Over = {
  modes?: string[];
  areas?: { id: string; name: string }[];
  lunch?: Record<string, unknown>;
};
const week = (o: Over = {}): BookingWeek => ({
  outlet: {
    id: "o",
    name: "Asha's Kitchen",
    currency: "INR",
    timezone: "Asia/Kolkata",
    fulfillmentModes: (o.modes ?? ["pickup"]) as ("pickup" | "delivery")[],
    deliveryAreas: o.areas ?? [],
  },
  today: "2026-11-22",
  combos: { c1: thali, c2: snack },
  days: [
    {
      localDate: "2026-11-22",
      weekday: 0,
      slots: {
        lunch: {
          kind: "lunch",
          startMinute: 690,
          endMinute: 870,
          open: true,
          closed: false,
          comboIds: ["c1", "c2"],
          cutoffAt: FUTURE,
          soldOut: false,
          ...o.lunch,
        },
        dinner: {
          kind: "dinner",
          startMinute: 1170,
          endMinute: 1440,
          open: true,
          closed: false,
          comboIds: ["c1"],
          cutoffAt: FUTURE,
          soldOut: false,
        },
      },
    },
  ],
});

const fetchMock = vi.fn();
type Reply = { status: number; body: unknown } | "network";
let quoteTotal = "29000";
let bookReplies: Reply[] = [];
const calls = (suffix: string) =>
  fetchMock.mock.calls.filter(([url]) => String(url).endsWith(suffix));
const bodyOf = (call: unknown[]) => JSON.parse((call[1] as RequestInit).body as string);

beforeEach(() => {
  fetchMock.mockReset();
  quoteTotal = "29000";
  bookReplies = [];
  fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/quote")) {
      const req = JSON.parse(init.body as string);
      return new Response(
        JSON.stringify({
          outletId: "o",
          currency: "INR",
          localDate: req.localDate,
          slotKind: req.slotKind,
          lines: req.lines.map((l: { comboId: string; quantity: number }) => ({
            comboId: l.comboId,
            name: l.comboId === "c1" ? "Home thali" : "Snack box",
            unitMinor: "12000",
            addons: [],
            quantity: l.quantity,
            lineMinor: String(l.quantity * 12000),
          })),
          totalMinor: quoteTotal,
        }),
        { status: 200 }
      );
    }
    const reply = bookReplies.shift();
    if (!reply || reply === "network") throw new TypeError("Failed to fetch");
    return new Response(JSON.stringify(reply.body), { status: reply.status });
  });
  vi.stubGlobal("fetch", fetchMock);
  vi.useFakeTimers({ shouldAdvanceTime: true });
  let n = 0;
  vi.spyOn(crypto, "randomUUID").mockImplementation(
    () =>
      `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` as `${string}-${string}-${string}-${string}-${string}`
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const created = {
  orderId: "ord_1",
  trackingToken: "trk_SECRET_token_value-1",
  orderNumber: 42,
  status: "pending",
  totalMinor: "29000",
  currency: "INR",
  localDate: "2026-11-22",
  slotKind: "lunch",
  fulfillmentMode: "pickup",
  isDuplicate: false,
};

function mount(over: Over = {}) {
  return render(<PublicBooking publicMenuId={TOKEN} week={week(over)} />);
}
const type = (label: RegExp | string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

async function fillCart(qty = "2", addon = true) {
  type(/Home thali quantity/i, qty);
  if (addon) fireEvent.click(screen.getByLabelText(/Raita/));
  await waitFor(() => expect(screen.getByText(/Total/i).parentElement!.textContent).toMatch(/290/));
}
function fillContact(phone = "+91 98765-43210", name = "Priya") {
  type(/^Your name/i, name);
  type(/^Phone/i, phone);
}
async function toReview() {
  fireEvent.click(screen.getByRole("button", { name: /review booking/i }));
  await screen.findByRole("button", { name: /confirm booking/i });
}

describe("phone normalization", () => {
  it("strips separators and requires the country code", () => {
    expect(normalizeTiffinPhone("+91 (98765)-43210")).toBe("+919876543210");
    expect(normalizeTiffinPhone("+44 20.7946 0958")).toBe("+442079460958");
    expect(normalizeTiffinPhone("0091 98765 43210")).toBe("+919876543210");
    expect(normalizeTiffinPhone("98765 43210")).toBeNull();
    expect(normalizeTiffinPhone("+0123456789")).toBeNull();
    expect(normalizeTiffinPhone("+12345")).toBeNull();
    expect(normalizeTiffinPhone("+91 98765 abc")).toBeNull();
    expect(normalizeTiffinPhone("+1234567890123456")).toBeNull();
  });
});

describe("PublicWeek integration", () => {
  it("replaces the old notice with honest booking copy", () => {
    const { container } = render(<PublicWeek week={week()} publicMenuId={TOKEN} />);
    const text = container.textContent!;
    expect(text).not.toContain("Booking opens soon");
    expect(text).toMatch(/payment is arranged with the owner/i);
    expect(screen.getByRole("region", { name: /book a meal/i })).toBeTruthy();
    const lower = text.toLowerCase();
    for (const term of [
      "allergen",
      "vegan",
      "gluten",
      "halal",
      "nut-free",
      "guarantee",
      "in stock",
    ])
      expect(lower).not.toContain(term);
  });
});

describe("selection and quote", () => {
  it("sends the exact quote request and shows only the server total", async () => {
    quoteTotal = "12345";
    mount();
    type(/Home thali quantity/i, "2");
    fireEvent.click(screen.getByLabelText(/Raita/));
    await waitFor(() => expect(calls("/quote").length).toBeGreaterThan(0));
    const last = bodyOf(calls("/quote").at(-1)!);
    expect(last).toEqual({
      localDate: "2026-11-22",
      slotKind: "lunch",
      lines: [{ comboId: "c1", addonIds: ["a1"], quantity: 2 }],
    });
    expect(String(calls("/quote")[0]![0])).toBe(`/api/public-tiffin/${TOKEN}/quote`);
    await waitFor(() =>
      expect(screen.getByText(/Total/).parentElement!.textContent).toContain("123.45")
    );
  });

  it("has no hidden quantity cap and rejects non-integers", async () => {
    mount();
    type(/Home thali quantity/i, "250");
    await waitFor(() => expect(bodyOf(calls("/quote").at(-1)!).lines[0].quantity).toBe(250));
    type(/Home thali quantity/i, "2.5");
    fillContact();
    fireEvent.click(screen.getByRole("button", { name: /review booking/i }));
    const alert = await screen.findAllByRole("alert");
    expect(alert.map((a) => a.textContent).join(" ")).toMatch(/whole number/i);
    expect(calls("/book")).toHaveLength(0);
  });

  it("offers only open meals and never dine in", () => {
    mount({ modes: ["pickup", "delivery"], areas: [{ id: "ar1", name: "Indiranagar" }] });
    const options = within(screen.getByLabelText(/day and meal/i)).getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(screen.queryByLabelText(/dine/i)).toBeNull();
    expect(screen.getByRole("radio", { name: /pickup/i })).toBeTruthy();
    expect(screen.getByRole("radio", { name: /delivery/i })).toBeTruthy();
  });

  it("offers only the modes the outlet has", () => {
    mount({ modes: ["pickup"] });
    expect(screen.queryByRole("radio", { name: /delivery/i })).toBeNull();
  });

  it("offers Delivery from a server-shaped week (areas, modes, cutoff, soldOut present)", () => {
    const w = week({ modes: ["pickup", "delivery"], areas: [{ id: "ar1", name: "Sector 5" }] });
    w.days[0]!.slots.lunch = { ...w.days[0]!.slots.lunch!, soldOut: false };
    render(<PublicWeek week={w} publicMenuId={TOKEN} />);
    expect(screen.getByRole("radio", { name: /delivery/i })).toBeTruthy();
  });

  it("does not offer delivery without delivery areas", () => {
    mount({ modes: ["pickup", "delivery"], areas: [] });
    expect(screen.queryByRole("radio", { name: /delivery/i })).toBeNull();
  });
});

describe("validation and accessibility", () => {
  it("requires a name and a phone with country code and moves focus to the first error", async () => {
    mount();
    await fillCart("1", false);
    fillContact("98765 43210", "");
    fireEvent.click(screen.getByRole("button", { name: /review booking/i }));
    const name = screen.getByLabelText(/^Your name/i);
    await waitFor(() => expect(document.activeElement).toBe(name));
    expect(name.getAttribute("aria-invalid")).toBe("true");
    const phone = screen.getByLabelText(/^Phone/i);
    expect(phone.getAttribute("aria-invalid")).toBe("true");
    const alerts = screen.getAllByRole("alert").map((a) => a.textContent);
    expect(alerts.join(" ")).toMatch(/enter your name/i);
    expect(alerts.join(" ")).toMatch(/country code/i);
    expect(phone.getAttribute("aria-describedby")).toBeTruthy();
    expect(calls("/book")).toHaveLength(0);
    // fixing the name moves the next error focus to the phone
    type(/^Your name/i, "Priya");
    fireEvent.click(screen.getByRole("button", { name: /review booking/i }));
    await waitFor(() => expect(document.activeElement).toBe(phone));
  });

  it("asks for at least one item", async () => {
    mount();
    fillContact();
    fireEvent.click(screen.getByRole("button", { name: /review booking/i }));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("alert")
          .map((a) => a.textContent)
          .join(" ")
      ).toMatch(/choose at least one/i)
    );
    expect(document.activeElement).toBe(screen.getByLabelText(/Home thali quantity/i));
  });

  it("requires an area and an address for delivery and sends them", async () => {
    mount({ modes: ["pickup", "delivery"], areas: [{ id: "ar1", name: "Indiranagar" }] });
    await fillCart();
    fireEvent.click(screen.getByRole("radio", { name: /delivery/i }));
    fillContact();
    fireEvent.click(screen.getByRole("button", { name: /review booking/i }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText(/delivery area/i))
    );
    expect(
      screen
        .getAllByRole("alert")
        .map((a) => a.textContent)
        .join(" ")
    ).toMatch(/address/i);
    expect(calls("/book")).toHaveLength(0);
    type(/delivery area/i, "ar1");
    type(/^Address/i, "12 Main Road");
    type(/delivery notes/i, "Ring twice");
    bookReplies = [{ status: 201, body: { ...created, fulfillmentMode: "delivery" } }];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    await screen.findByText(/booking placed/i);
    expect(bodyOf(calls("/book")[0]!)).toEqual({
      clientSubmissionKey: "00000000-0000-4000-8000-000000000001",
      localDate: "2026-11-22",
      slotKind: "lunch",
      fulfillmentMode: "delivery",
      lines: [{ comboId: "c1", addonIds: ["a1"], quantity: 2 }],
      quotedTotalMinor: "29000",
      customer: { name: "Priya", phone: "+919876543210" },
      delivery: { areaId: "ar1", address: "12 Main Road", notes: "Ring twice" },
    });
  });
});

describe("submit", () => {
  it("posts the exact booking body, then shows the tracking link only as a link", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = [{ status: 201, body: created }];
    await toReview();
    expect(screen.getByRole("region", { name: /review/i }).textContent).toMatch(/290\.00/);
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    const heading = await screen.findByRole("heading", { name: /booking placed/i });
    expect(document.activeElement).toBe(heading);
    expect(String(calls("/book")[0]![0])).toBe(`/api/public-tiffin/${TOKEN}/book`);
    expect(bodyOf(calls("/book")[0]!)).toEqual({
      clientSubmissionKey: "00000000-0000-4000-8000-000000000001",
      localDate: "2026-11-22",
      slotKind: "lunch",
      fulfillmentMode: "pickup",
      lines: [{ comboId: "c1", addonIds: ["a1"], quantity: 2 }],
      quotedTotalMinor: "29000",
      customer: { name: "Priya", phone: "+919876543210" },
    });
    const link = screen.getByRole("link", { name: /track your booking/i });
    expect(link.getAttribute("href")).toBe(
      `/m/${TOKEN}/orders/ord_1?trackingToken=trk_SECRET_token_value-1`
    );
    expect(document.body.textContent).not.toContain("trk_SECRET_token_value-1");
    expect(document.body.textContent).toMatch(/payment is arranged with the owner/i);
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("never puts the name, phone or address in a URL", async () => {
    mount({ modes: ["pickup", "delivery"], areas: [{ id: "ar1", name: "Indiranagar" }] });
    await fillCart();
    fillContact("+919876543210", "Priya Sharma");
    bookReplies = [{ status: 201, body: created }];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    await screen.findByText(/booking placed/i);
    for (const [url] of fetchMock.mock.calls) {
      expect(String(url)).not.toMatch(/Priya|9876543210|\?/);
    }
  });

  it("reuses the same key when a network failure is retried unchanged", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = ["network", { status: 201, body: created }];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/could not reach/i);
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await screen.findByText(/booking placed/i);
    const [first, second] = calls("/book").map(bodyOf);
    expect(second).toEqual(first);
    expect(first.clientSubmissionKey).toBe("00000000-0000-4000-8000-000000000001");
  });

  it("generates a new key when the cart changed after a failed attempt", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = ["network", { status: 201, body: created }];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: /edit/i }));
    type(/Home thali quantity/i, "3");
    await waitFor(() => expect(bodyOf(calls("/quote").at(-1)!).lines[0].quantity).toBe(3));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /review booking/i })).toBeTruthy()
    );
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    await screen.findByText(/booking placed/i);
    const [first, second] = calls("/book").map(bodyOf);
    expect(second.clientSubmissionKey).not.toBe(first.clientSubmissionKey);
    expect(second.lines[0].quantity).toBe(3);
  });

  it("on a price change shows the new total, requires re-confirmation and does not resubmit silently", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = [
      {
        status: 409,
        body: {
          message: "The menu changed; please review your booking",
          code: "TIFFIN_QUOTE_CHANGED",
        },
      },
      { status: 201, body: { ...created, totalMinor: "31000" } },
    ];
    await toReview();
    quoteTotal = "31000";
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/price changed/i);
    expect(alert.textContent).toContain("290.00");
    expect(alert.textContent).toContain("310.00");
    await waitFor(() =>
      expect(screen.getByRole("region", { name: /review/i }).textContent).toContain("310.00")
    );
    // exactly one booking attempt so far
    expect(calls("/book")).toHaveLength(1);
    const confirm = await screen.findByRole("button", { name: /confirm booking at/i });
    fireEvent.click(confirm);
    await screen.findByText(/booking placed/i);
    expect(calls("/book")).toHaveLength(2);
    const [first, second] = calls("/book").map(bodyOf);
    expect(first.quotedTotalMinor).toBe("29000");
    expect(second.quotedTotalMinor).toBe("31000");
    expect(second.clientSubmissionKey).not.toBe(first.clientSubmissionKey);
  });

  it("explains a sold-out response and blocks that meal", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = [
      { status: 409, body: { message: "This meal is sold out", code: "TIFFIN_SOLD_OUT" } },
    ];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("alert")
          .map((a) => a.textContent)
          .join(" ")
      ).toMatch(/sold out/i)
    );
  });

  it("explains a cutoff response", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = [{ status: 409, body: { message: "closed", code: "TIFFIN_CUTOFF_PASSED" } }];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    await waitFor(() =>
      expect(
        screen
          .getAllByRole("alert")
          .map((a) => a.textContent)
          .join(" ")
      ).toMatch(/closed/i)
    );
  });

  it("shows booking unavailable without a retry button", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = [
      {
        status: 409,
        body: {
          message: "This restaurant is not taking new online orders right now.",
          code: "TIFFIN_BOOKING_UNAVAILABLE",
        },
      },
    ];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/not taking new online orders/i);
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it("offers a retry with the same key for a retryable server error", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = [
      {
        status: 409,
        body: { message: "Bookings are busy right now. Please try again.", code: "TIFFIN_RETRY" },
      },
      { status: 201, body: created },
    ];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    await screen.findByText(/booking placed/i);
    const [a, b] = calls("/book").map(bodyOf);
    expect(b.clientSubmissionKey).toBe(a.clientSubmissionKey);
  });

  it("handles a reused key without resubmitting", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = [{ status: 409, body: { message: "x", code: "TIFFIN_KEY_REUSED" } }];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/already submitted|different items/i);
    expect(calls("/book")).toHaveLength(1);
  });

  it("ignores a second confirm click while a booking is in flight", async () => {
    mount();
    await fillCart();
    fillContact();
    let release!: () => void;
    fetchMock.mockReset();
    fetchMock.mockImplementation(async (url: string) => {
      if (String(url).endsWith("/quote"))
        return new Response(
          JSON.stringify({
            lines: [],
            totalMinor: "29000",
            currency: "INR",
            outletId: "o",
            localDate: "2026-11-22",
            slotKind: "lunch",
          }),
          { status: 200 }
        );
      await new Promise<void>((r) => (release = r));
      return new Response(JSON.stringify(created), { status: 201 });
    });
    await toReview();
    const button = screen.getByRole("button", { name: /confirm booking/i });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(calls("/book")).toHaveLength(1));
    release();
    await screen.findByText(/booking placed/i);
    expect(calls("/book")).toHaveLength(1);
  });
});

describe("closed states", () => {
  it("disables submission with an explanation when the cutoff has passed", async () => {
    mount({ lunch: { cutoffAt: PAST } });
    fireEvent.change(screen.getByLabelText(/day and meal/i), {
      target: { value: "2026-11-22|lunch" },
    });
    const button = screen.getByRole("button", { name: /review booking/i }) as HTMLButtonElement;
    await waitFor(() => expect(button.disabled).toBe(true));
    const why = document.getElementById(button.getAttribute("aria-describedby")!)!;
    expect(why.textContent).toMatch(/booking for this meal has closed/i);
  });

  it("disables submission with an explanation when the meal is sold out", async () => {
    mount({ lunch: { soldOut: true } });
    fireEvent.change(screen.getByLabelText(/day and meal/i), {
      target: { value: "2026-11-22|lunch" },
    });
    const button = screen.getByRole("button", { name: /review booking/i }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    const why = document.getElementById(button.getAttribute("aria-describedby")!)!;
    expect(why.textContent).toMatch(/sold out/i);
    // another meal stays bookable
    fireEvent.change(screen.getByLabelText(/day and meal/i), {
      target: { value: "2026-11-22|dinner" },
    });
    expect(
      (screen.getByRole("button", { name: /review booking/i }) as HTMLButtonElement).disabled
    ).toBe(false);
  });

  it("says so when nothing is open for booking", () => {
    const w = week();
    w.days[0]!.slots.lunch!.open = false;
    w.days[0]!.slots.dinner!.closed = true;
    render(<PublicBooking publicMenuId={TOKEN} week={w} />);
    expect(screen.getByText(/no meals are open for booking/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /review booking/i })).toBeNull();
  });
});

describe("hardening round", () => {
  it("shows an unavailable message and no form when the outlet offers no bookable mode", () => {
    mount({ modes: [] });
    expect(screen.getByText(/online booking is unavailable for this menu/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /review booking/i })).toBeNull();
    cleanup();
    // dine in only is not a booking mode, and delivery without areas is not offered
    mount({ modes: ["delivery"], areas: [] });
    expect(screen.getByText(/online booking is unavailable for this menu/i)).toBeTruthy();
  });

  it("debounces quote requests while typing", async () => {
    mount();
    type(/Home thali quantity/i, "1");
    type(/Home thali quantity/i, "12");
    type(/Home thali quantity/i, "120");
    expect(calls("/quote")).toHaveLength(0);
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    await waitFor(() => expect(calls("/quote")).toHaveLength(1));
    expect(bodyOf(calls("/quote")[0]!).lines[0].quantity).toBe(120);
  });

  it("lets a failed quote be requested again with Recalculate and with Review", async () => {
    let fail = 2;
    const original = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
      if (String(url).endsWith("/quote") && fail-- > 0)
        return new Response(JSON.stringify({ message: "Too many requests" }), { status: 429 });
      return original(url, init);
    });
    mount();
    type(/Home thali quantity/i, "2");
    fillContact();
    const recalc = await screen.findByRole("button", { name: /recalculate/i });
    expect(calls("/quote")).toHaveLength(1);
    fireEvent.click(recalc);
    await waitFor(() => expect(calls("/quote")).toHaveLength(2));
    // second attempt also failed (fail counter): Review re-fetches instead of only complaining
    await screen.findByRole("button", { name: /recalculate/i });
    fireEvent.click(screen.getByRole("button", { name: /review booking/i }));
    await waitFor(() => expect(calls("/quote")).toHaveLength(3));
    await waitFor(() =>
      expect(screen.getByText(/Total/).parentElement!.textContent).toMatch(/290/)
    );
  });

  it("shows the block reason in the review step and disables Confirm and Retry", async () => {
    mount({ lunch: { cutoffAt: new Date(Date.now() + 60_000).toISOString() } });
    await fillCart();
    fillContact();
    bookReplies = ["network"];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    const retry = (await screen.findByRole("button", {
      name: /retry/i,
    })) as HTMLButtonElement;
    expect(retry.disabled).toBe(false);
    await act(async () => {
      vi.advanceTimersByTime(95_000);
    });
    const review = screen.getByRole("region", { name: /review/i });
    const alerts = within(review).getAllByRole("alert");
    const why = alerts.find((a) => /closed/i.test(a.textContent ?? ""))!;
    expect(why).toBeTruthy();
    const nowRetry = within(review).getByRole("button", { name: /retry/i }) as HTMLButtonElement;
    expect(nowRetry.disabled).toBe(true);
    expect(nowRetry.getAttribute("aria-describedby")).toContain(why.id);
  });

  it("defaults to the first bookable meal and labels sold out and closed meals", async () => {
    const w = week({ lunch: { soldOut: true } });
    w.days.push({
      ...w.days[0]!,
      localDate: "2026-11-23",
      weekday: 1,
      slots: {
        lunch: { ...w.days[0]!.slots.lunch!, soldOut: false, cutoffAt: PAST },
        dinner: { ...w.days[0]!.slots.dinner! },
      },
    });
    render(<PublicBooking publicMenuId={TOKEN} week={w} />);
    const select = screen.getByLabelText(/day and meal/i) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe("2026-11-22|dinner"));
    const labels = within(select)
      .getAllByRole("option")
      .map((o) => o.textContent);
    expect(labels[0]).toMatch(/\(sold out\)/);
    expect(labels.find((l) => /23 November, Lunch/.test(l!))).toMatch(/\(closed\)/);
  });

  it("does not double the full stop in a 422 message", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = [{ status: 422, body: { message: "Check the booking details." } }];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).not.toContain("..");
    expect(alert.textContent).toMatch(/check the booking details\. please/i);
  });

  it("cautions the guest to check with the owner when they edit after an unreachable server", async () => {
    mount();
    await fillCart();
    fillContact();
    bookReplies = ["network"];
    await toReview();
    fireEvent.click(screen.getByRole("button", { name: /confirm booking/i }));
    await screen.findByRole("button", { name: /retry/i });
    fireEvent.click(screen.getByRole("button", { name: /^edit$/i }));
    expect(screen.getByRole("alert").textContent).toMatch(
      /check with the owner before booking again/i
    );
  });
});
