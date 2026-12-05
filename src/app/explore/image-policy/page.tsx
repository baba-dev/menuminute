import { AtlasPolicy } from "@/components/encyclopedia/atlas-policy";

export const metadata = {
  title: "Artwork policy",
  alternates: { canonical: "/explore/image-policy" },
};
export default function Page() {
  return (
    <AtlasPolicy
      title="Artwork policy"
      lead="Illustrations are not proof of a recipe or serving."
      sections={[
        [
          "Rights",
          "Artwork must have a recorded license or ownership attestation before the corresponding revision is approved.",
        ],
        [
          "Illustrations",
          "An illustration may be generated or stylized. It is not a photograph of the restaurant’s own serving unless explicitly identified and verified.",
        ],
      ]}
    />
  );
}
