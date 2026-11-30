import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  androidHandoffSameOrigin,
  consumeAndroidGrant,
  issueAndroidGrant,
} from "../src/lib/android-handoff";

function proof() {
  const verifier = randomBytes(32).toString("hex");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("hex") };
}

describe("Android browser handoff (real Redis)", () => {
  it("rejects an unrelated verifier without consuming the rightful grant", async () => {
    const { verifier, challenge } = proof();
    const code = await issueAndroidGrant(challenge, "fixture-session");
    expect(await consumeAndroidGrant(code, proof().verifier)).toBeNull();
    expect(await consumeAndroidGrant(code, verifier)).toBe("fixture-session");
    expect(await consumeAndroidGrant(code, verifier)).toBeNull();
  });

  it("permits exactly one concurrent redemption", async () => {
    const { verifier, challenge } = proof();
    const code = await issueAndroidGrant(challenge, "another-session");
    const results = await Promise.all(
      Array.from({ length: 8 }, () => consumeAndroidGrant(code, verifier))
    );
    expect(results.filter((result) => result === "another-session")).toHaveLength(1);
    expect(results.filter((result) => result === null)).toHaveLength(7);
  });

  it("rejects malformed grants and foreign origins", async () => {
    await expect(issueAndroidGrant("invalid", "fixture-session")).rejects.toThrow();
    expect(await consumeAndroidGrant("invalid", "invalid")).toBeNull();
    expect(androidHandoffSameOrigin(new Headers({ origin: "https://other.example" }))).toBe(false);
    expect(androidHandoffSameOrigin(new Headers())).toBe(false);
  });
});
