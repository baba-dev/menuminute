import { AtlasPolicy } from "@/components/encyclopedia/atlas-policy";

export const metadata = {
  title: "Contributors",
  alternates: { canonical: "/explore/contributors" },
};
export default function Page() {
  return (
    <AtlasPolicy
      title="Contributors"
      lead="Accountability without invented biographies."
      sections={[
        [
          "Review attribution",
          "Published guides display their recorded reviewer and review date. Contributor biographies and credentials are not published unless individually verified and approved.",
        ],
        ["Independence", "The author of a revision cannot approve that same revision."],
      ]}
    />
  );
}
