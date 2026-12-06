import { AtlasPolicy } from "@/components/encyclopedia/atlas-policy";

export const metadata = {
  title: "Editorial standards",
  alternates: { canonical: "/explore/editorial-policy" },
};
export default function Page() {
  return (
    <AtlasPolicy
      title="Editorial standards"
      lead="Evidence, context and independent review."
      sections={[
        [
          "Research",
          "Authors should consult credible independent sources, distinguish documented history from disputed accounts, and avoid copying source prose.",
        ],
        [
          "Review",
          "An independent reviewer must approve the exact revision before publication. Corrections require a new revision and review.",
        ],
        [
          "Food safety",
          "General food guides do not establish the ingredients, preparation or allergen safety of any restaurant serving. Ask the restaurant directly.",
        ],
      ]}
    />
  );
}
