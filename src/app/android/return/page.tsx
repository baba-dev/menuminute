export const metadata = {
  title: "Return to MenuMinute",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};

export default function AndroidReturnPage() {
  return (
    <main className="panel stack">
      <h1>Return to the MenuMinute app</h1>
      <p>If the app did not open, restart sign-in from MenuMinute. Do not share this link.</p>
    </main>
  );
}
