"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { AtlasPreference } from "@/modules/food-encyclopedia/menu-preference";
import { saveAtlasPreference } from "./actions";

export function AtlasPreferenceForm({
  initial,
  rollout,
  outletId,
}: {
  initial: AtlasPreference;
  rollout: boolean;
  outletId: string;
}) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [enabled, setEnabled] = useState(initial.enabled);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  const dirty = enabled !== saved.enabled || saved.version === 0;
  return (
    <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-stone-900">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 size-5 accent-orange-700"
          checked={enabled}
          disabled={pending || (!rollout && !enabled)}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        <span>
          <strong className="block">Show Atlas food references</strong>
          <span className="mt-1 block text-sm text-stone-600 dark:text-stone-400">
            Applies to this outlet only. Turn it off whenever you want.
          </span>
        </span>
      </label>
      {!rollout && (
        <p role="status" className="text-sm">
          The platform rollout is disabled. You can still opt out.
        </p>
      )}
      <button
        type="button"
        disabled={!dirty || pending || (!rollout && enabled)}
        onClick={() =>
          startTransition(async () => {
            const result = await saveAtlasPreference({ outletId, version: saved.version, enabled });
            if (!result.ok) {
              setMessage(result.message);
              return;
            }
            setSaved(result.preference);
            setMessage("Preference saved.");
            router.refresh();
          })
        }
        className="rounded-xl bg-orange-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
      >
        {pending ? "Saving…" : "Save preference"}
      </button>
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
