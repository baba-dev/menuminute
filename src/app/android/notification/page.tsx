import { Suspense } from "react";
import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { OpenAndroidNotification } from "./open-notification";

export const metadata = {
  title: "Open activity alert",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default async function AndroidNotificationPage() {
  if (!(await auth())) redirect("/login");
  return (
    <Suspense>
      <OpenAndroidNotification />
    </Suspense>
  );
}
