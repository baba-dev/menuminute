"use client";

import { useRef, useState } from "react";
import { formatPublicMinor } from "@/components/tiffin/public-format";
import { toMinorUnits } from "@/components/tiffin/money-input";
import type { Ledger, TiffinCustomer } from "@/modules/tiffin/customers";

type Area = { id: string; name: string };
type Props = {
  outletId: string;
  currency: string;
  areas: Area[];
  initialCustomers: TiffinCustomer[];
};
type Result<T> = { ok: true; data: T } | { ok: false; message: string };

async function call<T>(outletId: string, body: unknown): Promise<Result<T>> {
  try {
    const response = await fetch(`/api/tiffin/${encodeURIComponent(outletId)}/customers`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok)
      return {
        ok: false,
        message:
          typeof data?.["message"] === "string"
            ? data["message"]
            : "Something went wrong. Nothing was changed.",
      };
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, message: "Could not reach the server. Try again." };
  }
}
async function loadLedger(outletId: string, customerId: string): Promise<Result<Ledger>> {
  try {
    const response = await fetch(
      `/api/tiffin/${encodeURIComponent(outletId)}/customers?ledgerFor=${encodeURIComponent(customerId)}`
    );
    if (!response.ok) return { ok: false, message: "Could not load the ledger." };
    return { ok: true, data: (await response.json()) as Ledger };
  } catch {
    return { ok: false, message: "Could not reach the server. Try again." };
  }
}

const REASONS = [
  ["upi", "UPI"],
  ["cash", "Cash"],
  ["bank", "Bank transfer"],
  ["other_payment", "Other payment"],
] as const;
const blank = { id: "", name: "", phone: "", areaId: "", address: "", notes: "" };

