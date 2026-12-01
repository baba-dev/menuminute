"use client";
import { useEffect, useState } from "react";

type WakeLockSentinelLike = {
  release: () => Promise<void>;
  addEventListener?: (type: "release", listener: () => void) => void;
};
type WakeLockApi = { request: (type: "screen") => Promise<WakeLockSentinelLike> };
const wakeLockApi = (): WakeLockApi | null =>
  typeof navigator !== "undefined" && "wakeLock" in navigator
    ? (navigator as unknown as { wakeLock: WakeLockApi }).wakeLock
    : null;

/**
 * Keeps the screen awake while `active` (a tablet at the pass must not sleep mid-service).
 * The browser drops the lock whenever the tab is hidden, so it is re-acquired on return.
 * Unsupported browsers and refusals (low battery, policy) degrade silently: `supported`
 * lets the UI hide the control and `held` reports what is really in effect.
 */
export function useWakeLock(active: boolean) {
  const [supported, setSupported] = useState(false);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setSupported(wakeLockApi() !== null));
    return () => cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    const api = wakeLockApi();
    if (!active || !api) {
      const frame = requestAnimationFrame(() => setHeld(false));
      return () => cancelAnimationFrame(frame);
    }
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    let acquiring = false;
    const releaseCurrent = () => {
      const previous = sentinel;
      sentinel = null;
      if (previous) void previous.release().catch(() => {});
      setHeld(false);
    };
    const acquire = async () => {
      if (cancelled || acquiring || sentinel || document.visibilityState !== "visible") return;
      acquiring = true;
      try {
        const acquired = await api.request("screen");
        if (cancelled || document.visibilityState !== "visible") {
          void acquired.release().catch(() => {});
        } else {
          sentinel = acquired;
          // Android may revoke the wake lock for power or policy reasons without
          // hiding the tab. Never keep telling staff the screen is held awake.
          acquired.addEventListener?.("release", () => {
            if (cancelled || sentinel !== acquired) return;
            sentinel = null;
            setHeld(false);
          });
          setHeld(true);
        }
      } catch {
        if (!cancelled) setHeld(false);
      } finally {
        acquiring = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void acquire();
      else releaseCurrent();
    };
    void acquire();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      const previous = sentinel;
      sentinel = null;
      if (previous) void previous.release().catch(() => {});
    };
  }, [active]);
  return { supported, held };
}
