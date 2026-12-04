import { describe, expect, it } from "vitest";
import { demoEntryDestination, demoEntryIsTiffin } from "../src/modules/demo/destinations";
import { buildDemoTiffinBaseline, DEMO_TIFFIN_WEEK } from "../src/modules/demo/tiffin-baseline";
import { DEMO_IDS, DEMO_TIFFIN_IDS } from "../src/modules/demo/ids";

describe("Tiffin demo entry and baseline", () => {
  it("has a fixed tiffin door and ignores anything else", () => {
    expect(demoEntryDestination("tiffin")).toBe("/dashboard/tiffin");
    expect(demoEntryIsTiffin("tiffin")).toBe(true);
    expect(demoEntryIsTiffin("dashboard")).toBe(false);
    expect(demoEntryIsTiffin("/dashboard/tiffin")).toBe(false);
    expect(demoEntryIsTiffin(null)).toBe(false);
    expect(demoEntryDestination("https://evil.example")).toBe("/dashboard");
  });

  it("uses a tenant that is distinct from the restaurant demo", () => {
    expect(DEMO_TIFFIN_IDS.organizationId).not.toBe(DEMO_IDS.organizationId);
    expect(DEMO_TIFFIN_IDS.outletId).not.toBe(DEMO_IDS.outletId);
    expect(DEMO_TIFFIN_IDS.publicId).not.toBe(DEMO_IDS.publicId);
  });

  it("books every sample on a day when that combo is on the weekly menu, with made-up contacts and no claims", () => {
    for (const now of [
      new Date("2026-12-04T10:00:00Z"),
      new Date("2026-12-06T21:30:00Z"),
      new Date("2027-03-01T00:10:00Z"),
    ]) {
      const baseline = buildDemoTiffinBaseline(now);
      expect(baseline.bookings.length).toBeGreaterThanOrEqual(8);
      for (const b of baseline.bookings) {
        expect(b.dayOffset).toBeGreaterThanOrEqual(1);
        expect(b.dayOffset).toBeLessThanOrEqual(7);
        const local = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
          new Date(now.getTime() + b.dayOffset * 86_400_000)
        );
        const weekday = new Date(`${local}T00:00:00Z`).getUTCDay();
        expect(
          DEMO_TIFFIN_WEEK.some(
            (w) => w.slot === b.slot && w.weekday === weekday && w.comboIds.includes(b.comboId)
          ),
          `${b.name} offset ${b.dayOffset}`
        ).toBe(true);
        expect(b.phone).toMatch(/^\+9198000001\d\d$/);
      }
    }
    const text = JSON.stringify(buildDemoTiffinBaseline());
    expect(text).not.toMatch(/allergen|nutrition|healthy|vegan|halal|gluten|guarantee/i);
  });
});
