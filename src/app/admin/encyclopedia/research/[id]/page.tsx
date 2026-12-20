import { SourceCandidates } from "@/components/encyclopedia/source-candidates";
export const dynamic = "force-dynamic";
export const metadata = { title: "Source candidates", robots: { index: false, follow: false } };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <SourceCandidates id={id} basePath="/admin/encyclopedia" />;
}
