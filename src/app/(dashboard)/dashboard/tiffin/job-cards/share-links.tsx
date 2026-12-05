"use client";

import { useRef, useState } from "react";

type Link = {
  id: string;
  date: string;
  slot: string;
  view: string;
  expiresAt: string;
  revoked: boolean;
  expired: boolean;
};
type Props = {
  outletId: string;
  date: string;
  slot: "lunch" | "dinner";
  view: "prep" | "packing" | "route";
  initialLinks: Link[];
};

async function call(outletId: string, method: "POST" | "DELETE", body: unknown) {
  try {
    const response = await fetch(`/api/tiffin/${encodeURIComponent(outletId)}/share-links`, {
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
    return { ok: false as const, message: "Could not reach the server. Try again." };
  }
}

/** Owner controls for read-only links to one job card view. The link text is shown once, at creation. */
export function ShareLinks({ outletId, date, slot, view, initialLinks }: Props) {
  const [links, setLinks] = useState(initialLinks);
  const [created, setCreated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  const fail = (message: string) => {
    setError(message);
    queueMicrotask(() => errorRef.current?.focus());
  };

  async function create() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setCopied(false);
    const result = await call(outletId, "POST", { date, slot, view });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    const { token, ...link } = result.data as { token: string } & Omit<Link, "revoked" | "expired">;
    setCreated(`${window.location.origin}/j/${token}`);
    setLinks((current) => [{ ...link, revoked: false, expired: false }, ...current]);
  }

  async function revoke(id: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await call(outletId, "DELETE", { id });
    setBusy(false);
    if (!result.ok) return fail(result.message);
    setLinks((current) => current.map((l) => (l.id === id ? { ...l, revoked: true } : l)));
  }

  const active = links.filter((l) => !l.revoked && !l.expired);
  return (
    <section aria-labelledby="share-heading" className="tiffin-noprint">
      <h2 id="share-heading">Share this view</h2>
      <p className="tiffin-hint">
        Anyone with the link can see this {view} view until the meal ends, even without signing in.
        {view === "route" ? " The route view shows customer phone numbers and addresses." : ""} You
        can revoke a link at any time.
      </p>
      {error ? (
        <p ref={errorRef} role="alert" tabIndex={-1} className="tiffin-form-error">
          {error}
        </p>
      ) : null}
      <button type="button" className="tiffin-btn tiffin-primary" onClick={create} disabled={busy}>
        Create share link
      </button>
      {created ? (
        <div role="status">
          <p>Copy this link now. For safety it is not shown again.</p>
          <input readOnly aria-label="Share link" className="tiffin-field" value={created} />
          <button
            type="button"
            className="tiffin-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(created).then(() => setCopied(true));
            }}
          >
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
      ) : null}
      {active.length === 0 ? (
        <p className="tiffin-empty">No active share links.</p>
      ) : (
        <ul className="tiffin-list">
          {active.map((l) => (
            <li key={l.id} className="tiffin-row">
              <span>
                {l.view} · {l.slot} · {l.date} · expires{" "}
                {l.expiresAt.replace("T", " ").replace(":00Z", " UTC")}
              </span>
              <button
                type="button"
                className="tiffin-btn"
                disabled={busy}
                onClick={() => void revoke(l.id)}
                aria-label={`Revoke ${l.view} link for ${l.slot} on ${l.date}`}
              >
                Revoke
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
