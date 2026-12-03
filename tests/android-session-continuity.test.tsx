// @vitest-environment jsdom
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionContinuity } from "../src/components/auth/session-continuity";
import { ANDROID_SESSION_CHECK_INTERVAL_MS } from "../src/lib/auth-session-policy";

const { finish, android } = vi.hoisted(() => ({
  finish: vi.fn().mockResolvedValue(true),
  android: vi.fn().mockReturnValue(true),
}));
vi.mock("@/lib/android-native", () => ({ isAndroidWebView: android }));
vi.mock("@/lib/android-session-client", () => ({ finishAndroidSignOut: finish }));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Android foreground session checks", () => {
  it("checks a continuously visible terminal every minute and clears confirmed revocation", async () => {
    vi.useFakeTimers();
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    android.mockReturnValue(true);
    const fetchSession = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => ({ user: { id: "operator" } }) })
      .mockResolvedValueOnce({ ok: true, json: async () => null });
    vi.stubGlobal("fetch", fetchSession);
    render(<SessionContinuity />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(fetchSession).toHaveBeenCalledTimes(1);
    expect(finish).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ANDROID_SESSION_CHECK_INTERVAL_MS);
    });
    expect(fetchSession).toHaveBeenCalledTimes(2);
    expect(finish).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });

  it("does not reset an account on failed requests or an unmounted check", async () => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    android.mockReturnValue(true);
    let settle!: (value: null) => void;
    const body = new Promise<null>((resolve) => {
      settle = resolve;
    });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: () => body }));
    const page = render(<SessionContinuity />);
    await act(async () => {});
    page.unmount();
    await act(async () => settle(null));
    expect(finish).not.toHaveBeenCalled();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("network unavailable")));
    render(<SessionContinuity />);
    await act(async () => {});
    expect(finish).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});
