// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ANDROID_BACK_EVENT,
  dispatchAndroidBack,
} from "../src/components/pwa/android-back-handler";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("Android back coordination", () => {
  it("leaves browser history to native when no overlay or draft owns Back", () => {
    expect(dispatchAndroidBack(document)).toBe("unhandled");
  });

  it("dismisses an explicit modal and does not also traverse history", () => {
    document.body.innerHTML =
      '<div role="dialog" data-state="open"><button aria-label="Close More">Close</button></div>';
    const close = document.querySelector("button")!;
    const click = vi.spyOn(close, "click");
    expect(dispatchAndroidBack(document)).toBe("handled");
    expect(click).toHaveBeenCalledOnce();
  });

  it("never navigates underneath a dialog with no dismissal control", () => {
    document.body.innerHTML = '<div role="alertdialog" data-state="open">Confirm purchase</div>';
    expect(dispatchAndroidBack(document)).toBe("handled");
  });

  it("allows the POS or another editor to consume Back exactly once", () => {
    let received = 0;
    const listener = (event: Event) => {
      received++;
      event.preventDefault();
    };
    document.addEventListener(ANDROID_BACK_EVENT, listener);
    try {
      expect(dispatchAndroidBack(document)).toBe("handled");
      expect(received).toBe(1);
    } finally {
      document.removeEventListener(ANDROID_BACK_EVENT, listener);
    }
  });
});
