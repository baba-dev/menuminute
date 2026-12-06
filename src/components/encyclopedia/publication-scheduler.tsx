"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarClock } from "lucide-react";
import { schedulePublication } from "@/app/editorial/schedule-actions";
import type { PublicationSchedule } from "@/modules/food-encyclopedia/scheduling";

export function PublicationScheduler({
  id,
  version,
  approved,
  canPublish,
  schedule,
}: {
  id: string;
  version: number;
  approved: boolean;
  canPublish: boolean;
  schedule: PublicationSchedule | null;
}) {
  const router = useRouter();
  const [date, setDate] = useState("");
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState("");
  function submit(cancel: boolean) {
    const when = new Date(date);
    if (!cancel && (!Number.isFinite(when.getTime()) || when.getTime() <= Date.now())) {
      setMessage("Choose a future local date and time.");
      return;
    }
    startTransition(async () => {
      const result = await schedulePublication({
        id,
        version,
        due: cancel ? null : when.toISOString(),
        key: crypto.randomUUID(),
      });
      setMessage(result.message);
      if (result.ok) router.refresh();
    });
  }
  return (
    <section className="space-y-4 rounded-2xl border border-stone-200 bg-white p-5 dark:border-stone-800 dark:bg-stone-900">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <CalendarClock size={20} aria-hidden="true" /> Publication schedule
      </h2>
      <p className="text-sm text-stone-600 dark:text-stone-400">
        Schedule the exact approved revision. Any new revision, manual publication or revoked
        publishing authority invalidates the schedule.
      </p>
      {schedule && (
        <p className="text-sm">
          Latest: <strong>{schedule.status}</strong> · v{schedule.version} ·{" "}
          <time dateTime={schedule.dueAt}>
            {new Date(schedule.dueAt).toISOString().replace("T", " ").slice(0, 16)} UTC
          </time>
        </p>
      )}
      {canPublish && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1 text-sm font-semibold">
            Local publication time
            <input
              type="datetime-local"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              disabled={!approved || pending}
              className="rounded-xl border border-stone-300 bg-white p-3 dark:border-stone-700 dark:bg-stone-950"
            />
          </label>
          <button
            type="button"
            disabled={!approved || !date || pending}
            onClick={() => submit(false)}
            className="rounded-xl bg-orange-700 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
          >
            Schedule / reschedule
          </button>
          {schedule?.status === "pending" && (
            <button
              type="button"
              disabled={pending}
              onClick={() => submit(true)}
              className="rounded-xl border border-stone-300 px-4 py-3 text-sm font-semibold dark:border-stone-700"
            >
              Cancel schedule
            </button>
          )}
        </div>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
    </section>
  );
}
