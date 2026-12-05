"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { shouldReconcileKitchen } from "@/modules/kitchen/reconciliation-policy";
import { SnapshotReadLane } from "@/lib/pwa/read-lane";
import { fetchMutationWithDeadline } from "@/lib/pwa/mutation-deadline";
import { parseKitchenSnapshot, shouldApplyKitchenGet } from "@/modules/kitchen/snapshot-guard";
import Link from "next/link";
import {
  ChefHat,
  ArrowLeft,
  RefreshCw,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  Clock3,
  CheckCheck,
  Flame,
  ListChecks,
  Settings2,
  AlertTriangle,
  LoaderCircle,
  ArrowRight,
  ClipboardList,
  Maximize2,
  Sparkles,
  Sun,
} from "lucide-react";
import { playWoodenTap, playKitchenBell, isAudioSuspended, unlockAudio } from "@/lib/sound-effects";
import { useSoundPreference } from "@/lib/use-sound-preference";
import { RubberStamp } from "@/components/ui/tactile-elements";
import type { KitchenSnapshot, KitchenWorkView } from "@/modules/kitchen/service";
import { KitchenExpeditor } from "./kitchen-expeditor";
import { KitchenIntake } from "./kitchen-intake";
import { DishDetails } from "./dish-details";
import { BorderBeam } from "./fx/border-beam";
import { NumberTicker } from "./fx/number-ticker";
import { ProgressRing } from "./fx/progress-ring";
import { useEnteringIds } from "./fx/use-entering";
import { useWakeLock } from "./use-wake-lock";
import { KitchenSetupModal, kitchenSetupProgress } from "./kitchen-setup-modal";
import { ThemeControl } from "@/components/menu-product/theme-control";
import { fulfillmentLabel } from "@/lib/hospitality-order-status";
import {
  kitchenPulse,
  stationGroups,
  outstandingDishes,
  stationOverview,
  KITCHEN_OVERDUE_MINUTES,
  KITCHEN_WAIT_ALERT_MINUTES,
  intakeSourceLabel,
  needsAttention,
  assignBeams,
  formatClock,
  secondsSince,
  KITCHEN_STALE_SECONDS,
} from "@/modules/kitchen/presentation";
type Dish = { id: string; name: string };
type Props = {
  organizationId: string;
  outletId: string;
  outletName: string;
  initial: KitchenSnapshot;
  canManage: boolean;
  intakeEnabled?: boolean;
  menuDishes: Dish[];
  /** IANA timezone of the outlet; clocks on the board follow it, not the device. */
  timezone?: string;
};
type Connection = "connecting" | "live" | "recovering" | "revoked";
function Ticket({
  work,
  onAction,
  busy,
  now,
  stationName,
  beam,
  entering,
  shimmer,
}: {
  /** Border beam for unstarted tickets (5+ min); `animate` is false once the budget is spent. */
  beam?: { level: "wait" | "late"; animate: boolean };
  entering?: boolean;
  /** The oldest unstarted ticket: its action gets a gentle sheen. */
  shimmer?: boolean;
  work: KitchenWorkView;
  stationName: string;
  onAction: (work: KitchenWorkView, action: "start" | "complete") => void;
  busy: boolean;
  now: number | null;
}) {
  const special = needsAttention(work);
  const source = intakeSourceLabel(work.intakeSource);
  const age =
    now === null
      ? null
      : Math.max(0, Math.floor((now - new Date(work.createdAt).getTime()) / 60000));
  return (
    <article
      className={
        "kk-ticket kk-ticket-" +
        work.status +
        (age !== null && age >= KITCHEN_OVERDUE_MINUTES && work.status !== "complete"
          ? " kk-ticket-aging"
          : "") +
        (age !== null && age >= KITCHEN_WAIT_ALERT_MINUTES && work.status === "queued"
          ? " kk-ticket-waiting"
          : "") +
        (special && work.status !== "complete" ? " kk-ticket-has-special" : "") +
        (entering ? " kk-enter" : "")
      }
      aria-label={`Order ${work.orderNumber}: ${work.dishName}`}
    >
      {beam && <BorderBeam level={beam.level} animate={beam.animate} />}
      <div className="flex items-center justify-between gap-2">
        <span className="kk-ticket-number">#{work.orderNumber}</span>
        <span className="kk-ticket-age">
          <Clock3 size={13} aria-hidden="true" />
          {age === null ? "—" : age} min
        </span>
      </div>
      <p className="kk-ticket-meta">
        <span className="kk-ticket-where">
          {work.fulfillmentMode === "pickup" || work.fulfillmentMode === "delivery"
            ? fulfillmentLabel(work.fulfillmentMode)
            : work.tableLabel && !/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(work.tableLabel)
              ? "Table " + work.tableLabel
              : "Dine-in"}
        </span>
        {source && <span className="kk-ticket-source">{source}</span>}
        <span>{stationName}</span>
      </p>
      {special && work.status !== "complete" && (
        <p className="kk-ticket-special">
          <Sparkles size={13} aria-hidden="true" /> Special request — read before cooking
        </p>
      )}
      <h4 className="kk-ticket-dish">
        <span className="kk-ticket-qty">{work.quantity}×</span> {work.dishName}
      </h4>
      <DishDetails
        variantName={work.variantName}
        selectedOptions={work.selectedOptions}
        notes={work.notes}
        dishSafety={work.dishSafety}
      />
      {work.orderNotes && (
        <p className="kk-ticket-order-note">
          <ClipboardList size={14} aria-hidden="true" />
          <span>
            <small>Whole-order note</small>
            {work.orderNotes}
          </span>
        </p>
      )}
      {work.status !== "complete" && (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            playWoodenTap("kitchen");
            onAction(work, work.status === "queued" ? "start" : "complete");
          }}
          className={"kk-ticket-action btn-ink-press" + (shimmer ? " kk-shimmer" : "")}
        >
          {busy ? (
            <LoaderCircle className="animate-spin" size={17} />
          ) : work.status === "queued" ? (
            <Flame size={17} />
          ) : (
            <CheckCheck size={17} />
          )}{" "}
          {busy ? "Saving…" : work.status === "queued" ? "Start preparing" : "Complete item"}
        </button>
      )}
      {work.status === "complete" && (
        <div className="flex items-center justify-between gap-2 border-t border-stone-200 pt-2 dark:border-stone-800">
          <span className="text-xs text-stone-500">
            {work.releasedAt ? "Released at Final Check" : "Completed · Awaiting final check"}
          </span>
          <RubberStamp text="STATION COMPLETE" variant="complete" />
        </div>
      )}
      <div className="ticket-receipt-tear -mx-4 mt-3 -mb-4" aria-hidden="true" />
    </article>
  );
}
export function KitchenBoard({
  organizationId,
  outletId,
  outletName,
  initial,
  canManage,
  intakeEnabled = false,
  menuDishes,
  timezone,
}: Props) {
  const [snapshot, setSnapshot] = useState(initial);
  const [selected, setSelected] = useState(
    canManage && initial.enabled ? "all" : (initial.stations[0]?.id ?? "")
  );
  const [connection, setConnection] = useState<Connection>("connecting");
  const [lastSync, setLastSync] = useState<Date | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [lastContact, setLastContact] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [soundBlocked, setSoundBlocked] = useState(false);
  // Operators must explicitly opt in. Never hold an unattended screen awake by default.
  const [keepAwake, setKeepAwakeState] = useState(false);
  // Persist the per-device opt-in so a reload does not silently let the display sleep.
  useEffect(() => {
    try {
      // Read after mount (not in the initializer) so server and client markup match at hydration.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (localStorage.getItem("mm.kitchen.keepAwake") === "1") setKeepAwakeState(true);
    } catch {
      /* Storage may be unavailable; the default stays off. */
    }
  }, []);
  const setKeepAwake = (update: (value: boolean) => boolean) =>
    setKeepAwakeState((value) => {
      const next = update(value);
      try {
        localStorage.setItem("mm.kitchen.keepAwake", next ? "1" : "0");
      } catch {
        /* Preference simply is not remembered. */
      }
      return next;
    });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  // One workspace-wide setting (see lib/sound-preference.ts), shown here as a shortcut.
  const { preference: soundPreference, setEnabled: setSound } = useSoundPreference();
  const sound = soundPreference.enabled;
  const [showSettings, setShowSettings] = useState(false);
  const [mobileLane, setMobileLane] = useState<"all" | "queued" | "preparing" | "complete">("all");
  const [reassignWork, setReassignWork] = useState("");
  const [reassignStation, setReassignStation] = useState("");
  const [reassignReason, setReassignReason] = useState("");
  const seen = useRef(new Set(initial.work.map((w) => w.id)));
  const cursorRef = useRef(initial.cursor);
  const verifiedSnapshotEpoch = useRef(0);
  const soundRef = useRef(false);
  useEffect(() => {
    soundRef.current = sound;
  }, [sound]);
  const inflight = useRef(new Set<string>());
  const revoked = useRef(false);
  const stream = useRef<EventSource | null>(null);
  const readLane = useRef(new SnapshotReadLane());
  const announcementTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const soundTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const base = `/api/organizations/${encodeURIComponent(organizationId)}/outlets/${encodeURIComponent(outletId)}/kitchen`;
  /** Polite screen-reader announcement; cleared so an identical message can repeat. */
  const say = useCallback((message: string) => {
    setAnnouncement(message);
    if (announcementTimer.current) clearTimeout(announcementTimer.current);
    announcementTimer.current = setTimeout(() => {
      setAnnouncement((current) => (current === message ? "" : current));
      announcementTimer.current = null;
    }, 6000);
  }, []);
  const apply = useCallback(
    (data: KitchenSnapshot) => {
      if (revoked.current || data.cursor < cursorRef.current) return;
      cursorRef.current = data.cursor;
      verifiedSnapshotEpoch.current++;
      const newcomers = data.work.filter((w) => w.status === "queued" && !seen.current.has(w.id));
      seen.current = new Set(data.work.map((w) => w.id));
      setSnapshot(data);
      setLastSync(new Date());
      setLastContact(Date.now());
      setConnection("live");
      // A confirmed resync clears only transport errors. Never hide an uncertain
      // staff command merely because a later snapshot was successfully fetched.
      setError((previous) =>
        /^(?:Error: )?(?:Kitchen connection interrupted|Unable to reconcile kitchen tickets)/.test(
          previous
        )
          ? ""
          : previous
      );
      if (newcomers.length) {
        const first = newcomers[0]!;
        say(
          newcomers.length === 1
            ? `New ticket: ${first.quantity} ${first.dishName}, order ${first.orderNumber}`
            : `${newcomers.length} new tickets`
        );
        if (soundRef.current) {
          try {
            playKitchenBell("kitchen");
          } catch {
            /* Browser audio may require a gesture. */
          }
          // The bell can be silently refused until the first tap: tell staff instead of failing quietly.
          if (soundTimer.current) clearTimeout(soundTimer.current);
          soundTimer.current = setTimeout(() => {
            setSoundBlocked(isAudioSuspended());
            soundTimer.current = null;
          }, 400);
        } else {
          // Sound is off: a short buzz (where the device supports it) is the non-audio cue.
          try {
            navigator.vibrate?.(120);
          } catch {
            /* Not supported. */
          }
        }
      }
    },
    [say]
  );
  const refresh = useCallback(
    async (afterCurrent = false) => {
      if (revoked.current || !navigator.onLine) return;
      try {
        await readLane.current.read(async (signal) => {
          const startedEpoch = verifiedSnapshotEpoch.current;
          const res = await fetch(base, { cache: "no-store", signal });
          if (signal.aborted || revoked.current) return;
          if (res.status === 401 || res.status === 403) {
            revoked.current = true;
            stream.current?.close();
            setSnapshot((s) => ({ ...s, work: [], stations: [], routes: [], members: [] }));
            setConnection("revoked");
            throw new Error("Kitchen access expired");
          }
          if (!res.ok) throw new Error("Unable to reconcile kitchen tickets");
          const data = parseKitchenSnapshot(await res.json());
          if (
            !signal.aborted &&
            !revoked.current &&
            shouldApplyKitchenGet(
              startedEpoch,
              verifiedSnapshotEpoch.current,
              data.cursor,
              cursorRef.current
            )
          )
            apply(data);
        }, afterCurrent);
      } catch (error) {
        // A heartbeat proves the SSE transport is reachable, not that its ticket
        // snapshot is authoritative. Keep the operator in recovery until apply().
        if (!revoked.current) setConnection("recovering");
        throw error;
      }
    },
    [base, apply]
  );
  useEffect(() => {
    const initial = requestAnimationFrame(() => {
      setNow(Date.now());
    });
    const clock = setInterval(() => setNow(Date.now()), 10000);
    return () => {
      cancelAnimationFrame(initial);
      clearInterval(clock);
    };
  }, []);
  useEffect(() => {
    let alive = true;
    const lane = readLane.current;
    if (revoked.current) return;
    let lastStreamContact = 0;
    let lastFullReconciliation = Date.now();
    const source = new EventSource(base + "/stream");
    stream.current = source;
    source.addEventListener("snapshot", (event) => {
      if (!alive || revoked.current) return;
      lastStreamContact = Date.now();
      try {
        apply(parseKitchenSnapshot(JSON.parse((event as MessageEvent<string>).data)));
      } catch {
        setConnection("recovering");
      }
    });
    source.addEventListener("heartbeat", () => {
      if (alive && !revoked.current) {
        // Heartbeats keep the stream healthy for scheduling, but must never
        // acknowledge failed reconciliation or reset authoritative snapshot age.
        lastStreamContact = Date.now();
      }
    });
    source.addEventListener("unavailable", () => {
      if (alive && !revoked.current) {
        setConnection("recovering");
        setError("Kitchen connection interrupted. Reconnecting and refreshing tickets.");
      }
    });
    source.addEventListener("revoked", () => {
      if (alive) {
        revoked.current = true;
        source.close();
        setSnapshot((s) => ({ ...s, work: [], stations: [], routes: [], members: [] }));
        setConnection("revoked");
        setError("Your kitchen session or station permission has changed. Sign in again.");
      }
    });
    source.onerror = () => {
      if (alive) setConnection((c) => (c === "revoked" ? c : "recovering"));
    };
    const recover = () => {
      if (!alive || revoked.current || !navigator.onLine || document.visibilityState !== "visible")
        return;
      lastFullReconciliation = Date.now();
      void refresh().catch(() => {
        if (alive) setConnection((c) => (c === "revoked" ? c : "recovering"));
      });
    };
    const onOffline = () => {
      lane.cancel();
      if (alive && !revoked.current) setConnection("recovering");
    };
    window.addEventListener("online", recover);
    window.addEventListener("offline", onOffline);
    document.addEventListener("visibilitychange", recover);
    const timer = setInterval(() => {
      if (!alive || revoked.current || !navigator.onLine || document.visibilityState !== "visible")
        return;
      const now = Date.now();
      const healthy = source.readyState === EventSource.OPEN && now - lastStreamContact < 10_000;
      // SSE still owns immediate updates. Keep a full GET at least every 30s
      // even with heartbeats, and every 15s when the stream is unhealthy.
      if (!shouldReconcileKitchen(healthy, now - lastFullReconciliation)) return;
      recover();
    }, 15000);
    return () => {
      alive = false;
      lane.cancel();
      if (announcementTimer.current) clearTimeout(announcementTimer.current);
      if (soundTimer.current) clearTimeout(soundTimer.current);
      window.removeEventListener("online", recover);
      window.removeEventListener("offline", onOffline);
      document.removeEventListener("visibilitychange", recover);
      source.close();
      if (stream.current === source) stream.current = null;
      clearInterval(timer);
    };
  }, [base, apply, refresh]);
  const wake = useWakeLock(keepAwake && snapshot.enabled && connection !== "revoked");
  const queuedCount = snapshot.work.filter((w) => w.status === "queued").length;
  const baseTitle = useRef<string | null>(null);
  useEffect(() => {
    // Waiting tickets show in the browser tab, a cue that works with sound off.
    if (baseTitle.current === null) baseTitle.current = document.title.replace(/^\(\d+\) /, "");
    document.title = (queuedCount > 0 ? `(${queuedCount}) ` : "") + baseTitle.current;
  }, [queuedCount]);
  useEffect(
    () => () => {
      if (baseTitle.current !== null) document.title = baseTitle.current;
    },
    []
  );
  const contactAge = secondsSince(now, lastContact);
  const stale =
    contactAge !== null && contactAge >= KITCHEN_STALE_SECONDS && connection !== "revoked";
  const station =
    selected === "all"
      ? undefined
      : (snapshot.stations.find((s) => s.id === selected) ?? snapshot.stations[0]);
  const work = useMemo(
    () =>
      selected === "all" ? snapshot.work : snapshot.work.filter((w) => w.stationId === station?.id),
    [snapshot.work, station?.id, selected]
  );
  const groups = useMemo(
    () => stationGroups(snapshot.work, selected === "all" ? undefined : station?.id),
    [snapshot.work, station?.id, selected]
  );
  const allDay = useMemo(() => outstandingDishes(work), [work]);
  const pulse = useMemo(() => kitchenPulse(snapshot.work), [snapshot.work]);
  const overview = useMemo(
    () => stationOverview(snapshot.stations, snapshot.work, now),
    [snapshot.stations, snapshot.work, now]
  );
  const beams = useMemo(() => assignBeams(snapshot.work, now), [snapshot.work, now]);
  const entering = useEnteringIds(useMemo(() => snapshot.work.map((w) => w.id), [snapshot.work]));
  const allPending = overview.reduce((sum, item) => sum + item.queued + item.preparing, 0);
  const overdueStations = overview.filter(
    (item) => item.oldestMinutes !== null && item.oldestMinutes >= KITCHEN_OVERDUE_MINUTES
  ).length;
  function openStation(id: string) {
    setSelected(id);
    document.getElementById("station-rail")?.scrollIntoView({ block: "start" });
  }

  async function command(url: string, body: unknown) {
    if (!navigator.onLine) throw new Error("Kitchen is offline. No command was sent.");
    const res = await fetchMutationWithDeadline(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const e = (await res.json().catch(() => ({ message: "Request failed" }))) as {
        message?: string;
      };
      throw new Error(e.message ?? "Request failed");
    }
    try {
      await refresh(true);
    } catch {
      // An unauthorized GET may have revoked the whole Kitchen session; do not
      // overwrite the terminal revoked state with a transient recovery label.
      if (!revoked.current) setConnection("recovering");
      throw new Error(
        "Kitchen command may have been accepted, but the new ticket state could not be verified. Check the board before any further action."
      );
    }
  }
  async function action(work: KitchenWorkView, op: "start" | "complete") {
    if (revoked.current || connection !== "live" || stale || inflight.current.has(work.id)) return;
    inflight.current.add(work.id);
    setBusy(work.id);
    setError("");
    try {
      await command(base + "/work", {
        workId: work.id,
        action: op,
        expectedVersion: work.version,
        key: crypto.randomUUID(),
      });
      say(
        op === "start"
          ? `Started preparing ${work.dishName}, order ${work.orderNumber}`
          : `Completed ${work.dishName}, order ${work.orderNumber}`
      );
    } catch (e) {
      setError(
        (e instanceof Error ? e.message : "Action outcome is unknown.") +
          " Do not repeat the action until the current ticket version is verified."
      );
      void refresh().catch(() => {});
    } finally {
      inflight.current.delete(work.id);
      setBusy("");
    }
  }
  async function setupCommand(action: string, data: Record<string, string>) {
    if (revoked.current) throw new Error("Kitchen access changed. Sign in again.");
    await command(base + "/admin", { action, data });
  }
  const setupProgress = useMemo(
    () => kitchenSetupProgress(snapshot, menuDishes),
    [snapshot, menuDishes]
  );
  useEffect(() => {
    if (!canManage || revoked.current) return;
    // Schedule presentation after hydration. React Strict Mode can cancel a
    // superseded frame without prematurely marking a first visit as seen.
    const frame = window.requestAnimationFrame(() => {
      const firstKey = `menuminute.kitchen.setup.v2:${organizationId}:${outletId}`;
      const activationKey = `menuminute.kitchen.activated.v2:${organizationId}:${outletId}`;
      try {
        const first = sessionStorage.getItem(firstKey) !== "seen";
        const newActivation = snapshot.enabled && localStorage.getItem(activationKey) !== "seen";
        if (first) sessionStorage.setItem(firstKey, "seen");
        if (newActivation) localStorage.setItem(activationKey, "seen");
        if ((first && !setupProgress.complete) || newActivation) setShowSettings(true);
      } catch {
        // Private browsing must not prevent the first-run setup.
        if (!setupProgress.complete) setShowSettings(true);
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [canManage, organizationId, outletId, snapshot.enabled, setupProgress.complete]);
  async function moveWork() {
    const ticket = snapshot.work.find((w) => w.id === reassignWork);
    if (!ticket || !reassignStation || !reassignReason.trim() || connection !== "live" || stale)
      return;
    setBusy("reassign");
    setError("");
    try {
      await command(base + "/reassign", {
        workId: ticket.id,
        stationId: reassignStation,
        expectedVersion: ticket.version,
        key: crypto.randomUUID(),
        reason: reassignReason.trim(),
      });
      setReassignWork("");
      setReassignStation("");
      setReassignReason("");
    } catch (e) {
      setError(
        (e instanceof Error ? e.message : "Transfer not confirmed") +
          ". Reconcile the ticket before issuing a fresh command."
      );
      void refresh().catch(() => {});
    } finally {
      setBusy("");
    }
  }
  const lanes = [
    { key: "queued" as const, title: "To prepare", icon: ListChecks },
    { key: "preparing" as const, title: "Preparing", icon: Flame },
    { key: "complete" as const, title: "Completed", icon: CheckCheck },
  ];
  return (
    <main className="product mm-kitchen" data-testid="chefs-pass">
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>
      <header className="kk-topbar">
        <div className="kk-topbar-inner">
          <div className="kk-identity">
            <span className="kk-brand-icon">
              <ChefHat size={22} aria-hidden="true" />
            </span>
            <div>
              <span className="kk-eyebrow">MENUMINUTE / KITCHEN PRO</span>
              <p className="kk-outlet">{outletName}</p>
            </div>
          </div>
          <div className="kk-tools">
            <span
              role="status"
              aria-live="polite"
              className={"kk-connection kk-connection-" + connection}
            >
              {connection === "live" ? (
                <Wifi size={16} aria-hidden="true" />
              ) : (
                <WifiOff size={16} aria-hidden="true" />
              )}
              {connection === "live"
                ? "Connected"
                : connection === "revoked"
                  ? "Access changed"
                  : "Reconnecting"}
            </span>
            <button
              type="button"
              aria-pressed={sound}
              className="kk-tool"
              onClick={() => {
                const enabled = !sound;
                soundRef.current = enabled;
                if (enabled) {
                  try {
                    playKitchenBell("kitchen");
                  } catch {}
                }
                setSound(enabled);
              }}
            >
              {sound ? <Volume2 size={17} /> : <VolumeX size={17} />}{" "}
              <span>Sound {sound ? "on" : "off"}</span>
            </button>
            {wake.supported && (
              <button
                type="button"
                aria-pressed={keepAwake}
                className="kk-tool"
                title="Keep this authorized kitchen screen awake only while visible"
                onClick={() => setKeepAwake((value) => !value)}
              >
                <Sun size={17} aria-hidden="true" />{" "}
                <span>{keepAwake && wake.held ? "Screen stays on" : "Screen may sleep"}</span>
              </button>
            )}
            <button
              type="button"
              className="kk-tool"
              onClick={() => void refresh().catch((e) => setError(String(e)))}
              disabled={connection === "revoked"}
            >
              <RefreshCw size={17} aria-hidden="true" /> Sync
            </button>
            <button
              type="button"
              className="kk-tool"
              title="Toggle fullscreen service mode"
              onClick={() => {
                if (document.fullscreenElement) {
                  void document
                    .exitFullscreen()
                    .catch(() => setError("Fullscreen exit was blocked."));
                } else {
                  void document.documentElement
                    .requestFullscreen()
                    .catch(() => setError("Fullscreen is unavailable on this device."));
                }
              }}
            >
              <Maximize2 size={17} aria-hidden="true" /> Fullscreen
            </button>
            <ThemeControl />
            <Link href="/dashboard/orders" className="kk-tool kk-return">
              <ArrowLeft size={16} aria-hidden="true" /> Orders
            </Link>
          </div>
        </div>
      </header>
      <section
        className={
          "kk-hero" +
          (snapshot.enabled ? " kk-hero-live" : "") +
          (snapshot.stations.length > 0 ? " kk-hero-has-stations" : "")
        }
        aria-labelledby="kk-title"
      >
        <div className="kk-hero-dots" aria-hidden="true" />
        <div className="kk-hero-content kk-fade">
          <span className="kk-eyebrow">01 / THE KITCHEN WORKSPACE</span>
          <h1 id="kk-title">{snapshot.enabled ? "Kitchen live service." : "The Chef’s Pass."}</h1>
          <p className="kk-tagline">
            {snapshot.enabled
              ? "Every station, every order, one live service."
              : "Every dish has its place. Every ticket moves with purpose."}
          </p>
          <p className="kk-hero-note">
            Prepare routed dishes and complete station tickets here. Accept incoming guest requests
            in Orders; record cashier sales and payments in Point of Sale.
          </p>
          <div className="kk-hero-actions">
            {!snapshot.enabled && (
              <>
                <a href="#station-rail" className="kk-hero-primary">
                  Open station rail <ArrowRight size={16} aria-hidden="true" />
                </a>
                {canManage && (
                  <a href="#expeditor" className="kk-hero-outline">
                    Go to final check <ClipboardList size={16} aria-hidden="true" />
                  </a>
                )}
              </>
            )}
            {canManage && (
              <button
                type="button"
                className="kk-hero-outline"
                aria-haspopup="dialog"
                onClick={() => setShowSettings(true)}
              >
                <Settings2 size={17} aria-hidden="true" /> Configure kitchen
              </button>
            )}
          </div>
        </div>
        {snapshot.stations.length > 0 && (
          <aside className="kk-hero-stations" aria-labelledby="kk-stations-title">
            <div className="kk-hero-stations-head">
              <div>
                <span className="kk-eyebrow">LIVE / PREPARATION OVERVIEW</span>
                <h2 id="kk-stations-title">Every station in sight.</h2>
              </div>
              <span className="kk-overview-total">
                {allPending} active
                {overdueStations > 0 ? ` · ${overdueStations} overdue` : ""}
              </span>
            </div>
            <ul className="kk-hero-stations-list">
              {overview.map((item) => {
                const overdue =
                  item.oldestMinutes !== null && item.oldestMinutes >= KITCHEN_OVERDUE_MINUTES;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      aria-pressed={selected === item.id}
                      onClick={() => openStation(item.id)}
                      className={
                        "kk-hero-station" +
                        (selected === item.id ? " is-selected" : "") +
                        (overdue ? " is-overdue" : "")
                      }
                    >
                      <ProgressRing
                        done={item.completed}
                        total={item.queued + item.preparing + item.completed}
                      />
                      <span className="kk-hero-station-text">
                        <strong>{item.name}</strong>
                        <span>
                          {item.queued} to prepare · {item.preparing} cooking · {item.completed}{" "}
                          done
                        </span>
                        <small>
                          {item.oldestMinutes === null
                            ? "All caught up"
                            : overdue
                              ? `Overdue · ${item.oldestMinutes} min oldest`
                              : `Oldest open task · ${item.oldestMinutes} min`}
                        </small>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </aside>
        )}
        <div className="kk-pass-art" aria-hidden="true">
          <span className="kk-pass-hanger" />
          <span className="kk-pass-ticket kk-pass-ticket-one" />
          <span className="kk-pass-ticket kk-pass-ticket-two" />
          <span className="kk-pass-ticket kk-pass-ticket-three" />
          <span className="kk-pass-rail" />
          <span className="kk-pass-lamp" />
        </div>
      </section>
      <div className="kk-content">
        {intakeEnabled && (
          <KitchenIntake organizationId={organizationId} outletId={outletId} timezone={timezone} />
        )}
        <section
          className="kk-pulse kk-fade"
          style={{ "--kk-delay": "0.08s" } as React.CSSProperties}
          aria-label="Visible kitchen workload"
        >
          <div className="kk-section-heading">
            <div>
              <span className="kk-eyebrow">LIVE / ON THIS DEVICE</span>
              <h2>The kitchen pulse.</h2>
            </div>
            <span>Authorized visible station tickets · not outlet-wide totals</span>
          </div>
          <div className="kk-pulse-grid">
            {[
              { title: "Waiting to start", count: pulse.queued, icon: ListChecks },
              { title: "On the fire", count: pulse.preparing, icon: Flame },
              { title: "Station complete", count: pulse.completed, icon: CheckCheck },
              { title: "Active orders", count: pulse.activeOrders, icon: ClipboardList },
            ].map(({ title, count, icon: Icon }) => (
              <div className="kk-pulse-cell" key={title}>
                <span>
                  <Icon size={19} aria-hidden="true" /> {title}
                </span>
                <strong>
                  <NumberTicker value={count} />
                </strong>
              </div>
            ))}
          </div>
        </section>
        {snapshot.workOverflow && (
          <p
            role="alert"
            className="rounded-xl border border-orange-300 bg-orange-50 p-4 text-sm font-bold text-orange-950 dark:border-orange-800 dark:bg-orange-950/40 dark:text-orange-200"
          >
            More than 500 live station tickets. This board is bounded to the oldest 500. Escalate
            kitchen capacity before accepting more orders.
          </p>
        )}
        {!snapshot.enabled && (
          <section
            role="note"
            className="flex gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <AlertTriangle size={20} className="shrink-0" /> Kitchen setup mode. New tickets stay on
            your Orders board until Kitchen Pro is active for this outlet. You can configure
            stations now; setup does not switch anything on.
          </section>
        )}
        {soundBlocked && sound && (
          <div role="status" className="kk-sound-blocked">
            <VolumeX size={18} aria-hidden="true" />
            <span>The browser is blocking the new-ticket bell until you tap once.</span>
            <button
              type="button"
              onClick={() =>
                void unlockAudio().then((ok) => {
                  setSoundBlocked(!ok);
                  if (ok) playKitchenBell("kitchen");
                })
              }
            >
              Enable sound
            </button>
          </div>
        )}
        {stale && (
          <p role="status" className="kk-stale">
            <WifiOff size={16} aria-hidden="true" /> No verified ticket snapshot for {contactAge}{" "}
            seconds. Tickets may be out of date — use Sync before relying on this screen.
          </p>
        )}
        {connection !== "live" && (
          <p
            role="alert"
            className="rounded-xl border border-orange-300 bg-orange-50 p-3 text-sm text-orange-950 dark:border-orange-800 dark:bg-orange-950/30 dark:text-orange-200"
          >
            Connection: {connection}. Do not assume an action succeeded while offline. Ticket
            changes require a confirmed server response.
          </p>
        )}
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-950 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200"
          >
            {error}
            <button type="button" onClick={() => setError("")} className="min-h-10 px-2 underline">
              Dismiss
            </button>
          </div>
        )}
        <div className="kk-section-heading kk-station-heading">
          <div>
            <p className="text-xs font-black tracking-[.16em] text-orange-700 uppercase dark:text-amber-400">
              Prep stations
            </p>
            <h2 className="text-3xl font-extrabold tracking-tight">
              {selected === "all"
                ? "All stations"
                : (station?.name ?? "Station assignment required")}
            </h2>
            <p className="mt-1 text-xs text-stone-600 dark:text-stone-400">
              Last reconciled: {lastSync ? formatClock(lastSync, timezone) : "Not connected"} · All
              changes saved on the server
            </p>
          </div>
        </div>
        {snapshot.stations.length > 0 && (
          <nav id="station-rail" aria-label="Kitchen stations" className="kk-stations">
            {canManage && (
              <button
                type="button"
                aria-pressed={selected === "all"}
                onClick={() => setSelected("all")}
                className={"kk-station-tab" + (selected === "all" ? " is-selected" : "")}
              >
                All stations <span>{allPending}</span>
              </button>
            )}
            {snapshot.stations.map((s) => (
              <button
                type="button"
                key={s.id}
                aria-pressed={station?.id === s.id}
                onClick={() => setSelected(s.id)}
                className={"kk-station-tab" + (station?.id === s.id ? " is-selected" : "")}
              >
                {s.name}
                <span>{overview.find((item) => item.id === s.id)?.queued ?? 0} queued</span>
                {(overview.find((item) => item.id === s.id)?.oldestMinutes ?? 0) >=
                  KITCHEN_OVERDUE_MINUTES && <em className="kk-tab-overdue">Overdue</em>}
              </button>
            ))}
          </nav>
        )}
        {selected !== "all" && allDay.length > 0 && (
          <section aria-label="All-day outstanding preparation counts" className="kk-all-day">
            <h3 className="text-sm font-extrabold">All-day · Remaining to prepare</h3>
            <p className="mt-1 text-xs text-stone-500 dark:text-stone-400">
              Live outstanding quantities on this station; completed tickets are excluded.
            </p>
            <ul className="kk-all-day-list">
              {allDay.map(([name, quantity]) => (
                <li key={name} className="kk-all-day-item">
                  <span className="font-extrabold text-orange-700 tabular-nums dark:text-amber-400">
                    {quantity} ×
                  </span>{" "}
                  {name}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section
          aria-label="Station ticket board"
          className="kk-workspace kk-fade"
          style={{ "--kk-delay": "0.16s" } as React.CSSProperties}
        >
          <div className="kk-section-heading">
            <div>
              <span className="kk-eyebrow">02 / STATION TICKETS</span>
              <h2>Preparation rail.</h2>
            </div>
            <span>
              {selected === "all"
                ? "All authorized stations"
                : (station?.name ?? "Choose a station")}{" "}
              · oldest ticket first
            </span>
          </div>
          <div className="kk-mobile-lanes" role="group" aria-label="Filter preparation lanes">
            {(
              [
                { key: "all", label: "All" },
                { key: "queued", label: "To prepare" },
                { key: "preparing", label: "Preparing" },
                { key: "complete", label: "Completed" },
              ] as const
            ).map((lane) => (
              <button
                type="button"
                key={lane.key}
                aria-pressed={mobileLane === lane.key}
                onClick={() => setMobileLane(lane.key)}
              >
                {lane.label}
                {lane.key !== "all" && <span>{groups[lane.key].length}</span>}
              </button>
            ))}
          </div>
          <div className="kk-lanes">
            {lanes.map((lane) => {
              const Icon = lane.icon;
              return (
                <div
                  key={lane.key}
                  className={
                    "kk-lane kk-lane-" +
                    lane.key +
                    (mobileLane !== "all" && mobileLane !== lane.key ? " kk-mobile-hidden" : "")
                  }
                >
                  <h3 className="kk-lane-heading">
                    <span className="kk-lane-label">
                      <Icon size={20} className="text-orange-600 dark:text-amber-400" />
                      {lane.title}
                    </span>
                    <span className="kk-lane-count">{groups[lane.key].length}</span>
                  </h3>
                  <div className="kk-ticket-list">
                    {groups[lane.key].map((w) => (
                      <Ticket
                        key={w.id}
                        work={w}
                        stationName={
                          snapshot.stations.find((entry) => entry.id === w.stationId)?.name ??
                          "Assigned station"
                        }
                        now={now}
                        busy={busy === w.id || connection !== "live" || stale}
                        onAction={action}
                        beam={beams.get(w.id)}
                        entering={entering.has(w.id)}
                        shimmer={lane.key === "queued" && w.id === groups.queued[0]?.id}
                      />
                    ))}
                    {groups[lane.key].length === 0 && (
                      <p className="kk-lane-empty">No {lane.title.toLowerCase()} items</p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
        {canManage && (
          <KitchenExpeditor
            base={base}
            enabled={snapshot.enabled}
            cursor={snapshot.cursor}
            work={snapshot.work}
            stations={snapshot.stations}
            timezone={timezone}
          />
        )}
        {canManage &&
          snapshot.work.some((w) => w.status === "queued" || w.status === "preparing") && (
            <details className="kk-transfer-panel">
              <summary>Transfer an active ticket</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void moveWork();
                }}
                className="space-y-3"
              >
                <h3 className="font-extrabold">Transfer an active ticket</h3>
                <p className="text-xs text-stone-600 dark:text-stone-300">
                  An auditable transfer keeps the same ticket and its original work history.
                  Completed work cannot be moved.
                </p>
                <label htmlFor="reassign-work" className="block text-sm font-medium">
                  Ticket
                </label>
                <select
                  id="reassign-work"
                  required
                  value={reassignWork}
                  onChange={(e) => setReassignWork(e.target.value)}
                  className="min-h-12 w-full rounded-xl border border-stone-300 bg-transparent px-3 dark:border-stone-600"
                >
                  <option value="">Select active ticket</option>
                  {snapshot.work
                    .filter((w) => w.status === "queued" || w.status === "preparing")
                    .map((w) => (
                      <option key={w.id} value={w.id}>
                        #{w.orderNumber} · {w.dishName} ·{" "}
                        {snapshot.stations.find((st) => st.id === w.stationId)?.name}
                      </option>
                    ))}
                </select>
                <label htmlFor="reassign-station" className="block text-sm font-medium">
                  Move to
                </label>
                <select
                  id="reassign-station"
                  required
                  value={reassignStation}
                  onChange={(e) => setReassignStation(e.target.value)}
                  className="min-h-12 w-full rounded-xl border border-stone-300 bg-transparent px-3 dark:border-stone-600"
                >
                  <option value="">Choose another station</option>
                  {snapshot.stations
                    .filter(
                      (st) => st.id !== snapshot.work.find((w) => w.id === reassignWork)?.stationId
                    )
                    .map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name}
                      </option>
                    ))}
                </select>
                <label htmlFor="reassign-reason" className="block text-sm font-medium">
                  Reason for transfer
                </label>
                <input
                  id="reassign-reason"
                  required
                  minLength={5}
                  maxLength={500}
                  value={reassignReason}
                  onChange={(e) => setReassignReason(e.target.value)}
                  placeholder="e.g. Grill station temporarily unavailable"
                  className="min-h-12 w-full rounded-xl border border-stone-300 bg-transparent px-3 dark:border-stone-600"
                />
                <button
                  type="submit"
                  disabled={
                    !!busy ||
                    connection !== "live" ||
                    stale ||
                    !reassignWork ||
                    !reassignStation ||
                    reassignReason.trim().length < 5
                  }
                  className="min-h-11 rounded-xl bg-orange-600 px-4 font-bold text-white disabled:opacity-50"
                >
                  Transfer ticket
                </button>
              </form>
            </details>
          )}
        <p className="kk-footnote">
          Station completion does not mark an order Ready for guests. Only an authorized person can
          release an order after its Final Check. All live actions are verified by the server.
        </p>
      </div>
      {canManage && (
        <KitchenSetupModal
          open={showSettings}
          onOpenChange={setShowSettings}
          outletName={outletName}
          snapshot={snapshot}
          dishes={menuDishes}
          onCommand={setupCommand}
        />
      )}
    </main>
  );
}
