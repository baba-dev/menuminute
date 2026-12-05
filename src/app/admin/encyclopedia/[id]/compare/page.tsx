import { CompareRevisions } from "@/components/encyclopedia/compare-revisions";
export const dynamic = "force-dynamic";
export const metadata = { title: "Compare revisions", robots: { index: false, follow: false } };
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ left?: string; right?: string }>;
}) {
  const { id } = await params;
  const { left, right } = await searchParams;
  return <CompareRevisions id={id} left={left} right={right} basePath="/admin/encyclopedia" />;
}
