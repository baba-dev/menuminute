import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { z } from "zod";
import { redisClient } from "@/lib/redis";
import { env } from "@/lib/config/env";

export const handoffValue = z.string().regex(/^[a-f0-9]{64}$/);
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
const key = (code: string) => "auth:android:grant:" + digest(code);

export function androidHandoffSameOrigin(headers: Headers | undefined) {
  return headers?.get("origin") === new URL(env.APP_URL).origin;
}

export async function allowAndroidHandoff(
  headers: Headers | undefined,
  kind: "start" | "issue" | "redeem"
) {
  const ip = headers?.get("x-real-ip");
  if ((!ip || !isIP(ip)) && env.NODE_ENV === "production") return false;
  const redis = await redisClient("cache");
  const result = await redis.eval(
    "for i=1,#KEYS do if tonumber(redis.call('GET',KEYS[i]) or '0') >= tonumber(ARGV[i]) then return 0 end end " +
      "for i=1,#KEYS do local n=redis.call('INCR',KEYS[i]); if n==1 then redis.call('EXPIRE',KEYS[i],300) end end return 1",
    {
      keys: [
        "auth:android:" + kind + ":" + digest(ip || "test"),
        "auth:android:" + kind + ":global",
      ],
      arguments: ["20", "1000"],
    }
  );
  return Number(result) === 1;
}

export const androidAttemptCookie = "menuminute.android_attempt";
export const androidAttemptSeconds = 300;

/** The account displayed by the approval page must be the account that submits it. */
export function androidApprovalProof(challenge: string, sessionId: string) {
  return createHmac("sha256", env.AUTH_SECRET)
    .update("android-approval:" + challenge + ":" + sessionId)
    .digest("hex");
}

export function validAndroidApproval(challenge: string, sessionId: string, proof: unknown) {
  const parsed = handoffValue.safeParse(proof);
  return (
    parsed.success &&
    timingSafeEqual(
      Buffer.from(parsed.data, "hex"),
      Buffer.from(androidApprovalProof(challenge, sessionId), "hex")
    )
  );
}
const startKey = (challenge: string) => "auth:android:start:" + challenge;

export function androidAttemptFromHeaders(headers: Headers | undefined): string | null {
  const cookies = headers?.get("cookie")?.split(";") ?? [];
  const matches = cookies
    .map((value) => value.trim())
    .filter((value) => value.startsWith(androidAttemptCookie + "="));
  const value = matches.length === 1 ? matches[0]?.slice(androidAttemptCookie.length + 1) : null;
  return handoffValue.safeParse(value).success ? value! : null;
}

/** The HttpOnly attempt cookie stays in the initiating WebView, not the browser. */
export async function startAndroidHandoff(challenge: string) {
  handoffValue.parse(challenge);
  const nonce = randomBytes(32).toString("hex");
  const redis = await redisClient("cache");
  const created = await redis.set(startKey(challenge), digest(nonce), {
    EX: androidAttemptSeconds,
    NX: true,
  });
  if (created !== "OK") throw new Error("Sign-in request already exists");
  return nonce;
}

export async function hasAndroidHandoff(challenge: string) {
  if (!handoffValue.safeParse(challenge).success) return false;
  const redis = await redisClient("cache");
  return (await redis.exists(startKey(challenge))) === 1;
}

/** One approval per registered attempt. No browser session token is transferred. */
export async function issueAndroidGrant(challenge: string, sessionId: string) {
  handoffValue.parse(challenge);
  const code = randomBytes(32).toString("hex");
  const redis = await redisClient("cache");
  const result = await redis.eval(
    "local n=redis.call('GET',KEYS[1]); if not n then return 0 end " +
      "local ttl=redis.call('TTL',KEYS[1]); if ttl<1 then return 0 end " +
      "redis.call('DEL',KEYS[1]); redis.call('SET',KEYS[2],cjson.encode({challenge=ARGV[1],sessionId=ARGV[2],nonce=n}),'EX',math.min(ttl,90)); return 1",
    { keys: [startKey(challenge), key(code)], arguments: [challenge, sessionId] }
  );
  if (Number(result) !== 1) throw new Error("Sign-in request expired or already approved");
  return code;
}

/** Proof and initiating WebView cookie must match; a wrong proof consumes nothing. */
export async function consumeAndroidGrant(code: string, verifier: string, nonce: string | null) {
  if (
    !handoffValue.safeParse(code).success ||
    !handoffValue.safeParse(verifier).success ||
    !nonce ||
    !handoffValue.safeParse(nonce).success
  )
    return null;
  const redis = await redisClient("cache");
  const result = await redis.eval(
    "local v=redis.call('GET',KEYS[1]); if not v then return false end " +
      "local g=cjson.decode(v); if g.challenge~=ARGV[1] or g.nonce~=ARGV[2] then return false end " +
      "redis.call('DEL',KEYS[1]); return g.sessionId",
    { keys: [key(code)], arguments: [digest(verifier), digest(nonce)] }
  );
  return typeof result === "string" ? result : null;
}
