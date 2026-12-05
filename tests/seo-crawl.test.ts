import { describe, expect, it, vi } from "vitest";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import atlasSitemap from "@/app/explore/sitemap";

const foodRows = vi.hoisted(() => ({
  rows: [] as Array<{ kind: string; slug: string; reviewed_at: Date }>,
}));

vi.mock("@/db", () => ({
  getPool: () => ({
    query: async (statement: string) => ({
      rows: statement.includes("food_public_sitemap")
        ? foodRows.rows
        : [
            { token: "menu-a", updated_at: new Date("2026-11-01T00:00:00Z"), is_demo: false },
            { token: "demo-menu", updated_at: new Date("2026-11-01T00:00:00Z"), is_demo: true },
          ],
    }),
  }),
}));

describe("crawl policy", () => {
  it("points crawlers at the sitemap and blocks private and tokenised routes", () => {
    const r = robots();
    expect(r.sitemap).toEqual([
      "https://food.bababuilds.com/sitemap.xml",
      "https://food.bababuilds.com/explore/sitemap-index.xml",
    ]);
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    const rule = rules[0]!;
    const disallow = rule.disallow as string[];
    for (const p of ["/api/", "/dashboard/", "/admin/", "/m/*/orders/", "/login"]) {
      expect(disallow).toContain(p);
    }
  });

  it("welcomes AI crawlers without exposing private routes to them", () => {
    const r = robots();
    const rules = Array.isArray(r.rules) ? r.rules : [r.rules];
    for (const bot of ["GPTBot", "ClaudeBot", "PerplexityBot", "Googlebot", "Bingbot"]) {
      const rule = rules.find((x) => x.userAgent === bot);
      expect(rule, bot).toBeDefined();
      expect(rule!.allow).toContain("/");
      expect(rule!.disallow).toContain("/api/");
      expect(rule!.disallow).toContain("/dashboard/");
      // Tiffin bearer-token pages (job-card share links, subscriber pages) are never crawled.
      expect(rule!.disallow).toContain("/j/");
      expect(rule!.disallow).toContain("/s/");
    }
  });

  it("lists only absolute, unique, indexable public URLs", async () => {
    const urls = (await sitemap()).map((e) => e.url);
    expect(new Set(urls).size).toBe(urls.length);
    for (const u of urls) {
      expect(new URL(u).origin).toBe("https://food.bababuilds.com");
      const path = new URL(u).pathname;
      expect(path).not.toMatch(/^\/(api|admin|dashboard|kitchen|login|register|account)(\/|$)/);
      expect(path).not.toMatch(/^\/m\/[^/]+\/orders(\/|$)/);
    }
    expect(urls).toContain("https://food.bababuilds.com/free-qr-menu");
    expect(urls).toContain("https://food.bababuilds.com/pricing");
    expect(urls).toContain("https://food.bababuilds.com/tiffin");
    // Every published store menu is listed; the demo menu follows its kill switch (off in tests).
    expect(urls).toContain("https://food.bababuilds.com/m/menu-a");
    expect(urls).not.toContain("https://food.bababuilds.com/m/demo-menu");
    expect(urls.some((url) => new URL(url).pathname.startsWith("/explore"))).toBe(false);
  });

  it("adds only the published editorial projection and its indexable hubs", async () => {
    foodRows.rows = [
      { kind: "dishes", slug: "reviewed-guide", reviewed_at: new Date("2026-11-01T00:00:00Z") },
    ];
    try {
      const urls = (await atlasSitemap()).map((entry) => entry.url);
      expect(urls.filter((url) => new URL(url).pathname.startsWith("/explore")).sort()).toEqual([
        "https://food.bababuilds.com/explore",
        "https://food.bababuilds.com/explore/browse",
        "https://food.bababuilds.com/explore/dishes/reviewed-guide",
      ]);
    } finally {
      foodRows.rows = [];
    }
  });
});
