"use client";

import { useRef, useState } from "react";
import { formatPublicMinor } from "@/components/tiffin/public-format";
import type { TiffinCustomer } from "@/modules/tiffin/customers";
import type { Subscription } from "@/modules/tiffin/subscriptions";

type Combo = {
  id: string;
  name: string;
  priceMinor: number;
  addons: { id: string; label: string; priceMinor: number }[];
};
type Props = {
  outletId: string;
  currency: string;
  today: string;
  customers: TiffinCustomer[];
  combos: Combo[];
  initialSubscriptions: Subscription[];
};
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

async function put(outletId: string, body: unknown) {
  try {
    const response = await fetch(`/api/tiffin/${encodeURIComponent(outletId)}/subscriptions`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok)
      return {
        ok: false as const,
        message:
          typeof data?.["message"] === "string"
            ? data["message"]
            : "Something went wrong. Nothing was changed.",
      };
    return { ok: true as const };
  } catch {
    return { ok: false as const, message: "Could not reach the server. Try again." };
  }
}

/** Standing weekday meals. Prices are read from the live combo each time a meal is booked. */
export function SubscriptionsManager({
  outletId,
  currency,
  today,
  customers,
  combos,
  initialSubscriptions,
}: Props) {
  const active = customers.filter((c) => c.status === "active");
  const [subs, setSubs] = useState(initialSubscriptions);
  const [editing, setEditing] = useState<string | null>(null);
  const [customerId, setCustomerId] = useState(active[0]?.id ?? "");
  const [slotKind, setSlotKind] = useState<"lunch" | "dinner">("lunch");
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [comboId, setComboId] = useState(combos[0]?.id ?? "");
  const [addonIds, setAddonIds] = useState<string[]>([]);
  const [quantity, setQuantity] = useState("1");
  const [mode, setMode] = useState<"pickup" | "delivery">("pickup");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState("");
  const [skipDate, setSkipDate] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const combo = combos.find((c) => c.id === comboId);
  const fail = (message: string) => {
    setError(message);
    queueMicrotask(() => errorRef.current?.focus());
  };
  const refresh = async () => {
    const response = await fetch(`/api/tiffin/${encodeURIComponent(outletId)}/subscriptions`);
    if (response.ok) setSubs((await response.json()) as Subscription[]);
  };
  async function run(body: unknown, confirmText?: string) {
    if (busy || (confirmText && !window.confirm(confirmText))) return false;
    setBusy(true);
    setError(null);
    const result = await put(outletId, body);
    setBusy(false);
    if (!result.ok) {
      fail(result.message);
      return false;
    }
    await refresh();
    return true;
  }
  async function save(event: React.FormEvent) {
    event.preventDefault();
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1)
      return fail("Quantity must be a whole number of at least 1.");
    if (weekdays.length === 0) return fail("Choose at least one weekday.");
    const ok = await run({
      kind: "save",
      subscription: {
        ...(editing ? { id: editing } : {}),
        customerId,
        slotKind,
        weekdays,
        comboId,
        addonIds,
        quantity: qty,
        fulfillmentMode: mode,
        startDate,
        endDate: endDate || null,
      },
    });
    if (ok) setEditing(null);
  }
  function edit(s: Subscription) {
    setEditing(s.id);
    setCustomerId(s.customerId);
    setSlotKind(s.slotKind);
    setWeekdays(s.weekdays);
    setComboId(s.comboId);
    setAddonIds(s.addonIds);
    setQuantity(String(s.quantity));
    setMode(s.fulfillmentMode);
    setStartDate(s.startDate);
    setEndDate(s.endDate ?? "");
  }
  const toggle = <T,>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  return (
    <section aria-labelledby="subs-heading">
      <h2 id="subs-heading">Subscriptions ({subs.filter((s) => s.status === "active").length})</h2>
      <p className="tiffin-hint">
        Meals are booked up to 7 days ahead at the combo’s current price and deducted from the
        subscriber’s balance. A low balance still prepares the meal and is flagged as owed. Changing
        a subscription rebooks its upcoming meals.
      </p>
      {error ? (
        <p ref={errorRef} role="alert" tabIndex={-1} className="tiffin-form-error">
          {error}
        </p>
      ) : null}
      {subs.length === 0 ? (
        <p className="tiffin-empty">No subscriptions yet.</p>
      ) : (
        <ul className="tiffin-list">
          {subs.map((s) => (
            <li key={s.id} className="tiffin-row">
              <span>
                <strong>{s.customerName}</strong> · {s.quantity} × {s.comboName} · {s.slotKind} ·{" "}
                {s.weekdays.map((d) => DAYS[d]).join(", ")} · {s.fulfillmentMode} ·{" "}
                {s.status === "ended" ? "Ended" : s.paused ? "Paused" : "Active"}
                {s.skippedDates && s.skippedDates.length > 0
                  ? ` · skipping ${s.skippedDates.join(", ")}`
                  : ""}
              </span>
              {s.status === "active" ? (
                <>
                  <button
                    type="button"
                    className="tiffin-btn"
                    disabled={busy}
                    onClick={() => edit(s)}
                    aria-label={`Edit subscription for ${s.customerName}`}
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    className="tiffin-btn"
                    disabled={busy}
                    onClick={() =>
                      void run({
                        kind: "set",
                        subscription: { id: s.id, action: s.paused ? "resume" : "pause" },
                      })
                    }
                    aria-label={`${s.paused ? "Resume" : "Pause"} subscription for ${s.customerName}`}
                  >
                    {s.paused ? "Resume" : "Pause"}
                  </button>
                  <button
                    type="button"
                    className="tiffin-btn"
                    disabled={busy}
                    onClick={() =>
                      void run(
                        { kind: "set", subscription: { id: s.id, action: "end" } },
                        "End this subscription? Upcoming meals are cancelled and refunded to the balance."
                      )
                    }
                    aria-label={`End subscription for ${s.customerName}`}
                  >
                    End
                  </button>
                  <label className="tiffin-sr" htmlFor={`skip-${s.id}`}>
                    Date to skip for {s.customerName}
                  </label>
                  <input
                    id={`skip-${s.id}`}
                    type="date"
                    className="tiffin-field"
                    value={skipDate[s.id] ?? ""}
                    onChange={(e) => setSkipDate({ ...skipDate, [s.id]: e.target.value })}
                  />
                  <button
                    type="button"
                    className="tiffin-btn"
                    disabled={busy || !skipDate[s.id]}
                    onClick={() =>
                      void run({
                        kind: "skip",
                        subscription: { id: s.id, date: skipDate[s.id], skip: true },
                      })
                    }
                    aria-label={`Skip the chosen date for ${s.customerName}`}
                  >
                    Skip date
                  </button>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <h3>{editing ? "Edit subscription" : "Add a subscription"}</h3>
      {active.length === 0 || combos.length === 0 ? (
        <p className="tiffin-empty">
          Add at least one subscriber and one combo before creating a subscription.
        </p>
      ) : (
        <form onSubmit={save} className="tiffin-form">
          <label className="tiffin-label" htmlFor="s-customer">
            Subscriber
          </label>
          <select
            id="s-customer"
            className="tiffin-field"
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
          >
            {active.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <label className="tiffin-label" htmlFor="s-slot">
            Meal
          </label>
          <select
            id="s-slot"
            className="tiffin-field"
            value={slotKind}
            onChange={(e) => setSlotKind(e.target.value as "lunch" | "dinner")}
          >
            <option value="lunch">Lunch</option>
            <option value="dinner">Dinner</option>
          </select>
          <fieldset className="tiffin-fieldset">
            <legend>Weekdays</legend>
            {DAYS.map((d, i) => (
              <label key={d} className="tiffin-check">
                <input
                  type="checkbox"
                  checked={weekdays.includes(i)}
                  onChange={() => setWeekdays(toggle(weekdays, i).sort())}
                />{" "}
                {d}
              </label>
            ))}
          </fieldset>
          <label className="tiffin-label" htmlFor="s-combo">
            Combo
          </label>
          <select
            id="s-combo"
            className="tiffin-field"
            value={comboId}
            onChange={(e) => {
              setComboId(e.target.value);
              setAddonIds([]);
            }}
          >
            {combos.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({formatPublicMinor(c.priceMinor, currency)})
              </option>
            ))}
          </select>
          {combo && combo.addons.length > 0 ? (
            <fieldset className="tiffin-fieldset">
              <legend>Add-ons</legend>
              {combo.addons.map((a) => (
                <label key={a.id} className="tiffin-check">
                  <input
                    type="checkbox"
                    checked={addonIds.includes(a.id)}
                    onChange={() => setAddonIds(toggle(addonIds, a.id))}
                  />{" "}
                  {a.label} (+{formatPublicMinor(a.priceMinor, currency)})
                </label>
              ))}
            </fieldset>
          ) : null}
          <label className="tiffin-label" htmlFor="s-qty">
            Portions per meal
          </label>
          <input
            id="s-qty"
            className="tiffin-field"
            inputMode="numeric"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
          <label className="tiffin-label" htmlFor="s-mode">
            How
          </label>
          <select
            id="s-mode"
            className="tiffin-field"
            value={mode}
            onChange={(e) => setMode(e.target.value as "pickup" | "delivery")}
          >
            <option value="pickup">Pickup</option>
            <option value="delivery">Delivery (needs the subscriber’s area and address)</option>
          </select>
          <label className="tiffin-label" htmlFor="s-start">
            Starts
          </label>
          <input
            id="s-start"
            type="date"
            className="tiffin-field"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            required
          />
          <label className="tiffin-label" htmlFor="s-end">
            Ends (optional)
          </label>
          <input
            id="s-end"
            type="date"
            className="tiffin-field"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
          />
          <button type="submit" className="tiffin-btn tiffin-primary" disabled={busy}>
            {editing ? "Save subscription" : "Add subscription"}
          </button>
          {editing ? (
            <button type="button" className="tiffin-btn" onClick={() => setEditing(null)}>
              Cancel
            </button>
          ) : null}
        </form>
      )}
    </section>
  );
}
