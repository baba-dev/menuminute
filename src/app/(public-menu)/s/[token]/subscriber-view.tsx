"use client";

import { useRef, useState } from "react";
import { formatPublicMinor } from "@/components/tiffin/public-format";
import type { SubscriberView } from "@/modules/tiffin/subscriptions";

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The subscriber's own meals. Skips and pauses are allowed until each meal's cutoff, enforced by the server. */
export function SubscriberPage({ token, initial }: { token: string; initial: SubscriberView }) {
  const [view, setView] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  async function act(body: Record<string, unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/public-tiffin/subscriber/${token}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json().catch(() => null)) as { message?: string } | null;
      if (!response.ok) {
        setError(data?.message ?? "That did not work. Nothing was changed.");
        queueMicrotask(() => errorRef.current?.focus());
      } else {
        const fresh = await fetch(`/api/public-tiffin/subscriber/${token}`);
        if (fresh.ok) setView((await fresh.json()) as SubscriberView);
      }
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
      queueMicrotask(() => errorRef.current?.focus());
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h1>Hello {view.firstName}</h1>
      <p className="tiffin-muted">
        Your meals from {view.outletName}. You can skip a meal or pause until its booking cutoff.
        Your balance is what {view.outletName} has recorded; it is not an invoice or a payment.
      </p>
      <p role="status" className={view.owed ? "tiffin-notice" : "tiffin-hint"}>
        Balance recorded: {formatPublicMinor(view.balanceMinor, view.currency)}
        {view.owed ? " (to be settled with the outlet)" : ""}
      </p>
      {error ? (
        <p ref={errorRef} role="alert" tabIndex={-1} className="tiffin-form-error">
          {error}
        </p>
      ) : null}
      <h2>Your plans</h2>
      {view.subscriptions.length === 0 ? (
        <p className="tiffin-empty">You have no active plans.</p>
      ) : (
        <ul className="tiffin-list">
          {view.subscriptions.map((s) => (
            <li key={s.id} className="tiffin-row">
              <span>
                {s.quantity} × {s.comboName} · {s.slotKind} ·{" "}
                {s.weekdays.map((d) => DAYS[d]).join(", ")}
                {s.paused ? " · Paused" : ""}
              </span>
              <button
                type="button"
                className="tiffin-btn"
                disabled={busy}
                onClick={() => void act({ kind: "pause", id: s.id, paused: !s.paused })}
                aria-label={`${s.paused ? "Resume" : "Pause"} ${s.comboName} ${s.slotKind}`}
              >
                {s.paused ? "Resume" : "Pause"}
              </button>
            </li>
          ))}
        </ul>
      )}
      <h2>Coming up</h2>
      {view.upcoming.length === 0 ? (
        <p className="tiffin-empty">No meals in the next two weeks.</p>
      ) : (
        <ul className="tiffin-list">
          {view.upcoming.map((u) => (
            <li key={`${u.subscriptionId}-${u.date}`} className="tiffin-row">
              <span>
                {u.date} · {u.slotKind} · {u.quantity} × {u.comboName} ·{" "}
                {u.state === "booked"
                  ? "Booked"
                  : u.state === "skipped"
                    ? "Skipped"
                    : u.state === "paused"
                      ? "Paused"
                      : "Planned"}
              </span>
              {u.state === "paused" ? null : u.canChange ? (
                <button
                  type="button"
                  className="tiffin-btn"
                  disabled={busy}
                  onClick={() =>
                    void act({
                      kind: "skip",
                      id: u.subscriptionId,
                      date: u.date,
                      skip: u.state !== "skipped",
                    })
                  }
                  aria-label={`${u.state === "skipped" ? "Restore" : "Skip"} ${u.slotKind} on ${u.date}`}
                >
                  {u.state === "skipped" ? "Restore" : "Skip"}
                </button>
              ) : (
                <span className="tiffin-hint">Booking has closed</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
