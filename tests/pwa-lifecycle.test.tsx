// @vitest-environment jsdom

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PwaLifecycle } from "../src/components/pwa/pwa-lifecycle";

class InstallPromptEvent extends Event {
  prompt = vi.fn(async () => undefined);
  userChoice = Promise.resolve({ outcome: "accepted" as const, platform: "web" });
}

describe("PWA lifecycle UI", () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn(() => ({ matches: false })),
    });
    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    Object.defineProperty(navigator, "platform", { configurable: true, value: "Linux" });
  });

  it("offers and invokes the browser install prompt", async () => {
    render(<PwaLifecycle />);
    const prompt = new InstallPromptEvent("beforeinstallprompt", { cancelable: true });
    act(() => window.dispatchEvent(prompt));

    fireEvent.click(await screen.findByRole("button", { name: "Install app" }));
    await waitFor(() => expect(prompt.prompt).toHaveBeenCalledOnce());
  });

  it("announces loss and restoration of connectivity", async () => {
    render(<PwaLifecycle />);
    Object.defineProperty(navigator, "onLine", { configurable: true, value: false });
    act(() => window.dispatchEvent(new Event("offline")));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Live actions and ordering are unavailable"
    );

    Object.defineProperty(navigator, "onLine", { configurable: true, value: true });
    act(() => window.dispatchEvent(new Event("online")));
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
  });

  it("sends Android browsers to Google Play instead of installing the PWA", async () => {
    Object.defineProperty(navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile",
    });
    render(<PwaLifecycle />);
    const prompt = new InstallPromptEvent("beforeinstallprompt", { cancelable: true });
    act(() => window.dispatchEvent(prompt));

    const link = await screen.findByRole("link", { name: "Get it on Google Play" });
    expect(link.getAttribute("href")).toBe(
      "https://play.google.com/store/apps/details?id=com.bababuilds.menuminute"
    );
    expect(screen.queryByRole("button", { name: "Install app" })).toBeNull();
    expect(prompt.prompt).not.toHaveBeenCalled();
    Object.defineProperty(navigator, "userAgent", { configurable: true, value: "jsdom" });
  });

  it("remembers an install dismissal instead of repeatedly interrupting", async () => {
    render(<PwaLifecycle />);
    act(() =>
      window.dispatchEvent(new InstallPromptEvent("beforeinstallprompt", { cancelable: true }))
    );
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }));
    expect(screen.queryByText("Keep your menu workspace close")).not.toBeInTheDocument();
    expect(Number(localStorage.getItem("menuminute:pwa-install-dismissed-at"))).toBeGreaterThan(0);
  });
});
