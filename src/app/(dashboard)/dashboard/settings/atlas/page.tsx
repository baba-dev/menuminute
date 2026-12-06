import Link from "next/link";
import { auth } from "@/lib/auth";
import { notFound, redirect } from "next/navigation";
import { BookOpen } from "lucide-react";
import { getDefaultOrActiveRestaurant } from "@/modules/restaurants/service";
import {
  getAtlasPreference,
  atlasSelfServiceEnabled,
} from "@/modules/food-encyclopedia/menu-preference";
import { AtlasPreferenceForm } from "./preference-form";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Food Atlas | Outlet settings",
  robots: { index: false, follow: false },
};
export default async function AtlasSettingsPage() {
  const session = await auth();
  if (!session?.user.id) redirect("/login");
  const outlet = await getDefaultOrActiveRestaurant(session.user.id, session.activeOutletId);
  if (!outlet) notFound();
  const preference = await getAtlasPreference(
    { userId: session.user.id, sessionId: session.session.id },
    outlet.id
  ).catch(() => null);
  if (!preference) notFound();
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-5 sm:p-8">
      <Link href="/dashboard/settings" className="text-sm font-semibold underline">
        Outlet settings
      </Link>
      <header className="space-y-3">
        <BookOpen className="text-orange-700 dark:text-orange-300" size={32} aria-hidden="true" />
        <p className="text-xs font-bold tracking-widest text-orange-700 uppercase dark:text-orange-300">
          Guest experience / {outlet.name}
        </p>
        <h1 className="font-display text-3xl font-bold">A little more food knowledge.</h1>
        <p className="text-sm leading-relaxed">
          Allow guests to open independently reviewed general food guides from matching dishes on
          your browse-only menu. No links are shown in ordering flows.
        </p>
      </header>
      <AtlasPreferenceForm
        key={outlet.id}
        outletId={outlet.id}
        initial={preference}
        rollout={atlasSelfServiceEnabled()}
      />
      <section className="rounded-xl border border-stone-200 p-5 text-sm dark:border-stone-800">
        <h2 className="font-bold">Your menu remains yours.</h2>
        <p className="mt-2">
          The Atlas does not modify ingredients, prices, nutrition or allergens. Guests should ask
          you about the actual serving. Only exact, unambiguous published title or alias matches are
          eligible.
        </p>
        <Link
          href="/explore"
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-block underline"
        >
          Preview the public Atlas
        </Link>
      </section>
    </main>
  );
}
