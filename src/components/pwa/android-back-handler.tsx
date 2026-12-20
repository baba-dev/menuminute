"use client";

import { useEffect } from "react";
import { isAndroidWebView } from "@/lib/android-native";

export const ANDROID_BACK_EVENT = "menuminute:android-back";
export type AndroidBackOutcome = "handled" | "unhandled" | "blocked";

type BackWindow = Window & { MenuMinuteAndroidBack?: () => AndroidBackOutcome };

/**
 * The trusted main-frame WebView asks first before traversing browser history.
 * Native code is responsible for the history fallback; JavaScript never does it
 * here, preventing one gesture from causing two separate navigations.
 */
export function dispatchAndroidBack(doc: Document): AndroidBackOutcome {
  const dialogs = Array.from(
    doc.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')
  ).filter(
    (dialog) =>
      !dialog.hidden &&
      dialog.getAttribute("aria-hidden") !== "true" &&
      dialog.getAttribute("data-state") !== "closed"
  );
  const top = dialogs.at(-1);
  if (top) {
    // A modal owns Back. Try its explicit close control; otherwise dispatch
    // Escape for Radix. Do not navigate beneath a non-dismissible modal.
    const close = top.querySelector<HTMLElement>(
      '[data-android-close], [data-radix-dialog-close], button[aria-label^="Close"]'
    );
    if (close && !close.hasAttribute("disabled")) close.click();
    else
      top.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          code: "Escape",
          bubbles: true,
          cancelable: true,
        })
      );
    return "handled";
  }
  const event = new Event(ANDROID_BACK_EVENT, { cancelable: true });
  doc.dispatchEvent(event);
  return event.defaultPrevented ? "handled" : "unhandled";
}

export function AndroidBackHandler() {
  useEffect(() => {
    if (!isAndroidWebView()) return;
    const owner = window as BackWindow;
    document.documentElement.dataset.nativeShell = "android";
    const handler = () => dispatchAndroidBack(document);
    owner.MenuMinuteAndroidBack = handler;
    return () => {
      if (owner.MenuMinuteAndroidBack === handler) delete owner.MenuMinuteAndroidBack;
      delete document.documentElement.dataset.nativeShell;
    };
  }, []);
  return null;
}
