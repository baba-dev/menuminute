import { describe, it, expect, vi } from "vitest";
import type { Pool } from "pg";
import { runDispatchTick, type Enqueuer } from "../src/modules/jobs/worker";

const queue: Enqueuer = { add: vi.fn() };

/** A pool whose claim query returns no events, and whose direct queries use `direct`. */
function fakePool(direct: () => Promise<unknown>) {
  const client = { query: vi.fn().mockResolvedValue({ rows: [] }), release: vi.fn() };
  const connect = vi.fn().mockResolvedValue(client);
  return { pool: { query: vi.fn(direct), connect } as unknown as Pool, connect };
}

describe("durable dispatcher tick", () => {
  it("still dispatches the outbox when the expiry sweep fails", async () => {
    const { pool, connect } = fakePool(() => Promise.reject(new Error("expiry failed")));
    const log = vi.fn();
    const result = await runDispatchTick(pool, queue, queue, log);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ expired: false, dispatched: true });
    expect(log).toHaveBeenCalledExactlyOnceWith("Pending order expiry unavailable");
  });

  it("still sweeps expiry when dispatch fails, without throwing", async () => {
    const { pool, connect } = fakePool(() => Promise.resolve({ rows: [] }));
    connect.mockRejectedValueOnce(new Error("pool exhausted"));
    const log = vi.fn();
    const result = await runDispatchTick(pool, queue, queue, log);
    expect(pool.query).toHaveBeenCalledWith("select app_private.expire_pending_orders()");
    expect(result).toEqual({ expired: true, dispatched: false });
    expect(log).toHaveBeenCalledExactlyOnceWith("Durable dispatcher unavailable");
  });

  it("is quiet when both succeed", async () => {
    const { pool } = fakePool(() => Promise.resolve({ rows: [] }));
    const log = vi.fn();
    expect(await runDispatchTick(pool, queue, queue, log)).toEqual({
      expired: true,
      dispatched: true,
    });
    expect(log).not.toHaveBeenCalled();
  });
});
