// @vitest-environment jsdom

import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APP_PROMO_DELAY_MS,
  APP_PROMO_DISMISSED_AT,
  AppPromoPopup,
} from "../src/components/app-promo/app-promo-popup";
import { PLAY_STORE_URL } from "../src/lib/pwa/play-store";

function setUserAgent(value: string) {
  Object.defineProperty(navigator, "userAgent", { configurable: true, value });
}

describe("App promo popup", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn(() => ({ matches: false })),
    });
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute("open", "");
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute("open");
    };
    setUserAgent("Mozilla/5.0 (X11; Linux x86_64) Chrome/130");
  });
  afterEach(() => vi.useRealTimers());

  it("waits before appearing", () => {
    render(<AppPromoPopup />);
    act(() => vi.advanceTimersByTime(APP_PROMO_DELAY_MS - 1000));
    expect(screen.queryByTestId("app-promo")).toBeNull();
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole("heading", { name: /in your pocket/i })).toBeTruthy();
  });

  it("links Android visitors to Google Play", () => {
    setUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile");
    render(<AppPromoPopup />);
    act(() => vi.advanceTimersByTime(APP_PROMO_DELAY_MS));
    expect(screen.getByRole("link", { name: "Get it on Google Play" }).getAttribute("href")).toBe(
      PLAY_STORE_URL
    );
  });

  it("sends other visitors to the install guide", () => {
    render(<AppPromoPopup />);
    act(() => vi.advanceTimersByTime(APP_PROMO_DELAY_MS));
    expect(screen.getByRole("link", { name: "See how to get the app" }).getAttribute("href")).toBe(
      "/app"
    );
  });

  it("remembers dismissal and stays quiet afterwards", () => {
    const first = render(<AppPromoPopup />);
    act(() => vi.advanceTimersByTime(APP_PROMO_DELAY_MS));
    fireEvent.click(screen.getByRole("button", { name: "Maybe later" }));
    expect(Number(localStorage.getItem(APP_PROMO_DISMISSED_AT))).toBeGreaterThan(0);
    first.unmount();

    render(<AppPromoPopup />);
    act(() => vi.advanceTimersByTime(APP_PROMO_DELAY_MS * 2));
    expect(screen.queryByTestId("app-promo")).toBeNull();
  });

  it("never interrupts an automated browser", () => {
    Object.defineProperty(navigator, "webdriver", { configurable: true, value: true });
    render(<AppPromoPopup />);
    act(() => vi.advanceTimersByTime(APP_PROMO_DELAY_MS * 2));
    expect(screen.queryByTestId("app-promo")).toBeNull();
    Object.defineProperty(navigator, "webdriver", { configurable: true, value: false });
  });

  it("never shows inside an installed app", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({ matches: query.includes("standalone") })),
    });
    render(<AppPromoPopup />);
    act(() => vi.advanceTimersByTime(APP_PROMO_DELAY_MS * 2));
    expect(screen.queryByTestId("app-promo")).toBeNull();
  });
});
