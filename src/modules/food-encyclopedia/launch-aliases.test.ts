import { describe, expect, it } from "vitest";
import { launchAliases } from "./launch-aliases";
import { launchBriefs } from "./launch-briefs";
import { getLaunchDraft } from "./launch-drafts";
import { editorialQualityIssues } from "./editorial-contracts";

const norm = (value: string) => value.normalize("NFKC").trim().toLowerCase();

describe("launch dish aliases (waves 1 and 2)", () => {
  const dishBriefs = launchBriefs.filter((brief) => brief.kind === "dishes");

  it("covers all twelve launch dishes and only launch dishes", () => {
    expect(Object.keys(launchAliases).sort()).toEqual(dishBriefs.map((brief) => brief.slug).sort());
  });

  it("applies aliases to the private drafts without breaking quality checks", () => {
    for (const brief of dishBriefs) {
      const draft = getLaunchDraft(brief.slug)!;
      expect(draft.aliases).toEqual(launchAliases[brief.slug]);
      expect(draft.aliases.length).toBeGreaterThan(0);
      expect(editorialQualityIssues(draft)).toEqual([]);
    }
  });

  it("keeps aliases unambiguous: none repeats a title, slug name or another dish's alias", () => {
    const owner = new Map<string, string>();
    for (const brief of launchBriefs) owner.set(norm(brief.title), brief.slug);
    for (const [slug, aliases] of Object.entries(launchAliases)) {
      for (const alias of aliases) {
        const key = norm(alias);
        expect(key.length).toBeGreaterThanOrEqual(2);
        expect(alias).toBe(alias.trim());
        const other = owner.get(key);
        expect(other === undefined || other === slug, `${alias} is ambiguous`).toBe(true);
        owner.set(key, slug);
      }
      expect(new Set(aliases.map(norm)).size).toBe(aliases.length);
      expect(aliases.length).toBeLessThanOrEqual(20);
    }
  });

  it("does not use broad single words that would link a different dish", () => {
    const tooBroad = new Set(["dosa", "rice", "chicken", "pizza", "noodles", "wrap", "kebab"]);
    for (const aliases of Object.values(launchAliases)) {
      for (const alias of aliases) expect(tooBroad.has(norm(alias))).toBe(false);
    }
  });
});
