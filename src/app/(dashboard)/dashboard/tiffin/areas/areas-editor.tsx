"use client";

import { useRef, useState } from "react";

type Area = { id: string; name: string };
const MAX_AREAS = 50;

async function call(outletId: string, method: "PUT" | "DELETE", body: unknown) {
  try {
    const response = await fetch(`/api/tiffin/${encodeURIComponent(outletId)}/areas`, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok) {
      return {
        ok: false as const,
        message:
          typeof data?.["message"] === "string"
            ? data["message"]
            : "Something went wrong. Nothing was changed.",
      };
    }
    return { ok: true as const, data: data ?? {} };
  } catch {
    return {
      ok: false as const,
      message: "Could not reach the server. Check your connection and try again.",
    };
  }
}

const byName = (a: Area, b: Area) => a.name.localeCompare(b.name);

export function AreasEditor({
  outletId,
  initialAreas,
}: {
  outletId: string;
  initialAreas: Area[];
}) {
  const [areas, setAreas] = useState(initialAreas);
  const [name, setName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  function fail(message: string) {
    setError(message);
    queueMicrotask(() => errorRef.current?.focus());
  }

  async function add(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await call(outletId, "PUT", { name });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    setAreas((current) => [...current, result.data as Area].sort(byName));
    setName("");
  }

  async function rename(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !editing) return;
    setBusy(true);
    setError(null);
    const result = await call(outletId, "PUT", { id: editing.id, name: editing.name });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    const saved = result.data as Area;
    setAreas((current) => current.map((a) => (a.id === saved.id ? saved : a)).sort(byName));
    setEditing(null);
  }

  async function remove(area: Area) {
    if (busy) return;
    if (
      !window.confirm(
        `Remove “${area.name}”? Existing bookings keep their address and show under “No area”.`
      )
    )
      return;
    setBusy(true);
    setError(null);
    const result = await call(outletId, "DELETE", { id: area.id });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    setAreas((current) => current.filter((a) => a.id !== area.id));
  }

  const full = areas.length >= MAX_AREAS;
  return (
    <section aria-labelledby="areas-heading">
      <h2 id="areas-heading">Your areas ({areas.length})</h2>
      {error ? (
        <p ref={errorRef} role="alert" tabIndex={-1} className="tiffin-form-error">
          {error}
        </p>
      ) : null}
      {areas.length === 0 ? (
        <p className="tiffin-empty">No delivery areas yet. Add one to let guests book delivery.</p>
      ) : (
        <ul className="tiffin-list">
          {areas.map((area) =>
            editing?.id === area.id ? (
              <li key={area.id}>
                <form onSubmit={rename} className="tiffin-row">
                  <label className="tiffin-label" htmlFor={`area-${area.id}`}>
                    Area name
                  </label>
                  <input
                    id={`area-${area.id}`}
                    className="tiffin-field"
                    value={editing.name}
                    maxLength={60}
                    onChange={(e) => setEditing({ id: area.id, name: e.target.value })}
                  />
                  <button type="submit" className="tiffin-btn tiffin-primary" disabled={busy}>
                    Save
                  </button>
                  <button
                    type="button"
                    className="tiffin-btn"
                    onClick={() => setEditing(null)}
                    disabled={busy}
                  >
                    Cancel
                  </button>
                </form>
              </li>
            ) : (
              <li key={area.id} className="tiffin-row">
                <span>{area.name}</span>
                <button
                  type="button"
                  className="tiffin-btn"
                  onClick={() => setEditing({ id: area.id, name: area.name })}
                  disabled={busy}
                  aria-label={`Rename ${area.name}`}
                >
                  Rename
                </button>
                <button
                  type="button"
                  className="tiffin-btn"
                  onClick={() => void remove(area)}
                  disabled={busy}
                  aria-label={`Remove ${area.name}`}
                >
                  Remove
                </button>
              </li>
            )
          )}
        </ul>
      )}
      <form onSubmit={add} className="tiffin-form">
        <label className="tiffin-label" htmlFor="new-area">
          New area name
        </label>
        <input
          id="new-area"
          className="tiffin-field"
          value={name}
          maxLength={60}
          onChange={(e) => setName(e.target.value)}
          disabled={full}
          aria-describedby="area-hint"
        />
        <p id="area-hint" className="tiffin-hint">
          {full
            ? `You have reached the limit of ${MAX_AREAS} areas.`
            : "For example a neighbourhood or a delivery zone. Up to 60 characters."}
        </p>
        <button
          type="submit"
          className="tiffin-btn tiffin-primary"
          disabled={busy || full || name.trim().length === 0}
        >
          Add area
        </button>
      </form>
    </section>
  );
}
