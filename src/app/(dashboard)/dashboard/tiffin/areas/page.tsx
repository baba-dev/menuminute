import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { getDefaultOrActiveRestaurant } from "@/modules/restaurants/service";
import { tiffinNavEnabled } from "@/modules/tiffin/dashboard-access";
import { listAreas } from "@/modules/tiffin/service";
import { AreasEditor } from "./areas-editor";
import "../tiffin.css";

export const metadata: Metadata = {
  title: "Delivery areas | MenuMinute",
  robots: { index: false, follow: false },
};

export default async function TiffinAreasPage() {
  const session = await auth();
  if (!session?.user.id) redirect("/login");
  const outlet = await getDefaultOrActiveRestaurant(session.user.id, session.activeOutletId);
  if (!outlet) redirect("/onboarding");
  if (!tiffinNavEnabled(outlet.outletType)) notFound();
  const actor = { userId: session.user.id, sessionId: session.session.id };
  let areas: Awaited<ReturnType<typeof listAreas>>;
  try {
    areas = await listAreas(actor, outlet.id);
  } catch (error) {
    if (error instanceof NotFoundError) notFound();
    if (error instanceof ForbiddenError) {
      return (
        <main className="tiffin-shell">
          <h1>Delivery areas</h1>
          <p className="tiffin-muted" role="alert">
            You do not have permission to view this outlet’s delivery areas.
          </p>
        </main>
      );
    }
    throw error;
  }
  return (
    <main className="tiffin-shell">
      <nav aria-label="Breadcrumb" className="tiffin-crumbs">
        <Link href="/dashboard/tiffin">Tiffin menu</Link>
        <Link href="/dashboard/tiffin/job-cards">Job cards</Link>
      </nav>
      <h1>Delivery areas</h1>
      <p className="tiffin-muted">
        Guests choose one of these areas when they book delivery, and your route list groups stops
        by area. Delivery is offered to guests only while at least one area exists and delivery is
        switched on in <Link href="/dashboard/settings">outlet settings</Link>. MenuMinute does not
        check addresses or promise delivery times.
      </p>
      <AreasEditor key={outlet.id} outletId={outlet.id} initialAreas={areas} />
    </main>
  );
}
