import { describe, expect, it } from "vitest";
import { assertAndroidPushParity } from "../src/modules/pwa/android-env-parity";

const rollout = "ANDROID_PUSH_ENABLED=true\nANDROID_PUSH_OUTLET_IDS=outlet_1,outlet_2\n";
const worker =
  "ANDROID_PUSH_ENABLED=true\nANDROID_PUSH_OUTLET_IDS='outlet_2,outlet_1'\nFCM_PROJECT_ID=menuminute-prod1\nFCM_SERVICE_ACCOUNT_JSON='private-worker-credential'\n";

describe("B9 production native alert web/worker parity", () => {
  it("keeps the unconfigured production defaults disabled", () => {
    expect(assertAndroidPushParity("DATABASE_URL=hidden\n", "WORKER_DATABASE_URL=hidden\n")).toBe(
      false
    );
    expect(
      assertAndroidPushParity("ANDROID_PUSH_ENABLED=false\n", "ANDROID_PUSH_ENABLED='false'\n")
    ).toBe(false);
  });

  it("permits only explicit identical scope with worker credentials present", () => {
    expect(assertAndroidPushParity(rollout, worker)).toBe(true);
    expect(() => assertAndroidPushParity(rollout, "")).toThrow("ANDROID_PUSH_ENABLED");
    expect(() => assertAndroidPushParity("", worker)).toThrow("ANDROID_PUSH_ENABLED");
    expect(() =>
      assertAndroidPushParity(rollout, worker.replace("outlet_2,outlet_1", "outlet_3,outlet_1"))
    ).toThrow("ANDROID_PUSH_OUTLET_IDS");
    expect(() =>
      assertAndroidPushParity(rollout, worker.replace("FCM_SERVICE_ACCOUNT_JSON=", "FCM_UNUSED="))
    ).toThrow("worker-only FCM");
  });

  it("allows explicit global mode only when both runtimes agree and credentials exist", () => {
    const global = "ANDROID_PUSH_ENABLED=true\nANDROID_PUSH_ALL_OUTLETS=true\n";
    const credentials = "FCM_PROJECT_ID=menuminute-prod1\nFCM_SERVICE_ACCOUNT_JSON=fixture\n";
    expect(assertAndroidPushParity(global, global + credentials)).toBe(true);
    expect(() => assertAndroidPushParity(global, worker)).toThrow("ANDROID_PUSH_ALL_OUTLETS");
    expect(() => assertAndroidPushParity(global, global)).toThrow("worker-only FCM");
    expect(() =>
      assertAndroidPushParity(global + "ANDROID_PUSH_OUTLET_IDS=outlet_1\n", global + credentials)
    ).toThrow("ANDROID_PUSH_OUTLET_IDS");
    expect(() => assertAndroidPushParity("ANDROID_PUSH_ALL_OUTLETS=true\n", "")).toThrow(
      "ANDROID_PUSH_ALL_OUTLETS"
    );
  });

  it("rejects duplicate, wildcard, and invalid flag settings", () => {
    expect(() => assertAndroidPushParity(rollout + "ANDROID_PUSH_ENABLED=false\n", worker)).toThrow(
      "Duplicate"
    );
    expect(() =>
      assertAndroidPushParity(rollout.replace("outlet_1,outlet_2", "outlet_1,*"), worker)
    ).toThrow("ANDROID_PUSH_OUTLET_IDS");
    expect(() => assertAndroidPushParity(rollout.replace("true", "yes"), worker)).toThrow(
      "ANDROID_PUSH_ENABLED"
    );
  });

  it("never needs to print or inspect actual secret values when disabled", () => {
    expect(
      assertAndroidPushParity(
        "ANDROID_PUSH_ENABLED=false\nDATABASE_URL=supersecret",
        "ANDROID_PUSH_ENABLED=false\nFCM_SERVICE_ACCOUNT_JSON=supersecret"
      )
    ).toBe(false);
  });
});
