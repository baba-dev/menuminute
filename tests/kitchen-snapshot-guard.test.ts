import { describe, expect, it } from "vitest";
import { parseKitchenSnapshot, shouldApplyKitchenGet } from "../src/modules/kitchen/snapshot-guard";

const snapshot = {
  cursor: 17,
  enabled: true,
  workOverflow: false,
  work: [
    {
      id: "w1",
      orderId: "o1",
      orderNumber: 125,
      stationId: "grill",
      dishName: "Paneer Tikka",
      quantity: 1,
      version: 2,
      status: "preparing",
      createdAt: new Date(0).toISOString(),
      updatedAt: new Date(0).toISOString(),
      selectedOptions: [],
    },
  ],
  routes: [],
  members: [],
  stations: [{ id: "grill", name: "Grill", active: true, position: 0 }],
};

describe("B7 kitchen payload and freshness fences", () => {
  it("accepts an intact authorized ticket snapshot", () => {
    expect(parseKitchenSnapshot(snapshot).cursor).toBe(17);
  });
  it("rejects malformed, negative, non-finite or incomplete tickets rather than marking the board live", () => {
    expect(() => parseKitchenSnapshot({ ...snapshot, cursor: Number.NaN })).toThrow();
    expect(() => parseKitchenSnapshot({ ...snapshot, cursor: -1 })).toThrow();
    expect(() => parseKitchenSnapshot({ ...snapshot, work: [{}] })).toThrow();
    expect(() => parseKitchenSnapshot({ ...snapshot, stations: null })).toThrow();
  });
  it("ignores older responses and same-cursor GETs started before a new SSE", () => {
    expect(shouldApplyKitchenGet(4, 5, 20, 20)).toBe(false);
    expect(shouldApplyKitchenGet(4, 5, 19, 20)).toBe(false);
    expect(shouldApplyKitchenGet(4, 5, 21, 20)).toBe(true);
    expect(shouldApplyKitchenGet(5, 5, 20, 20)).toBe(true);
  });
});
