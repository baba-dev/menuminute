"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { PublicWeek as PublicWeekData, SerializedQuotedLine } from "@/modules/tiffin/service";
import { formatDayHeading, formatMinute, formatPublicMinor } from "./public-format";
import "./public-booking.css";

/**
 * Guest booking for the public weekly menu. The server is the only authority on prices, cutoffs,
 * capacity and what the outlet offers: this component sends the selection to the quote route, shows
 * the returned total, and submits it to the book route with a client-generated idempotency key. It
 * never computes a price, and it keeps the guest's name, phone and address in component state only
 * (no URL, storage or log).
 */

type Mode = "pickup" | "delivery";
/**
 * The public week now carries the booking hints (outlet.fulfillmentModes, outlet.deliveryAreas and, per
 * slot, cutoffAt and soldOut). They are hints only: the server re-checks every one on each booking.
 */
export type BookingWeek = PublicWeekData;

type Quote = { totalMinor: string; currency: string; lines: SerializedQuotedLine[] };
type QuoteState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ok"; quote: Quote }
  | { status: "error"; message: string };
type Confirmation = {
  orderId: string;
  trackingToken: string;
  orderNumber: number;
  totalMinor: string;
  currency: string;
  isDuplicate: boolean;
};
type Fail = { message: string; retry: boolean; uncertain?: boolean };

const MEAL_LABEL = { lunch: "Lunch", dinner: "Dinner" } as const;
const SAFE_PART = /^[A-Za-z0-9_-]{1,128}$/;
// Mirrors the E.164 check in src/modules/tiffin/booking.ts (phoneSchema) and the database check; that
// module imports the database layer, so it cannot be shared into the client bundle.
const E164 = /^\+[1-9][0-9]{7,14}$/;
const QUOTE_DEBOUNCE_MS = 350;
const WHOLE = /^(0|[1-9][0-9]*)$/;

/**
 * Normalizes a guest-typed phone to E.164: removes spaces, dashes, dots and parentheses and accepts a
 * leading "+" or "00". A number without a country code is rejected (null) because the outlet's
 * country is not exposed to the page and a national number cannot be resolved safely.
 */
export function normalizeTiffinPhone(input: string): string | null {
  let value = input.replace(/[\s\-().]/g, "");
  if (value.startsWith("00")) value = "+" + value.slice(2);
  return E164.test(value) ? value : null;
}

