import { describe, expect, it } from "vitest";
import { classifyFcmResponse, parseFcmSettings } from "../src/modules/pwa/fcm";

describe("FCM worker boundary", () => {
  it("does not access credentials when disabled", () => {
    expect(parseFcmSettings({ FCM_SERVICE_ACCOUNT_JSON: "invalid" })).toBeNull();
    expect(() => parseFcmSettings({ ANDROID_PUSH_ENABLED: "true" })).toThrow();
    expect(() => parseFcmSettings({ ANDROID_PUSH_ENABLED: "yes" })).toThrow();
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
