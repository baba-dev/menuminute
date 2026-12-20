import { describe, it, expect } from "vitest";
import { resolveOrderStatusFilter } from "../src/modules/orders/service";

describe("order list status filter", () => {
  it("expands groups and gives active work the larger window", () => {
    expect(resolveOrderStatusFilter(undefined)).toBeNull();
    expect(resolveOrderStatusFilter("active")).toEqual({
      statuses: ["pending", "accepted", "preparing", "ready"],
      limit: 400,
    });
    expect(resolveOrderStatusFilter("completed")?.limit).toBe(100);
    expect(resolveOrderStatusFilter("cancelled")?.statuses).toEqual([
      "rejected",
      "cancelled",
      "expired",
    ]);
  });

  it("accepts a single known status", () => {
    expect(resolveOrderStatusFilter("pending")).toEqual({ statuses: ["pending"], limit: 400 });
    expect(resolveOrderStatusFilter("served")).toEqual({ statuses: ["served"], limit: 100 });
  });

  it.each(["foo", "PENDING", "pending,ready", "__proto__", "constructor", "toString"])(
    "rejects %s with a validation error instead of reaching SQL",
    (value) => {
      expect(() => resolveOrderStatusFilter(value)).toThrowError(
        expect.objectContaining({ statusCode: 422 })
      );
    }
  );
});
