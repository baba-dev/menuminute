"use client";

import { useEffect } from "react";
import { isAndroidWebView } from "@/lib/android-native";
import {
  androidPushStatus,
  postAndroidPush,
  requestAndroidRegistration,
  resetAndroidPush,
} from "@/lib/android-push-client";

/** No permission prompts or registration on a device that has not explicitly opted in. */
export function AndroidPushSync() {
  useEffect(() => {
    if (!isAndroidWebView()) return;
    let disposed = false;
    let running = false;
    let lastAttempt = 0;
    const sync = async () => {
      if (disposed || running || Date.now() - lastAttempt < 60_000) return;
      running = true;
      lastAttempt = Date.now();
      try {
        const status = await androidPushStatus();
        if (!status?.configured || !status.active || status.permission !== "granted" || disposed)
          return;
        const registration = await requestAndroidRegistration(false);
        if (disposed) return;
        const result = await postAndroidPush({ action: "rotate", ...registration });
        if (result.active === false && !disposed) await resetAndroidPush();
      } catch {
        // No disruption to the live workspace. Retry at a later foreground event.
      } finally {
        running = false;
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void sync();
    };
    void sync();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, []);
  return null;
}
