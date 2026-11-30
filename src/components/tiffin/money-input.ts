import { currencyExponent } from "@/lib/money";

/**
 * Converts what an owner types ("250", "250.50", "-12.5") into a decimal string of minor units for the
 * server, or null when it is not an exact amount in the currency's precision. Never rounds silently.
 */
export function toMinorUnits(text: string, currency: string, allowNegative = false): string | null {
  const exponent = currencyExponent(currency);
  if (exponent === null) return null;
  const pattern = new RegExp(
    `^${allowNegative ? "-?" : ""}(\\d{1,12})(?:\\.(\\d{1,${Math.max(exponent, 1)}}))?$`
  );
  const match = pattern.exec(text.trim());
  if (!match) return null;
  const whole = match[1]!;
  const fraction = match[2] ?? "";
  if (exponent === 0 && fraction !== "") return null;
  const minor = BigInt(whole + fraction.padEnd(exponent, "0").slice(0, exponent));
  if (minor === 0n) return null;
  const signed = text.trim().startsWith("-") ? -minor : minor;
  const asString = signed.toString();
  // The server accepts at most 11 digits of minor units.
  return asString.replace("-", "").length <= 11 ? asString : null;
}
