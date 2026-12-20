import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const root = "android/app/src/main/java/com/bababuilds/menuminute/";
const read = (name: string) => readFileSync(root + name + ".java", "utf8");

describe("native printer source contract", () => {
  it("keeps the native profile allowlist identical to the browser transport", () => {
    const uuids = (source: string) =>
      [...source.matchAll(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}/g)]
        .map((match) => match[0])
        .sort();
    expect(uuids(read("PrinterProfiles"))).toEqual(
      uuids(readFileSync("src/lib/pos/thermal-ble.ts", "utf8"))
    );
  });

  it("keeps discovery bounded and server grants outside persisted state", () => {
    const screen = read("PrintBridgeActivity");
    expect(screen).toContain("postDelayed(scanTimeout, 8000)");
    expect(screen).toContain("scanner.stopScan(scanCallback)");
    expect(screen).toContain("ReceiptDownloader.fetch");
    expect(screen).toContain("Arrays.fill(bytes, (byte)0)");
    expect(screen).not.toContain("getSharedPreferences");
    expect(screen).not.toContain("list.getChildAt(0)");
    expect(read("PrinterManager")).toContain("LANE.tryLock()");
  });
});
