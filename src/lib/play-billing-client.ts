/**
 * Google Play Billing via the native WebView bridge or the existing TWA Digital Goods API.
 * Nothing here grants an entitlement: it only collects a purchase token and hands it to the server,
 * which re-queries Google Play before anything is unlocked.
 */
import { nativePort, nativeRequest, type AndroidNativeWindow } from "@/lib/android-native";

export const PLAY_PAYMENT_METHOD = "https://play.google.com/billing";

interface DigitalGoodsPurchase {
  itemId: string;
  purchaseToken: string;
}
interface DigitalGoodsService {
  listPurchases?: () => Promise<DigitalGoodsPurchase[]>;
}
export interface PlayBillingWindow extends AndroidNativeWindow {
  getDigitalGoodsService?: (method: string) => Promise<DigitalGoodsService>;
  PaymentRequest?: new (
    methods: { supportedMethods: string; data: Record<string, unknown> }[],
    details: Record<string, unknown>
  ) => {
    show: () => Promise<{
      details: unknown;
      complete: (result?: "success" | "fail" | "unknown") => Promise<void>;
    }>;
  };
}

function browserWindow(): PlayBillingWindow {
  return window as unknown as PlayBillingWindow;
}

/** The purchase sheet exists only when Chrome exposes both APIs, i.e. inside the Play app. */
export function playBillingSupported(w: PlayBillingWindow = browserWindow()): boolean {
  return (
    Boolean(nativePort(w)) ||
    (typeof w.getDigitalGoodsService === "function" && typeof w.PaymentRequest === "function")
  );
}

export class PlayPurchaseNotLaunched extends Error {}

export class PlayPurchaseCancelled extends Error {
  constructor() {
    super("Purchase cancelled");
  }
}

/** Opens the Google Play purchase sheet for a subscription SKU and returns the purchase token. */
export async function purchaseWithPlay(
  sku: string,
  w: PlayBillingWindow = browserWindow(),
  binding?: { obfuscatedAccountId: string; basePlanId: string; attemptId?: string }
): Promise<string> {
  const port = nativePort(w);
  if (port) {
    let token: unknown;
    try {
      if (!binding || !/^[a-f0-9]{64}$/.test(binding.obfuscatedAccountId))
        throw new Error("Purchase is missing its organization authorization.");
      token = await nativeRequest(port, "billing.purchase", { sku, ...binding });
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("not-launched: "))
        throw new PlayPurchaseNotLaunched(error.message.slice("not-launched: ".length));
      if (error instanceof Error && error.message === "cancelled")
        throw new PlayPurchaseCancelled();
      throw error;
    }
    if (typeof token !== "string" || token.length < 16)
      throw new Error("Google Play did not return a purchase. Please try again.");
    return token;
  }
  if (!playBillingSupported(w) || !w.PaymentRequest)
    throw new Error("Google Play purchases are not available on this device.");
  const request = new w.PaymentRequest([{ supportedMethods: PLAY_PAYMENT_METHOD, data: { sku } }], {
    total: { label: "Total", amount: { currency: "USD", value: "0" } },
  });
  let response;
  try {
    response = await request.show();
  } catch {
    // Dismissing the sheet rejects the promise; this is not an error condition.
    throw new PlayPurchaseCancelled();
  }
  const token =
    response.details && typeof response.details === "object"
      ? (response.details as { purchaseToken?: unknown }).purchaseToken
      : undefined;
  if (typeof token !== "string" || token.length < 16) {
    await response.complete("fail");
    throw new Error("Google Play did not return a purchase. Please try again.");
  }
  // Completing only closes the payment UI. The server verifies and acknowledges with Google itself.
  await response.complete("success");
  return token;
}

/** Tokens of purchases Google Play still reports for this SKU, for restore after reinstall or a missed callback. */
export async function listPlayPurchaseTokens(
  sku: string,
  w: PlayBillingWindow = browserWindow()
): Promise<string[]> {
  const port = nativePort(w);
  if (port) {
    const tokens = await nativeRequest(port, "billing.restore", { sku });
    if (
      !Array.isArray(tokens) ||
      !tokens.every((token) => typeof token === "string" && token.length >= 16)
    )
      throw new Error("Google Play restore returned an invalid response.");
    return tokens as string[];
  }
  if (!playBillingSupported(w) || !w.getDigitalGoodsService) return [];
  const service = await w.getDigitalGoodsService(PLAY_PAYMENT_METHOD);
  if (typeof service.listPurchases !== "function") return [];
  const purchases = await service.listPurchases();
  return purchases.filter((p) => p.itemId === sku).map((p) => p.purchaseToken);
}

export type PlayLocalizedPrice = {
  formattedPrice: string;
  currency: string;
  period: "P1M";
};

/** Never substitute a web price or convert currencies for a Play offer. */
export async function queryPlayLocalizedPrice(
  sku: string,
  basePlanId: string,
  w: PlayBillingWindow = browserWindow()
): Promise<PlayLocalizedPrice | null> {
  const port = nativePort(w);
  if (!port) return null;
  try {
    const raw = (await nativeRequest(port, "billing.price", { sku, basePlanId }, 15_000)) as {
      sku?: unknown;
      basePlanId?: unknown;
      formattedPrice?: unknown;
      currency?: unknown;
      period?: unknown;
    } | null;
    if (
      !raw ||
      raw.sku !== sku ||
      raw.basePlanId !== basePlanId ||
      typeof raw.formattedPrice !== "string" ||
      raw.formattedPrice.length < 1 ||
      raw.formattedPrice.length > 80 ||
      typeof raw.currency !== "string" ||
      !/^[A-Z]{3}$/.test(raw.currency) ||
      raw.period !== "P1M"
    )
      return null;
    return { formattedPrice: raw.formattedPrice, currency: raw.currency, period: raw.period };
  } catch {
    return null;
  }
}
