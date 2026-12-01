import { afterEach, describe, expect, it, vi } from "vitest";
import { SnapshotReadLane } from "../src/lib/pwa/read-lane";

afterEach(() => vi.useRealTimers());

describe("snapshot read lane", () => {
  it("coalesces concurrent reads but refreshes again after a command", async () => {
    const lane = new SnapshotReadLane();
    let release!: () => void;
    const first = vi.fn(() => new Promise<void>((resolve) => (release = resolve)));
    const next = vi.fn(async () => {});
    const a = lane.read(first);
    const b = lane.read(next);
    const c = lane.read(next, true);
    await Promise.resolve();
    expect(first).toHaveBeenCalledOnce();
    expect(next).not.toHaveBeenCalled();
    release();
    await Promise.all([a, b, c]);
    expect(next).toHaveBeenCalledOnce();
  });

  it("aborts an overdue read and prevents scope-cancelled follow-up work", async () => {
    vi.useFakeTimers();
    const lane = new SnapshotReadLane();
    const read = (signal: AbortSignal) =>
      new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    const a = lane.read(read);
    await vi.advanceTimersByTimeAsync(12_000);
    await a;
    const b = lane.read(read);
    await Promise.resolve();
    const follow = vi.fn(async () => {});
    const c = lane.read(follow, true);
    lane.cancel();
    await Promise.all([b, c]);
    expect(follow).not.toHaveBeenCalled();
  });
});
