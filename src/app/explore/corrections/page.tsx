import { AtlasPolicy } from "@/components/encyclopedia/atlas-policy";

export const metadata = { title: "Corrections", alternates: { canonical: "/explore/corrections" } };
export default function Page() {
  return (
    <AtlasPolicy
      title="Corrections"
      lead="Help us improve the reference."
      sections={[
        [
          "Report a concern",
          "Use the MenuMinute contact page. Include the article URL, the passage in question, and a credible reference if available. Do not include sensitive personal information.",
        ],
        [
          "Resolution",
          "Editors can correct a guide through a new independently approved revision or remove a publication while a concern is investigated.",
        ],
      ]}
    />
  );
}
