"use client";

import { useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";

export function OpenAndroidNotification() {
  const params = useSearchParams();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function open() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const id = params.get("delivery") ?? "";
      const resolved = await fetch(
        "/api/android/push/destination?delivery=" + encodeURIComponent(id),
        { cache: "no-store" }
      );
      if (!resolved.ok) throw new Error("This alert expired or your access changed.");
      const target = (await resolved.json()) as { outletId: string; workspace: string };
      if (target.workspace !== "orders" && target.workspace !== "kitchen")
        throw new Error("Invalid activity destination.");
      const changed = await fetch("/api/context", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ outletId: target.outletId }),
      });
      if (!changed.ok) throw new Error("Outlet access changed. Return to your dashboard.");
      window.location.replace(target.workspace === "kitchen" ? "/kitchen" : "/dashboard/orders");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not open this alert.");
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid max-w-md gap-5 p-6 pt-16">
      <h1 className="text-2xl font-semibold">Open restaurant activity</h1>
      <p>Continue to the live workspace for this alert. Your active outlet may change.</p>
      <button
        type="button"
        disabled={busy}
        onClick={() => void open()}
        className="min-h-11 rounded-xl bg-orange-700 px-4 py-3 font-semibold text-white disabled:opacity-60"
      >
        {busy ? "Checking access…" : "Open live workspace"}
      </button>
      {error && <p role="alert">{error}</p>}
      <Link href="/dashboard" className="underline">
        Return to dashboard
      </Link>
    </main>
  );
}
