import { AtlasPolicy } from "@/components/encyclopedia/atlas-policy";

export const metadata = { title: "About the Atlas", alternates: { canonical: "/explore/about" } };
export default function Page() {
  return (
    <AtlasPolicy
      title="About the Atlas"
      lead="Food knowledge for curious diners and restaurant teams."
      sections={[
        [
          "Purpose",
          "The Atlas is MenuMinute’s food reference. It explains culinary terms, ingredients and traditions separately from restaurant-specific menu descriptions.",
        ],
        [
          "Our approach",
          "Articles become public only after an independent editorial review. Catalogue candidates and generated drafts are not public evidence.",
        ],
      ]}
    />
  );
}
