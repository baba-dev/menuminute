import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { authServer } from "../src/lib/auth";
import { admin } from "./helpers";
import {
  androidHandoffSameOrigin,
  consumeAndroidGrant,
  issueAndroidGrant,
  startAndroidHandoff,
  androidAttemptCookie,
  androidApprovalProof,
  validAndroidApproval,
} from "../src/lib/android-handoff";

function proof() {
  const verifier = randomBytes(32).toString("hex");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("hex") };
}

const origin = "http://localhost:3000";

async function browserSession() {
  const userId = crypto.randomUUID();
  const email = "android-" + userId + "@test.invalid";
  const sessionId = crypto.randomUUID();
  await admin(async (_db, pool) => {
    await pool.query(
      "insert into users(id,name,email,email_verified) values($1,'Android fixture',$2,true)",
      [userId, email]
    );
    await pool.query(
      "insert into sessions(id,token,user_id,expires_at) values($1,$2,$3,now()+interval '10 minutes')",
      [sessionId, crypto.randomUUID(), userId]
    );
  });
  return { userId, sessionId, email };
}

function redeem(code: string, verifier: string, nonce: string, cookie = "") {
  return authServer.handler(
    new Request(origin + "/api/auth/android-handoff", {
      method: "POST",
      headers: {
        origin,
        cookie: androidAttemptCookie + "=" + nonce + (cookie ? "; " + cookie : ""),
        "content-type": "application/json",
        "x-forwarded-for": "198.51.100.218",
      },
      body: JSON.stringify({ code, verifier }),
    })
  );
}

describe("Android browser handoff (real Redis)", () => {
  it("issues a normal independently revocable Better Auth session cookie", async () => {
    const source = await browserSession();
    const { verifier, challenge } = proof();
    const nonce = await startAndroidHandoff(challenge);
    const code = await issueAndroidGrant(challenge, source.sessionId);
    const response = await redeem(code, verifier, nonce);
    expect(response.status, await response.clone().text()).toBe(200);
    const sessionCookie = response.headers.getSetCookie().find((c) => c.includes("session_token="));
    expect(sessionCookie).toMatch(/httponly/i);
    expect(sessionCookie).not.toMatch(/max-age=|expires=/i);
    const cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const check = await authServer.handler(
      new Request(origin + "/api/auth/get-session", { headers: { cookie } })
    );
    const current = (await check.json()) as { user: { id: string }; session: { id: string } };
    expect(current.user.id).toBe(source.userId);
    expect(current.session.id).not.toBe(source.sessionId);
    expect((await redeem(code, verifier, nonce)).status).toBe(401);
  });

  it("rejects revoked and newly MFA-protected browser sessions", async () => {
    const revoked = await browserSession();
    const a = proof();
    const nonceA = await startAndroidHandoff(a.challenge);
    const first = await issueAndroidGrant(a.challenge, revoked.sessionId);
    await admin(async (_db, pool) => {
      await pool.query("delete from sessions where id=$1", [revoked.sessionId]);
    });
    expect((await redeem(first, a.verifier, nonceA)).status).toBe(401);
    const protectedAccount = await browserSession();
    const b = proof();
    const nonceB = await startAndroidHandoff(b.challenge);
    const second = await issueAndroidGrant(b.challenge, protectedAccount.sessionId);
    await admin(async (_db, pool) => {
      await pool.query("update users set two_factor_enabled=true where id=$1", [
        protectedAccount.userId,
      ]);
    });
    expect((await redeem(second, b.verifier, nonceB)).status).toBe(401);
  });

  it("rejects an unrelated verifier without consuming the rightful grant", async () => {
    const { verifier, challenge } = proof();
    const nonce = await startAndroidHandoff(challenge);
    const code = await issueAndroidGrant(challenge, "fixture-session");
    expect(await consumeAndroidGrant(code, proof().verifier, nonce)).toBeNull();
    expect(await consumeAndroidGrant(code, verifier, nonce)).toBe("fixture-session");
    expect(await consumeAndroidGrant(code, verifier, nonce)).toBeNull();
  });

  it("permits exactly one concurrent redemption", async () => {
    const { verifier, challenge } = proof();
    const nonce = await startAndroidHandoff(challenge);
    const code = await issueAndroidGrant(challenge, "another-session");
    const results = await Promise.all(
      Array.from({ length: 8 }, () => consumeAndroidGrant(code, verifier, nonce))
    );
    expect(results.filter((result) => result === "another-session")).toHaveLength(1);
    expect(results.filter((result) => result === null)).toHaveLength(7);
  });

  it("binds displayed browser consent to the session that submits it", () => {
    const { challenge } = proof();
    const approval = androidApprovalProof(challenge, "displayed-session");
    expect(validAndroidApproval(challenge, "displayed-session", approval)).toBe(true);
    expect(validAndroidApproval(challenge, "different-session", approval)).toBe(false);
    expect(validAndroidApproval(proof().challenge, "displayed-session", approval)).toBe(false);
  });

  it("requires registered attempts, one approval and the initiating cookie", async () => {
    const { verifier, challenge } = proof();
    await expect(issueAndroidGrant(challenge, "fixture-session")).rejects.toThrow();
    const nonce = await startAndroidHandoff(challenge);
    const code = await issueAndroidGrant(challenge, "fixture-session");
    await expect(issueAndroidGrant(challenge, "fixture-session")).rejects.toThrow();
    expect(await consumeAndroidGrant(code, verifier, proof().verifier)).toBeNull();
    expect(await consumeAndroidGrant(code, verifier, nonce)).toBe("fixture-session");
  });

  it("does not replace another authenticated WebView session", async () => {
    const a = await browserSession();
    const b = await browserSession();
    const first = proof();
    const nonceA = await startAndroidHandoff(first.challenge);
    const codeA = await issueAndroidGrant(first.challenge, a.sessionId);
    const login = await redeem(codeA, first.verifier, nonceA);
    expect(login.status).toBe(200);
    const cookie = login.headers
      .getSetCookie()
      .map((c) => c.split(";")[0])
      .join("; ");
    const second = proof();
    const nonceB = await startAndroidHandoff(second.challenge);
    const codeB = await issueAndroidGrant(second.challenge, b.sessionId);
    expect((await redeem(codeB, second.verifier, nonceB, cookie)).status).toBe(403);
    expect((await redeem(codeB, second.verifier, nonceB)).status).toBe(200);
  });

  it("rejects malformed grants and foreign origins", async () => {
    await expect(issueAndroidGrant("invalid", "fixture-session")).rejects.toThrow();
    expect(await consumeAndroidGrant("invalid", "invalid", null)).toBeNull();
    expect(androidHandoffSameOrigin(new Headers({ origin: "https://other.example" }))).toBe(false);
    expect(androidHandoffSameOrigin(new Headers())).toBe(false);
  });
});
