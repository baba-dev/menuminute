import { Suspense } from "react";
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { safeReturnPath } from "@/lib/auth-return";
import { OpenAndroidNotification } from "./open-notification";

export const metadata = {
  title: "Open activity alert",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default async function AndroidNotificationPage({
  searchParams,
}: {
  searchParams: Promise<{ delivery?: string }>;
}) {
  if (!(await auth())) {
    const delivery = (await searchParams).delivery;
    const next = safeReturnPath(
      delivery && /^[0-9a-f-]{36}$/i.test(delivery)
        ? "/android/notification?delivery=" + delivery
        : null,
      ""
    );
    redirect(next ? "/login?next=" + encodeURIComponent(next) : "/login");
  }
  return (
    <Suspense>
      <OpenAndroidNotification />
    </Suspense>
  );
}
