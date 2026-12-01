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

  it("releases the lane even if the transport ignores abort", async () => {
    vi.useFakeTimers();
    const lane = new SnapshotReadLane();
    const stuck = lane.read(() => new Promise<void>(() => {}));
    const expired = expect(stuck).rejects.toThrow("Snapshot read cancelled or timed out");
    await vi.advanceTimersByTimeAsync(12_000);
    await expired;
    const next = vi.fn(async () => {});
    await lane.read(next);
    expect(next).toHaveBeenCalledOnce();
  });

  it("aborts an overdue read and prevents scope-cancelled follow-up work", async () => {
    vi.useFakeTimers();
    const lane = new SnapshotReadLane();
    const read = (signal: AbortSignal) =>
      new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve()));
    const a = lane.read(read);
    const expired = expect(a).rejects.toThrow("Snapshot read cancelled or timed out");
    await vi.advanceTimersByTimeAsync(12_000);
    await expired;
    const b = lane.read(read);
    await Promise.resolve();
    const follow = vi.fn(async () => {});
    const c = expect(lane.read(follow, true)).rejects.toThrow("Snapshot read cancelled");
    const cancelled = expect(b).rejects.toThrow("Snapshot read cancelled or timed out");
    lane.cancel();
    await Promise.all([cancelled, c]);
    expect(follow).not.toHaveBeenCalled();
  });
});
