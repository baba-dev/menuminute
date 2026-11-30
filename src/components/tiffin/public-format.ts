import { currencyExponent } from "@/lib/money";

/** Minor units arrive as decimal strings; values are <= 2147483647 so Number is safe for display. */
export function formatPublicMinor(minor: string | number, currency: string): string {
  const exponent = currencyExponent(currency);
  const value = Number(minor);
  if (exponent === null || !Number.isFinite(value)) return `${String(minor)} ${currency}`;
  return new Intl.NumberFormat("en", {
    style: "currency",
    currency,
    minimumFractionDigits: exponent,
    maximumFractionDigits: exponent,
  }).format(value / 10 ** exponent);
}

/** Minutes from local midnight as HH:MM; 1440 (end of day) reads 24:00. */
export function formatMinute(minute: number): string {
  const h = Math.floor(minute / 60);
  const m = minute % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** localDate is an outlet-local calendar date; parse it UTC-anchored so the runner zone is irrelevant. */
export function formatDayHeading(localDate: string): string {
  const [y, m, d] = localDate.split("-").map(Number);
  if (!y || !m || !d) return localDate;
  return new Intl.DateTimeFormat("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
}
