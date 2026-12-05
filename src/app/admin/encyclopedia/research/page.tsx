import ResearchDesk from "./desk";

export const dynamic = "force-dynamic";
export const metadata = { title: "Research desk", robots: { index: false, follow: false } };
export default function Page({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  return <ResearchDesk searchParams={searchParams} />;
}
