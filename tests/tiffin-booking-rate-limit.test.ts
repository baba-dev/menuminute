import { createHash } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import {
  TIFFIN_BOOK_TOKEN_LIMIT,
  TIFFIN_GLOBAL_LIMIT,
  TIFFIN_SOURCE_LIMIT,
  TIFFIN_SOURCE_TOKEN_LIMIT,
  TIFFIN_TOKEN_LIMIT,
  reserveTiffinPublicSource,
  reserveTiffinPublicToken,
} from "../src/modules/tiffin/rate-limit";
import { redisClient } from "../src/lib/redis";

// Real Redis (cache workload). Every key is unique per run and deleted afterwards.
const hash = (v: string) => createHash("sha256").update(v).digest("hex").slice(0, 32);
const uniq = () => crypto.randomUUID().replaceAll("-", "");
const created: string[] = [];
const keep = (...keys: string[]) => created.push(...keys);
afterAll(async () => {
  const redis = await redisClient("cache");
  if (created.length) await redis.del(created);
});

describe("tiffin booking rate limits (real Redis)", () => {
  it("are conservative and leave the week and quote limits untouched", () => {
    expect(TIFFIN_SOURCE_LIMIT).toEqual({ week: 60, quote: 30, book: 10, job: 30, sub: 30 });
    expect(TIFFIN_SOURCE_TOKEN_LIMIT).toEqual({ week: 40, quote: 20, book: 6, job: 20, sub: 20 });
    expect(TIFFIN_GLOBAL_LIMIT).toEqual({ week: 3000, quote: 1500, book: 600, job: 300, sub: 300 });
    expect(TIFFIN_TOKEN_LIMIT).toBe(2000);
    expect(TIFFIN_BOOK_TOKEN_LIMIT).toBe(300);
  });

  it("throttles one source at its cap without advancing the global counter", async () => {
    const redis = await redisClient("cache");
    const source = `2001:db8:${uniq().slice(0, 4)}::${uniq().slice(0, 4)}`;
    const sourceKey = `tiffin:edge:book:ip:${hash(source)}`;
    const globalKey = "tiffin:edge:book:global";
    keep(sourceKey);
    const before = Number((await redis.get(globalKey)) ?? 0);
    for (let i = 0; i < TIFFIN_SOURCE_LIMIT.book; i++)
      expect(await reserveTiffinPublicSource("book", source)).toBe(true);
    const admitted = Number((await redis.get(globalKey)) ?? 0);
    expect(admitted - before).toBe(TIFFIN_SOURCE_LIMIT.book);
    for (let i = 0; i < 5; i++) expect(await reserveTiffinPublicSource("book", source)).toBe(false);
    expect(Number((await redis.get(globalKey)) ?? 0)).toBe(admitted);
    // The quote counters for the same source are separate.
    keep(`tiffin:edge:quote:ip:${hash(source)}`);
    expect(await reserveTiffinPublicSource("quote", source)).toBe(true);
  });

  it("throttles a source+token pair without advancing the token counter", async () => {
    const redis = await redisClient("cache");
    const source = `198.51.100.${Math.floor(Math.random() * 250)}-${uniq()}`;
    const token = `tok-${uniq()}`;
    const tokenKey = `tiffin:cap:book:token:${hash(token)}`;
    keep(tokenKey, `tiffin:cap:book:source:${hash(source)}:${hash(token)}`);
    let admitted = 0;
    while (await reserveTiffinPublicToken("book", source, token)) admitted++;
    expect(admitted).toBe(TIFFIN_SOURCE_TOKEN_LIMIT.book);
    expect(Number(await redis.get(tokenKey))).toBe(admitted);
    expect(await reserveTiffinPublicToken("book", source, token)).toBe(false);
    expect(Number(await redis.get(tokenKey))).toBe(admitted);
  });

  it("caps one token across distinct sources at TIFFIN_BOOK_TOKEN_LIMIT", async () => {
    const token = `tok-${uniq()}`;
    keep(`tiffin:cap:book:token:${hash(token)}`);
    for (let i = 0; i < TIFFIN_BOOK_TOKEN_LIMIT; i++) {
      const source = `src-${i}-${token}`;
      keep(`tiffin:cap:book:source:${hash(source)}:${hash(token)}`);
      expect(await reserveTiffinPublicToken("book", source, token), `admission ${i}`).toBe(true);
    }
    expect(await reserveTiffinPublicToken("book", `src-extra-${token}`, token)).toBe(false);
  });
});