function parseQuantity(raw: string): number | null {
  const text = raw.trim();
  if (!WHOLE.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : null;
}

export function PublicBooking({ publicMenuId, week }: { publicMenuId: string; week: BookingWeek }) {
  const uid = useId();
  const id = (name: string) => `${uid}-${name}`;
  const { currency } = week.outlet;
  const base = `/api/public-tiffin/${encodeURIComponent(publicMenuId)}`;

  // Open, non-empty slots only; a closed or empty slot is not bookable.
  const slots = useMemo(
    () =>
      week.days.flatMap((day) =>
        (["lunch", "dinner"] as const).flatMap((kind) => {
          const slot = day.slots[kind];
          if (!slot || slot.closed || !slot.open || slot.comboIds.length === 0) return [];
          return [{ key: `${day.localDate}|${kind}`, localDate: day.localDate, kind, slot }];
        })
      ),
    [week]
  );
  const modes = useMemo<Mode[]>(() => {
    const offered = week.outlet.fulfillmentModes;
    const out: Mode[] = [];
    if (offered.includes("pickup")) out.push("pickup");
    if (offered.includes("delivery") && week.outlet.deliveryAreas.length > 0) out.push("delivery");
    return out;
  }, [week]);
  const areas = week.outlet.deliveryAreas;

  const [picked, setPicked] = useState<string | null>(null);
  const [qty, setQty] = useState<Record<string, string>>({});
  const [addons, setAddons] = useState<Record<string, string[]>>({});
  const [mode, setMode] = useState<Mode>(modes[0] ?? "pickup");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [areaId, setAreaId] = useState("");
  const [address, setAddress] = useState("");
  const [dnotes, setDnotes] = useState("");
  const [notes, setNotes] = useState("");
  const [step, setStep] = useState<"edit" | "review" | "done">("edit");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [quoteNonce, setQuoteNonce] = useState(0);
  const [quoteResult, setQuoteResult] = useState<{ key: string; state: QuoteState } | null>(null);
  const [fail, setFail] = useState<Fail | null>(null);
  const [priceNote, setPriceNote] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<Record<string, "sold_out" | "cutoff" | "unavailable">>({});
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState<Confirmation | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const focusRef = useRef<string | null>(null);
  const setFocusId = (target: string) => {
    focusRef.current = target;
  };
  const immediateQuote = useRef(false);
  const submittingRef = useRef(false);
  const keyRef = useRef<{ fingerprint: string; key: string } | null>(null);

  // The clock is read after mount so the server and first client render agree.
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 30_000);
    return () => clearInterval(timer);
  }, []);

  const closedReason = (entry: (typeof slots)[number]) => {
    if (blocked[entry.key] === "unavailable") return "unavailable" as const;
    if (blocked[entry.key] === "sold_out" || entry.slot.soldOut) return "sold out" as const;
    const cutoff = Date.parse(entry.slot.cutoffAt);
    if (
      blocked[entry.key] === "cutoff" ||
      (now !== null && Number.isFinite(cutoff) && now >= cutoff)
    )
      return "closed" as const;
    return null;
  };
  // The guest's own choice wins; otherwise the first meal that can still be booked.
  const selKey =
    picked && slots.some((s) => s.key === picked)
      ? picked
      : (slots.find((s) => !closedReason(s))?.key ?? slots[0]?.key ?? "");
  const selected = slots.find((s) => s.key === selKey) ?? null;
  /** Fixes the current meal once the guest starts choosing, so the default cannot move under them. */
  const pinSlot = () => setPicked((p) => p ?? selKey);
  const combos = useMemo(
    () =>
      selected
        ? selected.slot.comboIds.flatMap((cid) => {
            const combo = Object.hasOwn(week.combos, cid) ? week.combos[cid] : undefined;
            return combo ? [combo] : [];
          })
        : [],
    [selected, week.combos]
  );

  const lines = useMemo(
    () =>
      combos.flatMap((c) => {
        const quantity = parseQuantity(qty[c.id] ?? "");
        if (!quantity) return [];
        const chosen = new Set(addons[c.id] ?? []);
        return [
          {
            comboId: c.id,
            addonIds: c.addons.map((a) => a.id).filter((aid) => chosen.has(aid)),
            quantity,
          },
        ];
      }),
    [combos, qty, addons]
  );
  const linesKey = JSON.stringify(lines);
  const slotKeyForQuote = selected ? `${selected.localDate}|${selected.kind}` : "";

  // Server quote for the current selection. State is set only from the async response, keyed by the
  // request, so a newer selection supersedes an older one and anything else reads as loading.
  const quoteKey = `${slotKeyForQuote}#${linesKey}#${quoteNonce}`;
  const quote: QuoteState =
    !slotKeyForQuote || lines.length === 0
      ? { status: "idle" }
      : quoteResult?.key === quoteKey
        ? quoteResult.state
        : { status: "loading" };
  useEffect(() => {
    const current = JSON.parse(linesKey) as typeof lines;
    if (!slotKeyForQuote || current.length === 0) return;
    const [localDate, slotKind] = slotKeyForQuote.split("|");
    const key = `${slotKeyForQuote}#${linesKey}#${quoteNonce}`;
    const controller = new AbortController();
    const delay = immediateQuote.current ? 0 : QUOTE_DEBOUNCE_MS;
    immediateQuote.current = false;
    const run = async () => {
      let state: QuoteState;
      try {
        const res = await fetch(`${base}/quote`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ localDate, slotKind, lines: current }),
          signal: controller.signal,
        });
        const data = (await res.json().catch(() => null)) as (Quote & { message?: string }) | null;
        state =
          res.ok && data && typeof data.totalMinor === "string"
            ? { status: "ok", quote: data }
            : {
                status: "error",
                message: data?.message ?? "The price could not be calculated. Please try again.",
              };
      } catch {
        state = {
          status: "error",
          message: "Could not reach the server to calculate the price. Check your connection.",
        };
      }
      if (!controller.signal.aborted) setQuoteResult({ key, state });
    };
    // Typing is debounced; a stale response is dropped by the abort and the key check.
    const timer = setTimeout(run, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [base, linesKey, slotKeyForQuote, quoteNonce]);

  /** Re-requests a failed quote straight away (no debounce). */
  function recalculate() {
    immediateQuote.current = true;
    setQuoteNonce((n) => n + 1);
  }

  // Focus requests are queued in a ref by handlers (which also update state) and applied after render.
  useEffect(() => {
    const target = focusRef.current;
    if (!target) return;
    focusRef.current = null;
    document.getElementById(target)?.focus();
  });

  const blockReason = (() => {
    if (!selected) return null;
    switch (closedReason(selected)) {
      case "unavailable":
        return "Online booking is unavailable for this restaurant right now.";
      case "sold out":
        return "This meal is sold out.";
      case "closed":
        return "Booking for this meal has closed.";
      default:
        return null;
    }
  })();

  function resetCart() {
    setQty({});
    setAddons({});
    setErrors({});
    setFail(null);
    setPriceNote(null);
  }

  function validate(): boolean {
    const next: Record<string, string> = {};
    const order: string[] = [];
    const add = (field: string, message: string, target: string) => {
      next[field] = message;
      order.push(target);
    };
    const bad = combos.find(
      (c) => (qty[c.id] ?? "").trim() !== "" && parseQuantity(qty[c.id]!) === null
    );
    if (bad) add("cart", `Enter a whole number for ${bad.name}.`, id(`qty-${bad.id}`));
    else if (lines.length === 0)
      add(
        "cart",
        "Choose at least one item to book.",
        combos[0] ? id(`qty-${combos[0].id}`) : id("slot")
      );
    if (!name.trim()) add("name", "Enter your name.", id("name"));
    if (!normalizeTiffinPhone(phone))
      add(
        "phone",
        "Enter your phone number with the country code, for example +91 98765 43210.",
        id("phone")
      );
    if (mode === "delivery") {
      if (!areaId) add("area", "Choose a delivery area.", id("area"));
      if (!address.trim()) add("address", "Enter the delivery address.", id("address"));
    }
    if (!next["cart"] && quote.status !== "ok") {
      if (quote.status === "error") recalculate();
      add(
        "cart",
        quote.status === "loading"
          ? "The price is still being calculated. Please wait a moment."
          : "The price could not be calculated. We are trying again; press Review booking once the total appears.",
        id(`qty-${lines[0]!.comboId}`)
      );
    }
    setErrors(next);
    if (order.length > 0) {
      setFocusId(order[0]!);
      return false;
    }
    return true;
  }

  function onReview(event: React.FormEvent) {
    event.preventDefault();
    if (blockReason || !selected) return;
    setFail(null);
    if (validate()) setStep("review");
  }

  function buildBody() {
    if (!selected || quote.status !== "ok") return null;
    const phoneE164 = normalizeTiffinPhone(phone);
    if (!phoneE164) return null;
    return {
      localDate: selected.localDate,
      slotKind: selected.kind,
      fulfillmentMode: mode,
      lines,
      quotedTotalMinor: quote.quote.totalMinor,
      customer: { name: name.trim(), phone: phoneE164 },
      ...(mode === "delivery"
        ? {
            delivery: {
              areaId,
              address: address.trim(),
              ...(dnotes.trim() ? { notes: dnotes.trim() } : {}),
            },
          }
        : {}),
      ...(notes.trim() ? { notes: notes.trim() } : {}),
    };
  }

  async function requote(): Promise<Quote | null> {
    if (!selected) return null;
    try {
      const res = await fetch(`${base}/quote`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ localDate: selected.localDate, slotKind: selected.kind, lines }),
      });
      const data = (await res.json().catch(() => null)) as Quote | null;
      return res.ok && data && typeof data.totalMinor === "string" ? data : null;
    } catch {
      return null;
    }
  }

  async function submit() {
    if (submittingRef.current || blockReason) return;
    const body = buildBody();
    if (!body || !selected) return;
    // One key per distinct request: a retry of the same request reuses it, any change gets a new one.
    const fingerprint = JSON.stringify(body);
    if (!keyRef.current || keyRef.current.fingerprint !== fingerprint)
      keyRef.current = { fingerprint, key: crypto.randomUUID() };
    submittingRef.current = true;
    setSubmitting(true);
    setFail(null);
    setPriceNote(null);
    const slotKey = selected.key;
    const sentTotal = body.quotedTotalMinor;
    const failWith = (next: Fail) => {
      setFail(next);
      setFocusId(id("submit-error"));
    };
    try {
      let res: Response;
      try {
        res = await fetch(`${base}/book`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ clientSubmissionKey: keyRef.current.key, ...body }),
        });
      } catch {
        failWith({
          message:
            "Could not reach the server. Your booking may not have been placed. Retry is safe: it will not create a duplicate.",
          retry: true,
          uncertain: true,
        });
        return;
      }
      const data = (await res.json().catch(() => null)) as
        (Partial<Confirmation> & { message?: string; code?: string }) | null;
      if (
        res.ok &&
        data &&
        typeof data.orderId === "string" &&
        typeof data.trackingToken === "string"
      ) {
        setDone(data as Confirmation);
        setStep("done");
        setFocusId(id("done"));
        keyRef.current = null;
        // The guest's contact details are no longer needed on the page.
        setName("");
        setPhone("");
        setAddress("");
        setDnotes("");
        setNotes("");
        return;
      }
      const code = data?.code;
      if (code === "TIFFIN_QUOTE_CHANGED") {
        const fresh = await requote();
        if (fresh) {
          setQuoteResult({ key: quoteKey, state: { status: "ok", quote: fresh } });
          setPriceNote(
            fresh.totalMinor === sentTotal
              ? "The menu changed. Please review your booking and confirm again."
              : `The price changed from ${formatPublicMinor(sentTotal, currency)} to ${formatPublicMinor(fresh.totalMinor, currency)}. Please review and confirm again.`
          );
          setFocusId(id("price-note"));
        } else {
          failWith({
            message: "The price changed and the new total could not be loaded. Please try again.",
            retry: false,
          });
        }
        return;
      }
      if (code === "TIFFIN_SOLD_OUT") {
        setBlocked((b) => ({ ...b, [slotKey]: "sold_out" }));
        setStep("edit");
        failWith({ message: "This meal is sold out.", retry: false });
        return;
      }
      if (code === "TIFFIN_CUTOFF_PASSED") {
        setBlocked((b) => ({ ...b, [slotKey]: "cutoff" }));
        setStep("edit");
        failWith({ message: "Booking for this meal has closed.", retry: false });
        return;
      }
      if (code === "TIFFIN_BOOKING_UNAVAILABLE") {
        setBlocked((b) => ({ ...b, [slotKey]: "unavailable" }));
        setStep("edit");
        failWith({
          message: data?.message ?? "Online booking is unavailable right now.",
          retry: false,
        });
        return;
      }
      if (code === "TIFFIN_KEY_REUSED") {
        keyRef.current = null;
        failWith({
          message:
            "This booking was already submitted with different items. Check your details, then confirm again to place a new booking.",
          retry: false,
        });
        return;
      }
      if (res.status === 422) {
        setStep("edit");
        failWith({
          message: data?.message
            ? `${data.message.replace(/[.\s]+$/, "")}. Please check your details and try again.`
            : "Please check your details and try again.",
          retry: false,
        });
        return;
      }
      if (res.status === 404) {
        failWith({ message: "This menu is no longer available.", retry: false });
        return;
      }
      failWith({
        message: "Something went wrong, and the booking may not have been placed. Please retry.",
        retry: true,
        uncertain: true,
      });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const total = quote.status === "ok" ? quote.quote.totalMinor : null;
  const fieldProps = (field: string, fid: string) => ({
    id: id(fid),
    "aria-invalid": errors[field] ? (true as const) : undefined,
    "aria-describedby": errors[field] ? id(`${fid}-error`) : undefined,
  });
  const fieldError = (field: string, fid: string) =>
    errors[field] ? (
      <p className="tiffin-booking-error" id={id(`${fid}-error`)} role="alert">
        {errors[field]}
      </p>
    ) : null;

  // ── Confirmation ──
  if (step === "done" && done) {
    const link =
      SAFE_PART.test(publicMenuId) &&
      SAFE_PART.test(done.orderId) &&
      /^[A-Za-z0-9_-]{12,128}$/.test(done.trackingToken)
        ? `/m/${publicMenuId}/orders/${done.orderId}?trackingToken=${done.trackingToken}`
        : null;
    return (
      <section className="tiffin-booking" aria-labelledby={id("title")}>
        <h2 id={id("title")}>Book a meal</h2>
        <div className="tiffin-booking-done">
          <h3 id={id("done")} tabIndex={-1}>
            Booking placed
          </h3>
          <p>
            {done.isDuplicate
              ? "This booking had already been placed. Here is your original booking."
              : `Your booking number is ${done.orderNumber}.`}{" "}
            Total {formatPublicMinor(done.totalMinor, done.currency)}.
          </p>
          <p>Payment is arranged with the owner. Nothing has been charged here.</p>
          {link ? (
            <>
              <p>
                <a className="tiffin-booking-link" href={link}>
                  Track your booking
                </a>
              </p>
              <p className="tiffin-booking-hint">
                Save this link. It is the only way to see the status of this booking.
              </p>
            </>
          ) : null}
        </div>
      </section>
    );
  }

  if (modes.length === 0)
    return (
      <section className="tiffin-booking" aria-labelledby={id("title")}>
        <h2 id={id("title")}>Book a meal</h2>
        <p className="tiffin-public-state">Online booking is unavailable for this menu.</p>
      </section>
    );

  if (slots.length === 0)
    return (
      <section className="tiffin-booking" aria-labelledby={id("title")}>
        <h2 id={id("title")}>Book a meal</h2>
        <p className="tiffin-public-state">No meals are open for booking right now.</p>
      </section>
    );

  const sel = selected!;
  const areaName = areas.find((a) => a.id === areaId)?.name;

  return (
    <section className="tiffin-booking" aria-labelledby={id("title")}>
      <h2 id={id("title")}>Book a meal</h2>
      <p className="tiffin-booking-hint">
        Pick a day and meal, then choose what you would like. The price below comes from the
        restaurant&apos;s current menu.
      </p>

      {step === "review" && total !== null ? (
        <section className="tiffin-booking-review" aria-label="Review your booking">
          <h3>Review your booking</h3>
          {priceNote ? (
            <p className="tiffin-booking-error" id={id("price-note")} role="alert" tabIndex={-1}>
              {priceNote}
            </p>
          ) : null}
          <dl className="tiffin-booking-summary">
            <dt>Meal</dt>
            <dd>
              {formatDayHeading(sel.localDate)}, {MEAL_LABEL[sel.kind]}{" "}
              {formatMinute(sel.slot.startMinute)}–{formatMinute(sel.slot.endMinute)}
            </dd>
            <dt>Items</dt>
            <dd>
              <ul>
                {(quote.status === "ok" ? quote.quote.lines : []).map((l) => (
                  <li key={l.comboId}>
                    {l.quantity} x {l.name}
                    {l.addons.length > 0
                      ? ` (${l.addons.map((a) => a.label).join(", ")})`
                      : ""}{" "}
                    {formatPublicMinor(l.lineMinor, currency)}
                  </li>
                ))}
              </ul>
            </dd>
            <dt>Total</dt>
            <dd>
              <strong>{formatPublicMinor(total, currency)}</strong>
            </dd>
            <dt>{mode === "delivery" ? "Delivery" : "Pickup"}</dt>
            <dd>
              {mode === "delivery"
                ? `${areaName ?? ""}, ${address.trim()}`
                : "You collect it from the restaurant."}
            </dd>
            <dt>Contact</dt>
            <dd>
              {name.trim()}, {normalizeTiffinPhone(phone)}
            </dd>
          </dl>
          <p className="tiffin-booking-hint">
            Payment is arranged with the owner. Nothing is charged here.{" "}
            {mode === "delivery"
              ? "Delivery is planned within the meal window shown above; the owner arranges the exact time."
              : "Collect it during the meal window shown above."}
          </p>
          {blockReason ? (
            <p className="tiffin-booking-error" id={id("review-blocked")} role="alert">
              {blockReason}
            </p>
          ) : null}
          {fail ? (
            <p className="tiffin-booking-error" id={id("submit-error")} role="alert" tabIndex={-1}>
              {fail.message}
            </p>
          ) : null}
          <div className="tiffin-booking-actions">
            {fail?.retry ? (
              <button
                type="button"
                onClick={submit}
                disabled={submitting || !!blockReason}
                aria-describedby={blockReason ? id("review-blocked") : undefined}
              >
                Retry
              </button>
            ) : (
              <button
                type="button"
                onClick={submit}
                disabled={submitting || !!blockReason}
                aria-describedby={blockReason ? id("review-blocked") : undefined}
              >
                {submitting
                  ? "Placing booking…"
                  : priceNote
                    ? `Confirm booking at ${formatPublicMinor(total, currency)}`
                    : "Confirm booking"}
              </button>
            )}
            <button
              type="button"
              className="tiffin-booking-secondary"
              onClick={() => {
                setStep("edit");
                setFail(
                  fail?.uncertain
                    ? {
                        message:
                          "If you are not sure your earlier attempt went through, check with the owner before booking again.",
                        retry: false,
                      }
                    : null
                );
              }}
              disabled={submitting}
            >
              Edit
            </button>
          </div>
        </section>
      ) : (
        <form onSubmit={onReview} noValidate>
          <div className="tiffin-booking-field">
            <label htmlFor={id("slot")}>Day and meal</label>
            <select
              id={id("slot")}
              value={selKey}
              onChange={(e) => {
                setPicked(e.target.value);
                resetCart();
              }}
            >
              {slots.map((s) => (
                <option key={s.key} value={s.key}>
                  {formatDayHeading(s.localDate)}, {MEAL_LABEL[s.kind]}{" "}
                  {formatMinute(s.slot.startMinute)}–{formatMinute(s.slot.endMinute)}
                  {closedReason(s)
                    ? ` (${closedReason(s) === "unavailable" ? "closed" : closedReason(s)})`
                    : ""}
                </option>
              ))}
            </select>
          </div>

          <fieldset className="tiffin-booking-fieldset">
            <legend>What would you like?</legend>
            {combos.map((c) => (
              <div key={c.id} className="tiffin-booking-combo">
                <div className="tiffin-public-combo-head">
                  <span className="tiffin-public-combo-name">{c.name}</span>
                  <span className="tiffin-public-price">
                    {formatPublicMinor(c.priceMinor, currency)}
                  </span>
                </div>
                <label htmlFor={id(`qty-${c.id}`)}>{c.name} quantity</label>
                <input
                  id={id(`qty-${c.id}`)}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={qty[c.id] ?? ""}
                  placeholder="0"
                  onChange={(e) => {
                    pinSlot();
                    setQty((q) => ({ ...q, [c.id]: e.target.value }));
                    setFail(null);
                    setPriceNote(null);
                  }}
                />
                {c.addons.length > 0 ? (
                  <div
                    className="tiffin-booking-addons"
                    role="group"
                    aria-label={`${c.name} add-ons`}
                  >
                    {c.addons.map((a) => (
                      <label key={a.id} className="tiffin-booking-check">
                        <input
                          type="checkbox"
                          checked={(addons[c.id] ?? []).includes(a.id)}
                          onChange={(e) => {
                            pinSlot();
                            setAddons((m) => {
                              const set = new Set(m[c.id] ?? []);
                              if (e.target.checked) set.add(a.id);
                              else set.delete(a.id);
                              return { ...m, [c.id]: [...set] };
                            });
                          }}
                        />
                        {a.label} (+{formatPublicMinor(a.priceMinor, currency)} each)
                      </label>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
            {errors["cart"] ? (
              <p className="tiffin-booking-error" id={id("cart-error")} role="alert">
                {errors["cart"]}
              </p>
            ) : null}
          </fieldset>

          <div className="tiffin-booking-quote" role="status" aria-live="polite">
            {quote.status === "loading" ? <span>Updating the price…</span> : null}
            {quote.status === "error" ? (
              <>
                <span>{quote.message}</span>{" "}
                <button type="button" className="tiffin-booking-secondary" onClick={recalculate}>
                  Recalculate
                </button>
              </>
            ) : null}
            {quote.status === "ok" ? (
              <>
                <ul>
                  {quote.quote.lines.map((l) => (
                    <li key={l.comboId}>
                      {l.quantity} x {l.name}
                      {l.addons.length > 0
                        ? ` + ${l.addons.map((a) => a.label).join(", ")}`
                        : ""}{" "}
                      <span className="tiffin-public-price">
                        {formatPublicMinor(l.lineMinor, currency)}
                      </span>
                    </li>
                  ))}
                </ul>
                <p>
                  <span>Total</span>{" "}
                  <strong className="tiffin-public-price">
                    {formatPublicMinor(quote.quote.totalMinor, currency)}
                  </strong>
                </p>
              </>
            ) : null}
          </div>

          {modes.length > 1 ? (
            <fieldset className="tiffin-booking-fieldset">
              <legend>How would you like to get it?</legend>
              {modes.map((m) => (
                <label key={m} className="tiffin-booking-check">
                  <input
                    type="radio"
                    name={id("mode")}
                    value={m}
                    checked={mode === m}
                    onChange={() => {
                      setMode(m);
                      setErrors({});
                    }}
                  />
                  {m === "pickup" ? "Pickup" : "Delivery"}
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="tiffin-booking-hint">
              {modes[0] === "delivery" ? "Delivery" : "Pickup"} only.
            </p>
          )}

          <div className="tiffin-booking-field">
            <label htmlFor={id("name")}>Your name</label>
            <input
              {...fieldProps("name", "name")}
              type="text"
              autoComplete="name"
              maxLength={80}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            {fieldError("name", "name")}
          </div>
          <div className="tiffin-booking-field">
            <label htmlFor={id("phone")}>Phone number</label>
            <input
              {...fieldProps("phone", "phone")}
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              placeholder="+91 98765 43210"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
            <p className="tiffin-booking-hint">
              Include the country code. The owner uses it to reach you.
            </p>
            {fieldError("phone", "phone")}
          </div>

          {mode === "delivery" ? (
            <>
              <div className="tiffin-booking-field">
                <label htmlFor={id("area")}>Delivery area</label>
                <select
                  {...fieldProps("area", "area")}
                  value={areaId}
                  onChange={(e) => setAreaId(e.target.value)}
                >
                  <option value="">Choose an area</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
                {fieldError("area", "area")}
              </div>
              <div className="tiffin-booking-field">
                <label htmlFor={id("address")}>Address</label>
                <textarea
                  {...fieldProps("address", "address")}
                  autoComplete="street-address"
                  rows={3}
                  maxLength={300}
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
                {fieldError("address", "address")}
              </div>
              <div className="tiffin-booking-field">
                <label htmlFor={id("dnotes")}>Delivery notes (optional)</label>
                <input
                  id={id("dnotes")}
                  type="text"
                  maxLength={300}
                  value={dnotes}
                  onChange={(e) => setDnotes(e.target.value)}
                />
              </div>
            </>
          ) : null}

          <div className="tiffin-booking-field">
            <label htmlFor={id("notes")}>Note for the owner (optional)</label>
            <input
              id={id("notes")}
              type="text"
              maxLength={500}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {blockReason ? (
            <p className="tiffin-booking-error" id={id("blocked")} role="status">
              {blockReason}
            </p>
          ) : null}
          {fail ? (
            <p className="tiffin-booking-error" id={id("submit-error")} role="alert" tabIndex={-1}>
              {fail.message}
            </p>
          ) : null}
          <p className="tiffin-booking-hint">
            Payment is arranged with the owner after you book. Nothing is charged here.
          </p>
          <button
            type="submit"
            disabled={!!blockReason}
            aria-describedby={blockReason ? id("blocked") : undefined}
          >
            Review booking
          </button>
        </form>
      )}
    </section>
  );
}
