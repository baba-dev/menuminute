import { z } from "zod";
import { foodKinds } from "./contracts";
import { FoodDraftSchema, editorialQualityIssues } from "./editorial-contracts";

const evidence = z
  .object({
    url: z
      .string()
      .url()
      .max(1000)
      .refine((value) => {
        try {
          const url = new URL(value);
          return url.protocol === "https:" && !url.username && !url.password;
        } catch {
          return false;
        }
      }),
    notes: z.string().trim().min(80).max(3000),
  })
  .strict();

export const ResearchInput = z
  .object({
    title: z.string().trim().min(3).max(100),
    slug: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(90),
    kind: z.enum(foodKinds),
    evidence: z.array(evidence).min(2).max(3),
  })
  .strict()
  .refine(
    (value) => new Set(value.evidence.map((item) => item.url)).size === value.evidence.length,
    {
      message: "Provide distinct source URLs",
    }
  );
export type ResearchInput = z.infer<typeof ResearchInput>;

export function validateResearchDraft(input: ResearchInput, value: unknown) {
  const draft = FoodDraftSchema.parse(value);
  if (draft.kind !== input.kind || draft.slug !== input.slug || draft.imagePath)
    throw new Error("Invalid generated identity or artwork");
  const allowed = new Set(input.evidence.map((item) => item.url));
  if (draft.sourceUrls.some((url) => !allowed.has(url)) || editorialQualityIssues(draft).length)
    throw new Error("Generated draft failed structural evidence checks");
  return draft;
}
