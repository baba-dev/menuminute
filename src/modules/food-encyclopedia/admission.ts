import { createHash } from "node:crypto";
import { redisClient } from "@/lib/redis";
import { publicClientIdentity } from "@/lib/public-rate-limit";

/** Separate, bounded lanes for optional Atlas traffic. No raw identity is persisted. */
export async function admitAtlasRequest(request: Request, lane: "suggest" | "event") {
  try {
    const identity = publicClientIdentity(request);
    const hash = createHash("sha256").update(identity).digest("hex").slice(0, 32);
    const redis = await redisClient("cache");
    const decision = await redis.eval(
      `for i=1,#KEYS do
         if tonumber(redis.call('GET',KEYS[i]) or '0')>=tonumber(ARGV[i]) then return 0 end
       end
       for i=1,#KEYS do
         local n=redis.call('INCR',KEYS[i])
         if n==1 then redis.call('EXPIRE',KEYS[i],60) end
       end
       return 1`,
      {
        keys: ["atlas:" + lane + ":" + hash, "atlas:" + lane + ":global"],
        arguments: ["60", "2000"],
      }
    );
    return Number(decision) === 1;
  } catch {
    return false;
  }
}