/** Owner-managed subscribers and their prepaid balance. The ledger is a record you keep, not an invoice. */
export function CustomersManager({ outletId, currency, areas, initialCustomers }: Props) {
  const [customers, setCustomers] = useState(initialCustomers);
  const [form, setForm] = useState(blank);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [link, setLink] = useState<{ id: string; url: string } | null>(null);
  const [ledger, setLedger] = useState<{ customer: TiffinCustomer; data: Ledger } | null>(null);
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState<(typeof REASONS)[number][0]>("upi");
  const errorRef = useRef<HTMLParagraphElement>(null);
  const fail = (message: string) => {
    setError(message);
    queueMicrotask(() => errorRef.current?.focus());
  };
  const refresh = async () => {
    const response = await fetch(`/api/tiffin/${encodeURIComponent(outletId)}/customers`);
    if (response.ok) setCustomers((await response.json()) as TiffinCustomer[]);
  };

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await call(outletId, {
      kind: "save",
      customer: {
        ...(form.id ? { id: form.id } : {}),
        name: form.name,
        phone: form.phone.replace(/[\s()-]/g, ""),
        areaId: form.areaId || null,
        address: form.address,
        notes: form.notes,
      },
    });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    setForm(blank);
    setOpen(false);
    await refresh();
  }
  async function command(body: unknown, confirmText?: string) {
    if (busy || (confirmText && !window.confirm(confirmText))) return null;
    setBusy(true);
    setError(null);
    const result = await call<Record<string, unknown>>(outletId, body);
    setBusy(false);
    if (!result.ok) {
      fail(result.message);
      return null;
    }
    await refresh();
    return result.data;
  }
  async function issue(customer: TiffinCustomer) {
    const data = await command(
      { kind: "linkIssue", customer: { id: customer.id } },
      customer.hasLink ? "Issue a new link? The old link will stop working." : undefined
    );
    if (data && typeof data["token"] === "string")
      setLink({ id: customer.id, url: `${window.location.origin}/s/${data["token"]}` });
  }
  async function openLedger(customer: TiffinCustomer) {
    setError(null);
    const result = await loadLedger(outletId, customer.id);
    if (!result.ok) return fail(result.message);
    setLedger({ customer, data: result.data });
  }
  async function topUp(event: React.FormEvent) {
    event.preventDefault();
    if (!ledger || busy) return;
    const minor = toMinorUnits(amount, currency);
    if (!minor) return fail("Enter an amount like 1500 or 1500.50.");
    const data = await command({
      kind: "ledgerAdd",
      entry: {
        customerId: ledger.customer.id,
        kind: "top_up",
        amountMinor: minor,
        reasonCode: reason,
        idempotencyKey: crypto.randomUUID(),
      },
    });
    if (data) {
      setAmount("");
      await openLedger(ledger.customer);
    }
  }
  async function reverse(entryId: string) {
    if (!ledger) return;
    const data = await command(
      {
        kind: "ledgerAdd",
        entry: {
          customerId: ledger.customer.id,
          kind: "reversal",
          reversesEntryId: entryId,
          reasonCode: "correction",
          idempotencyKey: crypto.randomUUID(),
        },
      },
      "Reverse this entry? A reversal is added; nothing is deleted."
    );
    if (data) await openLedger(ledger.customer);
  }

  const owing = customers.filter((c) => c.status !== "erased" && BigInt(c.balanceMinor) < 0n);
  return (
    <section aria-labelledby="customers-heading">
      <h2 id="customers-heading">Subscribers ({customers.length})</h2>
      <p className="tiffin-hint">
        The balance is a record you keep of money received outside the app. It is not an invoice, a
        tax document or a payment, and a low balance never stops a meal.
      </p>
      {error ? (
        <p ref={errorRef} role="alert" tabIndex={-1} className="tiffin-form-error">
          {error}
        </p>
      ) : null}
      {owing.length > 0 ? (
        <p className="tiffin-notice" role="status">
          {owing.length} subscriber{owing.length === 1 ? " owes" : "s owe"} a balance:{" "}
          {owing
            .map((c) => `${c.name} (${formatPublicMinor(c.balanceMinor, currency)})`)
            .join(", ")}
        </p>
      ) : null}
      {customers.length === 0 ? (
        <p className="tiffin-empty">No subscribers yet. Add the first one below.</p>
      ) : (
        <ul className="tiffin-list">
          {customers.map((c) => (
            <li key={c.id} className="tiffin-row">
              <span>
                <strong>{c.name}</strong> · {c.phone} ·{" "}
                {c.status === "archived" ? "Archived · " : ""}
                Balance {formatPublicMinor(c.balanceMinor, currency)}
              </span>
              <button
                type="button"
                className="tiffin-btn"
                disabled={busy}
                onClick={() => void openLedger(c)}
                aria-label={`Open ledger for ${c.name}`}
              >
                Ledger
              </button>
              <button
                type="button"
                className="tiffin-btn"
                disabled={busy}
                onClick={() => {
                  setForm({
                    id: c.id,
                    name: c.name,
                    phone: c.phone ?? "",
                    areaId: c.areaId ?? "",
                    address: c.address ?? "",
                    notes: c.notes ?? "",
                  });
                  setOpen(true);
                }}
                aria-label={`Edit ${c.name}`}
              >
                Edit
              </button>
              {c.status === "active" ? (
                <button
                  type="button"
                  className="tiffin-btn"
                  disabled={busy}
                  onClick={() => void issue(c)}
                  aria-label={`${c.hasLink ? "Replace" : "Create"} private link for ${c.name}`}
                >
                  {c.hasLink ? "New link" : "Private link"}
                </button>
              ) : null}
              {c.hasLink ? (
                <button
                  type="button"
                  className="tiffin-btn"
                  disabled={busy}
                  onClick={() =>
                    void command(
                      { kind: "linkRevoke", customer: { id: c.id } },
                      "Revoke this link?"
                    )
                  }
                  aria-label={`Revoke private link for ${c.name}`}
                >
                  Revoke link
                </button>
              ) : null}
              <button
                type="button"
                className="tiffin-btn"
                disabled={busy}
                onClick={() =>
                  void command({
                    kind: "archive",
                    customer: { id: c.id, archived: c.status === "active" },
                  })
                }
                aria-label={`${c.status === "active" ? "Archive" : "Restore"} ${c.name}`}
              >
                {c.status === "active" ? "Archive" : "Restore"}
              </button>
              <button
                type="button"
                className="tiffin-btn"
                disabled={busy}
                onClick={() =>
                  void command(
                    { kind: "erase", customer: { id: c.id } },
                    `Erase ${c.name}'s name, phone and address permanently? The ledger amounts stay.`
                  )
                }
                aria-label={`Erase ${c.name}`}
              >
                Erase
              </button>
            </li>
          ))}
        </ul>
      )}
      {link ? (
        <div role="status">
          <p>
            Private link for {customers.find((c) => c.id === link.id)?.name ?? "this subscriber"}.
            Copy it now; for safety it is not shown again.
          </p>
          <input readOnly aria-label="Private link" className="tiffin-field" value={link.url} />
        </div>
      ) : null}

      {ledger ? (
        <section aria-labelledby="ledger-heading">
          <h3 id="ledger-heading">
            Ledger: {ledger.customer.name} · {formatPublicMinor(ledger.data.balanceMinor, currency)}
          </h3>
          <form onSubmit={topUp} className="tiffin-form">
            <label className="tiffin-label" htmlFor="topup-amount">
              Payment received ({currency})
            </label>
            <input
              id="topup-amount"
              className="tiffin-field"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <label className="tiffin-label" htmlFor="topup-how">
              How was it paid
            </label>
            <select
              id="topup-how"
              className="tiffin-field"
              value={reason}
              onChange={(e) => setReason(e.target.value as typeof reason)}
            >
              {REASONS.map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
            <button type="submit" className="tiffin-btn tiffin-primary" disabled={busy}>
              Record payment
            </button>
          </form>
          {ledger.data.entries.length === 0 ? (
            <p className="tiffin-empty">No entries yet.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">When</th>
                  <th scope="col">Entry</th>
                  <th scope="col">Amount</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {ledger.data.entries.map((e) => (
                  <tr key={e.id}>
                    <td>{e.createdAt.slice(0, 16).replace("T", " ")}</td>
                    <td>
                      {e.kind.replace("_", " ")} ({e.reasonCode.replace("_", " ")})
                      {e.reversed ? " · reversed" : ""}
                    </td>
                    <td>{formatPublicMinor(e.amountMinor, currency)}</td>
                    <td>
                      {e.kind !== "reversal" && !e.reversed ? (
                        <button
                          type="button"
                          className="tiffin-btn"
                          disabled={busy}
                          onClick={() => void reverse(e.id)}
                          aria-label={`Reverse entry from ${e.createdAt.slice(0, 10)}`}
                        >
                          Reverse
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ) : null}

      <h3>{open && form.id ? "Edit subscriber" : "Add a subscriber"}</h3>
      <form onSubmit={save} className="tiffin-form">
        <label className="tiffin-label" htmlFor="c-name">
          Name
        </label>
        <input
          id="c-name"
          className="tiffin-field"
          value={form.name}
          maxLength={80}
          required
          onChange={(e) => setForm({ ...form, name: e.target.value })}
        />
        <label className="tiffin-label" htmlFor="c-phone">
          Phone with country code
        </label>
        <input
          id="c-phone"
          className="tiffin-field"
          value={form.phone}
          inputMode="tel"
          placeholder="+919876543210"
          required
          onChange={(e) => setForm({ ...form, phone: e.target.value })}
        />
        <label className="tiffin-label" htmlFor="c-area">
          Delivery area (optional)
        </label>
        <select
          id="c-area"
          className="tiffin-field"
          value={form.areaId}
          onChange={(e) => setForm({ ...form, areaId: e.target.value })}
        >
          <option value="">No area</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <label className="tiffin-label" htmlFor="c-address">
          Delivery address (optional)
        </label>
        <input
          id="c-address"
          className="tiffin-field"
          value={form.address}
          maxLength={300}
          onChange={(e) => setForm({ ...form, address: e.target.value })}
        />
        <label className="tiffin-label" htmlFor="c-notes">
          Notes for the delivery (optional)
        </label>
        <input
          id="c-notes"
          className="tiffin-field"
          value={form.notes}
          maxLength={300}
          onChange={(e) => setForm({ ...form, notes: e.target.value })}
        />
        <button type="submit" className="tiffin-btn tiffin-primary" disabled={busy}>
          {form.id ? "Save changes" : "Add subscriber"}
        </button>
        {form.id ? (
          <button
            type="button"
            className="tiffin-btn"
            onClick={() => {
              setForm(blank);
              setOpen(false);
            }}
          >
            Cancel
          </button>
        ) : null}
      </form>
    </section>
  );
}
