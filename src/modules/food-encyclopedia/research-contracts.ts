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
  if (
    draft.sourceUrls.some((url) => !allowed.has(url)) ||
    draft.sections.some(
      (section) => !section.citations || section.citations.some((refs) => refs.length === 0)
    ) ||
    editorialQualityIssues(draft).length
  )
    throw new Error("Generated draft failed structural evidence checks");
  return draft;
}

export const DiscoveryInput = z
  .object({
    mode: z.literal("discover"),
    title: z.string().trim().min(3).max(100),
    slug: z
      .string()
      .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
      .max(90),
    kind: z.enum(foodKinds),
  })
  .strict();
export type DiscoveryInput = z.infer<typeof DiscoveryInput>;

export const DiscoveryResult = z
  .object({
    type: z.literal("sources"),
    topic: DiscoveryInput,
    sources: z
      .array(
        z
          .object({
            title: z.string().min(1).max(250),
            url: z
              .string()
              .url()
              .max(1000)
              .refine((value) => {
                try {
                  const parsed = new URL(value);
                  return (
                    parsed.protocol === "https:" &&
                    !parsed.username &&
                    !parsed.password &&
                    !parsed.port
                  );
                } catch {
                  return false;
                }
              }),
            snippet: z.string().max(1200),
          })
          .strict()
      )
      .min(1)
      .max(10),
  })
  .strict();
export type DiscoveryResult = z.infer<typeof DiscoveryResult>;
export const ResearchJobInput = z.union([DiscoveryInput, ResearchInput]);
