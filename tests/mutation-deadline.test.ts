import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MutationOutcomeUnknownError,
  fetchMutationWithDeadline,
} from "../src/lib/pwa/mutation-deadline";

afterEach(() => vi.unstubAllGlobals());

describe("B7 mutation deadline", () => {
  it("performs exactly one POST and returns its confirmed response", async () => {
    const mock = vi.fn(async () => new Response("ok", { status: 200 }));
    vi.stubGlobal("fetch", mock);
    expect((await fetchMutationWithDeadline("/test", { method: "POST" })).status).toBe(200);
    expect(mock).toHaveBeenCalledOnce();
  });
  it("never retries when a sent POST fails on the network", async () => {
    const mock = vi.fn(async () => {
      throw new TypeError("network failure");
    });
    vi.stubGlobal("fetch", mock);
    await expect(fetchMutationWithDeadline("/test", { method: "POST" })).rejects.toBeInstanceOf(
      TypeError
    );
    expect(mock).toHaveBeenCalledOnce();
  });
  it("expires a stalled POST after one attempt without replay", async () => {
    vi.useFakeTimers();
    try {
      const mock = vi.fn(() => new Promise<Response>(() => undefined));
      vi.stubGlobal("fetch", mock);
      const pending = fetchMutationWithDeadline("/test", { method: "POST" }, 1000);
      const assertion = expect(pending).rejects.toBeInstanceOf(MutationOutcomeUnknownError);
      await vi.advanceTimersByTimeAsync(1000);
      await assertion;
      expect(mock).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });
  it("fails closed on invalid timeouts rather than issuing a request", async () => {
    const mock = vi.fn();
    vi.stubGlobal("fetch", mock);
    await expect(fetchMutationWithDeadline("/test", { method: "POST" }, 0)).rejects.toThrow(
      "Invalid mutation deadline"
    );
    expect(mock).not.toHaveBeenCalled();
    expect(new MutationOutcomeUnknownError().name).toBe("MutationOutcomeUnknownError");
  });
});
