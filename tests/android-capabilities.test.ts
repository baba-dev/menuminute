import { describe, expect, it } from "vitest";
import {
  getNativeCapabilities,
  parseNativeCapabilities,
  type AndroidNativePort,
} from "../src/lib/android-native";

describe("Android capability protocol", () => {
  it("defaults all missing and malformed capabilities to false", () => {
    const result = parseNativeCapabilities({
      platform: "android",
      bridgeVersion: 2,
      capabilities: { nativeBilling: true, nativePush: "true", bluetoothLE: 1 },
    });
    expect(result?.capabilities.nativeBilling).toBe(true);
    expect(result?.capabilities.nativePush).toBe(false);
    expect(result?.capabilities.bluetoothLE).toBe(false);
    expect(result?.capabilities.passkeys).toBe(false);
    expect(result?.capabilities.printerSetup).toBe(false);
  });

  it("rejects incompatible versions and absent bridges", async () => {
    expect(parseNativeCapabilities({ platform: "android", bridgeVersion: 1 })).toBeNull();
    expect(await getNativeCapabilities({})).toBeNull();
    const port: AndroidNativePort = {
      onmessage: null,
      postMessage(message) {
        const { id } = JSON.parse(message) as { id: string };
        port.onmessage?.({ data: JSON.stringify({ id, error: "Unsupported native action" }) });
      },
    };
    expect(await getNativeCapabilities({ MenuMinuteNative: port })).toBeNull();
  });
});
