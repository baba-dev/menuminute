import { redirect } from "next/navigation";
import Link from "next/link";
import { auth } from "@/lib/auth";
import { androidApprovalProof, handoffValue, hasAndroidHandoff } from "@/lib/android-handoff";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Connect MenuMinute Android",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default async function AndroidAuthorizePage({
  searchParams,
}: {
  searchParams: Promise<{ challenge?: string }>;
}) {
  const parsed = handoffValue.safeParse((await searchParams).challenge);
  if (!parsed.success || !(await hasAndroidHandoff(parsed.data)))
    return (
      <main className="panel stack">Invalid sign-in request. Return to the app and retry.</main>
    );
  const challenge = parsed.data;
  const session = await auth();
  if (!session)
    redirect("/login?next=" + encodeURIComponent("/android/authorize?challenge=" + challenge));
  if (!session.user.emailVerified || session.user.twoFactorEnabled)
    return (
      <main className="panel stack">
        This account needs email verification or an authenticator. Return to MenuMinute and sign in
        with email.
      </main>
    );
  return (
    <main className="panel stack" style={{ maxWidth: 480, margin: "48px auto", padding: 24 }}>
      <h1>Continue in MenuMinute</h1>
      <p>You are signed in as {session.user.email}.</p>
      <p>
        Only approve if you just started this sign-in yourself in MenuMinute Android. Never approve
        a link sent to you by another person.
      </p>
      <p>
        Check the code shown in the app: <strong>{challenge.slice(0, 8).toUpperCase()}</strong>
      </p>
      <form action="/api/app/android/authorize" method="post">
        <input type="hidden" name="challenge" value={challenge} />
        <input
          type="hidden"
          name="approval"
          value={androidApprovalProof(challenge, session.session.id)}
        />
        <button type="submit" className="button">
          Connect this Android app
        </button>
      </form>
      <Link
        href={
          "/login?switch=1&next=" + encodeURIComponent("/android/authorize?challenge=" + challenge)
        }
      >
        Use another account
      </Link>
    </main>
  );
}
