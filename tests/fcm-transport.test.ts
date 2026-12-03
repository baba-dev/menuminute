import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import { classifyFcmResponse, parseFcmSettings } from "../src/modules/pwa/fcm";

describe("FCM worker boundary", () => {
  it("does not access credentials when disabled", () => {
    expect(parseFcmSettings({ FCM_SERVICE_ACCOUNT_JSON: "invalid" })).toBeNull();
    expect(() => parseFcmSettings({ ANDROID_PUSH_ENABLED: "true" })).toThrow();
    expect(() => parseFcmSettings({ ANDROID_PUSH_ENABLED: "yes" })).toThrow();
  });

  it("maps explicit global mode to the internal SQL sentinel, never a raw wildcard", () => {
    const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const source = {
      ANDROID_PUSH_ENABLED: "true",
      FCM_PROJECT_ID: "menuminute-prod1",
      FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({
        project_id: "menuminute-prod1",
        client_email: "worker@example.test",
        private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
      }),
    };
    expect(parseFcmSettings({ ...source, ANDROID_PUSH_ALL_OUTLETS: "true" })?.outletIds).toEqual([
      "*",
    ]);
    expect(parseFcmSettings({ ...source, ANDROID_PUSH_OUTLET_IDS: "outlet_1" })?.outletIds).toEqual([
      "outlet_1",
    ]);
    expect(() => parseFcmSettings({ ...source, ANDROID_PUSH_OUTLET_IDS: "*" })).toThrow();
    expect(() =>
      parseFcmSettings({
        ...source,
        ANDROID_PUSH_ALL_OUTLETS: "true",
        ANDROID_PUSH_OUTLET_IDS: "outlet_1",
      })
    ).toThrow();
    expect(() => parseFcmSettings({ ANDROID_PUSH_ALL_OUTLETS: "true" })).toThrow();
  });

  it("only retires explicitly unregistered addresses", () => {
    expect(classifyFcmResponse(404, { error: { details: [{ errorCode: "UNREGISTERED" }] } })).toBe(
      "gone"
    );
    expect(classifyFcmResponse(404, {})).toBe("failed");
    expect(
      classifyFcmResponse(400, { error: { details: [{ errorCode: "INVALID_ARGUMENT" }] } })
    ).toBe("failed");
    for (const status of [401, 403, 408, 429, 500, 503])
      expect(classifyFcmResponse(status, {})).toBe("retry");
    expect(classifyFcmResponse(200, {})).toBe("accepted");
  });
});
