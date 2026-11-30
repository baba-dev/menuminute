import { createHash, randomBytes } from "node:crypto";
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

export async function allowAndroidHandoff(headers: Headers | undefined, kind: "issue" | "redeem") {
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

/** No session token or credential is put in the browser URL or in Redis. */
export async function issueAndroidGrant(challenge: string, sessionId: string) {
  handoffValue.parse(challenge);
  const code = randomBytes(32).toString("hex");
  const redis = await redisClient("cache");
  await redis.set(key(code), JSON.stringify({ challenge, sessionId }), { EX: 90 });
  return code;
}

/** Compare proof and delete in a single Redis operation; concurrent exchanges cannot both win. */
export async function consumeAndroidGrant(code: string, verifier: string) {
  if (!handoffValue.safeParse(code).success || !handoffValue.safeParse(verifier).success)
    return null;
  const redis = await redisClient("cache");
  const result = await redis.eval(
    "local v=redis.call('GET',KEYS[1]); if not v then return false end " +
      "local g=cjson.decode(v); if g.challenge~=ARGV[1] then return false end " +
      "redis.call('DEL',KEYS[1]); return g.sessionId",
    { keys: [key(code)], arguments: [digest(verifier)] }
  );
  return typeof result === "string" ? result : null;
}
