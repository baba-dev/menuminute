import ResearchDesk from "@/app/admin/encyclopedia/research/desk";
export default function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  return <ResearchDesk searchParams={searchParams} basePath="/editorial" />;
}
