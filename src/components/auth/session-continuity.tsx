"use client";

import { useEffect } from "react";
import { isAndroidWebView } from "@/lib/android-native";
import { finishAndroidSignOut } from "@/lib/android-session-client";
import {
  ANDROID_SESSION_CHECK_INTERVAL_MS,
  SESSION_CONTINUITY_INTERVAL_MS,
  SESSION_CONTINUITY_MIN_GAP_MS,
} from "@/lib/auth-session-policy";

/**
 * Best-effort browser-side session renewal. The ordinary get-session endpoint is
 * same-origin, sets its own signed HttpOnly cookie and verifies PostgreSQL state.
 * Server Component reads cannot reliably forward their Set-Cookie to the browser.
 * Android clears shared-device state on a confirmed null response only; no logout on network/5xx failures.
 */
export function SessionContinuity() {
  useEffect(() => {
    const android = isAndroidWebView();
    let lastAttempt = 0;
    let inFlight = false;
    let disposed = false;
    let activeRequest: AbortController | null = null;
    async function refresh() {
      if (
        disposed ||
        inFlight ||
        !navigator.onLine ||
        document.visibilityState !== "visible" ||
        Date.now() - lastAttempt < SESSION_CONTINUITY_MIN_GAP_MS
      )
        return;
      lastAttempt = Date.now();
      inFlight = true;
      const controller = new AbortController();
      activeRequest = controller;
      const timeout = window.setTimeout(() => controller.abort(), 12_000);
      try {
        const response = await fetch("/api/auth/get-session", {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
          headers: { accept: "application/json" },
        });
        // Only an explicit successful null response proves loss of session.
        if (android && response.ok) {
          const current: unknown = await response.json();
          if (!disposed && !controller.signal.aborted && current === null)
            await finishAndroidSignOut();
        }
      } catch {
        // A network error never proves that the session expired.
      } finally {
        window.clearTimeout(timeout);
        activeRequest = null;
        inFlight = false;
      }
    }
    void refresh();
    const onFocus = () => void refresh();
    const timer = window.setInterval(
      onFocus,
      android ? ANDROID_SESSION_CHECK_INTERVAL_MS : SESSION_CONTINUITY_INTERVAL_MS
    );
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      disposed = true;
      activeRequest?.abort();
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, []);
  return null;
}
