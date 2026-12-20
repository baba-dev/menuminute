import { describe, expect, it } from "vitest";
import {
  PUBLISH_BLOCKERS,
  isPublishBlockerId,
  publishBlockerFromMessage,
  publishPreflight,
} from "@/modules/menu-product/publish-blockers";
import { PublishBlockedError, serializeError } from "@/lib/errors";

describe("publish blockers", () => {
  it("maps each database refusal to actionable guidance", () => {
    expect(publishBlockerFromMessage("Active dish required")?.id).toBe("no_active_dish");
    expect(publishBlockerFromMessage("Approved scoped media required")?.id).toBe(
      "media_not_approved"
    );
    expect(publishBlockerFromMessage("Currency mismatch")?.id).toBe("currency_mismatch");
    for (const b of Object.values(PUBLISH_BLOCKERS)) expect(b.steps.length).toBeGreaterThan(0);
  });
  it("ignores unknown messages and non-strings", () => {
    expect(publishBlockerFromMessage("Forbidden")).toBeNull();
    expect(publishBlockerFromMessage(undefined)).toBeNull();
    expect(isPublishBlockerId("toString")).toBe(false);
    expect(isPublishBlockerId("no_active_dish")).toBe(true);
  });
  it("serializes the blocker id for the client", () => {
    const body = serializeError(new PublishBlockedError("t", "no_active_dish"), false);
    expect(body).toEqual({ message: "t", code: "PUBLISH_BLOCKED", blockerId: "no_active_dish" });
  });
  it("preflight flags an empty or archived-only menu and a currency mismatch", () => {
    expect(publishPreflight({ categories: [] }).map((b) => b.id)).toEqual(["no_active_dish"]);
    expect(
      publishPreflight({ categories: [{ items: [{ archived: true }] }] }).map((b) => b.id)
    ).toEqual(["no_active_dish"]);
    const ok = { currency: "EGP", categories: [{ items: [{}] }] };
    expect(publishPreflight(ok, "EGP")).toEqual([]);
    expect(publishPreflight(ok, "USD").map((b) => b.id)).toEqual(["currency_mismatch"]);
  });
});
