import { describe, expect, it } from "vitest";
import {
  GROQ_CHAT_URL,
  importEngineDiagnostic,
  importEngineEnabled,
  importProvider,
  NVIDIA_CHAT_URL,
} from "../src/modules/menu-import/nvidia";

describe("AI menu import feature gate explanations", () => {
  it("shows operator-readable reasons without leaking model or key details", () => {
    expect(importEngineDiagnostic({})).toEqual({
      enabled: false,
      reason: "rollout_disabled",
    });
    expect(importEngineDiagnostic({ MENU_IMPORT_NVIDIA_ENABLED: "true" })).toEqual({
      enabled: false,
      reason: "provider_approval_required",
    });
    expect(
      importEngineDiagnostic({
        MENU_IMPORT_NVIDIA_ENABLED: "true",
        NVIDIA_IMPORT_COMMERCIAL_APPROVED: "true",
      })
    ).toEqual({ enabled: false, reason: "model_unconfigured" });
  });
  it("never claims the independently configured worker has been verified", () => {
    const result = importEngineDiagnostic({
      MENU_IMPORT_NVIDIA_ENABLED: "true",
      NVIDIA_IMPORT_COMMERCIAL_APPROVED: "true",
      NVIDIA_IMPORT_MODEL: "example/vision",
      NVIDIA_API_KEY: "never-return-this-value",
    });
    expect(result).toEqual({ enabled: true, reason: "worker_not_verified" });
    expect(JSON.stringify(result)).not.toContain("never-return-this-value");
  });
  it("defaults to NVIDIA and only selects Groq explicitly", () => {
    expect(importProvider({})?.url).toBe(NVIDIA_CHAT_URL);
    expect(importProvider({ MENU_IMPORT_PROVIDER: "groq" })?.url).toBe(GROQ_CHAT_URL);
    expect(importProvider({ MENU_IMPORT_PROVIDER: "https://evil.example" })).toBeNull();
  });
  it("gates Groq on its own approval flag and model, not NVIDIA's", () => {
    const base = { MENU_IMPORT_NVIDIA_ENABLED: "true", MENU_IMPORT_PROVIDER: "groq" };
    expect(importEngineDiagnostic({ ...base, NVIDIA_IMPORT_COMMERCIAL_APPROVED: "true" })).toEqual({
      enabled: false,
      reason: "provider_approval_required",
    });
    expect(importEngineDiagnostic({ ...base, GROQ_IMPORT_COMMERCIAL_APPROVED: "true" })).toEqual({
      enabled: false,
      reason: "model_unconfigured",
    });
    expect(
      importEngineEnabled({
        ...base,
        GROQ_IMPORT_COMMERCIAL_APPROVED: "true",
        GROQ_IMPORT_MODEL: "example/groq-vision",
      })
    ).toBe(true);
    // A model set only for NVIDIA must not enable a Groq rollout.
    expect(
      importEngineEnabled({
        ...base,
        GROQ_IMPORT_COMMERCIAL_APPROVED: "true",
        NVIDIA_IMPORT_MODEL: "example/vision",
      })
    ).toBe(false);
  });
  it("fails closed for an unknown provider and never leaks the key", () => {
    expect(
      importEngineDiagnostic({ MENU_IMPORT_NVIDIA_ENABLED: "true", MENU_IMPORT_PROVIDER: "other" })
    ).toEqual({ enabled: false, reason: "provider_unknown" });
    const result = importEngineDiagnostic({
      MENU_IMPORT_NVIDIA_ENABLED: "true",
      MENU_IMPORT_PROVIDER: "groq",
      GROQ_IMPORT_COMMERCIAL_APPROVED: "true",
      GROQ_IMPORT_MODEL: "example/groq-vision",
      GROQ_API_KEY: "never-return-this-value",
    });
    expect(result).toEqual({ enabled: true, reason: "worker_not_verified" });
    expect(JSON.stringify(result)).not.toContain("never-return-this-value");
  });
});
