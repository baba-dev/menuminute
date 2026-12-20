"use client";

import { useEffect } from "react";
import {
  isAndroidWebView,
  nativePort,
  nativeRequest,
  type AndroidNativeWindow,
} from "@/lib/android-native";

/**
 * Captures the first React root mount on a native launch. It is NOT a promise
 * of interactive dashboard/POS readiness or of successful server data loading.
 * No route, account, outlet, token or user data is sent to the Android bridge.
 */
export function AndroidReadinessMark() {
  useEffect(() => {
    if (!isAndroidWebView()) return;
    const port = nativePort(window as unknown as AndroidNativeWindow);
    if (!port) return;
    void nativeRequest(port, "diagnostics.stage", { stage: "react-root" }, 3000).catch(
      () => undefined
    );
  }, []);
  return null;
}
