import type { KitchenSnapshot } from "@/modules/kitchen/service";

const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const id = (value: unknown) => typeof value === "string" && value.length > 0 && value.length <= 180;
const natural = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

function workValid(value: unknown): boolean {
  if (!record(value)) return false;
  return (
    id(value.id) &&
    id(value.stationId) &&
    id(value.orderId) &&
    typeof value.dishName === "string" &&
    typeof value.orderNumber === "number" &&
    Number.isSafeInteger(value.orderNumber) &&
    natural(value.version) &&
    typeof value.quantity === "number" &&
    natural(value.quantity) &&
    value.quantity > 0 &&
    ["queued", "preparing", "complete", "cancelled"].includes(String(value.status)) &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    Array.isArray(value.selectedOptions) &&
    value.selectedOptions.length <= 100 &&
    value.selectedOptions.every(
      (option) =>
        record(option) &&
        typeof option.groupName === "string" &&
        typeof option.optionName === "string"
    )
  );
}

/** Treat both SSE payloads and GET responses as untrusted. No partial board update on invalid data. */
export function parseKitchenSnapshot(value: unknown): KitchenSnapshot {
  if (
    !record(value) ||
    !natural(value.cursor) ||
    typeof value.enabled !== "boolean" ||
    typeof value.workOverflow !== "boolean" ||
    !Array.isArray(value.work) ||
    !Array.isArray(value.stations) ||
    !Array.isArray(value.routes) ||
    !Array.isArray(value.members) ||
    value.work.length > 2000 ||
    value.stations.length > 500 ||
    value.routes.length > 3000 ||
    value.members.length > 2000 ||
    !value.work.every(workValid) ||
    !value.stations.every(
      (station: unknown) =>
        record(station) &&
        id(station.id) &&
        typeof station.name === "string" &&
        typeof station.active === "boolean" &&
        natural(station.position)
    ) ||
    !value.routes.every(
      (route: unknown) =>
        record(route) && id(route.dishId) && id(route.stationId) && natural(route.ruleVersion)
    ) ||
    !value.members.every(
      (member: unknown) =>
        record(member) &&
        id(member.id) &&
        typeof member.name === "string" &&
        Array.isArray(member.stationIds) &&
        member.stationIds.every(id)
    )
  ) {
    throw new Error("Invalid kitchen snapshot; refresh authorized ticket data");
  }
  return value as KitchenSnapshot;
}

/** A GET started before a newer SSE must never overwrite that live authoritative snapshot. */
export function shouldApplyKitchenGet(
  startedEpoch: number,
  verifiedEpoch: number,
  incomingCursor: number,
  currentCursor: number
): boolean {
  return (
    incomingCursor >= currentCursor &&
    (startedEpoch === verifiedEpoch || incomingCursor > currentCursor)
  );
}
