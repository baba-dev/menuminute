import { describe, expect, it } from "vitest";
import { launchBriefs, draftFromLaunchBrief } from "./launch-briefs";
import { getLaunchDraft } from "./launch-drafts";
import { ResearchInput, validateResearchDraft } from "./research-contracts";
import { editorialQualityIssues } from "./editorial-contracts";
import { editorialCan } from "./roles";

describe("Atlas launch and research boundaries", () => {
  it("keeps all 30 proposed topics unique and ineligible for publication", () => {
    expect(launchBriefs).toHaveLength(30);
    expect(new Set(launchBriefs.map((brief) => brief.kind + "/" + brief.slug)).size).toBe(30);
    for (const brief of launchBriefs) {
      const draft = draftFromLaunchBrief(brief);
      expect(draft.sourceUrls).toEqual([]);
      expect(editorialQualityIssues(draft).some((issue) => issue.field === "sourceUrls")).toBe(
        true
      );
    }
  });
  it("provides a complete, independently reviewable draft for every launch topic", () => {
    for (const brief of launchBriefs) {
      const draft = getLaunchDraft(brief.slug);
      expect(draft?.kind).toBe(brief.kind);
      expect(draft?.title).toBe(brief.title);
      expect(editorialQualityIssues(draft!)).toEqual([]);
      expect(
        new Set(draft!.sourceUrls.map((url) => new URL(url).hostname)).size
      ).toBeGreaterThanOrEqual(2);
      expect(
        draft!.sections.every(
          (section) =>
            section.citations?.length === section.body.length &&
            section.citations.every((refs) => refs.length > 0)
        )
      ).toBe(true);
      expect(draft!.imagePath).toBeUndefined();
    }
  });
  it("rejects malformed and duplicate evidence", () => {
    const base = { title: "Example guide", slug: "example-guide", kind: "dishes" };
    const source = { url: "https://example.test/reference", notes: "Research notes ".repeat(10) };
    expect(ResearchInput.safeParse({ ...base, evidence: [source, source] }).success).toBe(false);
    expect(
      ResearchInput.safeParse({
        ...base,
        evidence: [source, { ...source, url: "not-a-url" }],
      }).success
    ).toBe(false);
  });
  it("rejects model-invented sources and unreviewed artwork", () => {
    const brief = launchBriefs[0]!;
    const input = ResearchInput.parse({
      title: brief.title,
      slug: brief.slug,
      kind: brief.kind,
      evidence: [
        { url: "https://example.test/one", notes: "Research notes ".repeat(10) },
        { url: "https://example.test/two", notes: "Research notes ".repeat(10) },
      ],
    });
    expect(() =>
      validateResearchDraft(input, {
        ...draftFromLaunchBrief(brief),
        sourceUrls: ["https://example.test/one", "https://example.test/invented"],
      })
    ).toThrow();
    expect(() =>
      validateResearchDraft(input, {
        ...draftFromLaunchBrief(brief),
        imagePath: "/assets/food/dishes/example.webp",
      })
    ).toThrow();
  });
});

describe("Editorial roles", () => {
  it("separates research, drafting, review and publication capabilities", () => {
    expect(editorialCan(["researcher"], "research")).toBe(true);
    expect(editorialCan(["researcher"], "create")).toBe(false);
    expect(editorialCan(["author"], "save")).toBe(true);
    expect(editorialCan(["author"], "approve")).toBe(false);
    expect(editorialCan(["reviewer"], "approve")).toBe(true);
    expect(editorialCan(["reviewer"], "publish")).toBe(false);
    expect(editorialCan(["publisher"], "publish")).toBe(true);
    expect(editorialCan(["publisher"], "save")).toBe(false);
    expect(editorialCan(["administrator"], "grant-platform-admin")).toBe(false);
    expect(editorialCan([], "read")).toBe(false);
  });
});
