import { describe, expect, it } from "vitest";
import { type AndroidNativePort } from "../src/lib/android-native";
import {
  listPlayPurchaseTokens,
  playBillingSupported,
  PlayPurchaseCancelled,
  purchaseWithPlay,
  queryPlayLocalizedPrice,
} from "../src/lib/play-billing-client";

function portWith(reply: (action: string, sku: string) => Record<string, unknown>) {
  const port: AndroidNativePort = {
    onmessage: null,
    postMessage(message) {
      const request = JSON.parse(message) as { id: string; action: string; sku: string };
      port.onmessage?.({
        data: JSON.stringify({ id: request.id, ...reply(request.action, request.sku) }),
      });
    },
  };
  return { MenuMinuteNative: port };
}

const binding = { obfuscatedAccountId: "a".repeat(64), basePlanId: "monthly" };

describe("Android WebView Play transport", () => {
  it("uses the native transport without granting entitlements locally", async () => {
    const token = ["play", "purchase", "test", "12345678"].join("-");
    const w = portWith((action, sku) => {
      expect(sku).toBe("menuminute_ordering");
      return { value: action === "billing.purchase" ? token : [token] };
    });
    expect(playBillingSupported(w)).toBe(true);
    expect(await purchaseWithPlay("menuminute_ordering", w, binding)).toBe(token);
    expect(await listPlayPurchaseTokens("menuminute_ordering", w)).toEqual([token]);
  });

  it("treats cancellation separately and rejects malformed callbacks", async () => {
    const cancelled = portWith(() => ({ error: "cancelled" }));
    await expect(
      purchaseWithPlay("menuminute_ordering", cancelled, binding)
    ).rejects.toBeInstanceOf(PlayPurchaseCancelled);
    const invalid = portWith(() => ({ value: true }));
    await expect(purchaseWithPlay("menuminute_ordering", invalid, binding)).rejects.toThrow();
    await expect(listPlayPurchaseTokens("menuminute_ordering", invalid)).rejects.toThrow();
  });

  it("requires an organization binding before native checkout", async () => {
    const w = portWith(() => {
      throw new Error("must not reach native billing");
    });
    await expect(purchaseWithPlay("menuminute_ordering", w)).rejects.toThrow(
      "missing its organization authorization"
    );
  });

  it("accepts only a matching monthly Play price and never fabricates a fallback", async () => {
    const quote = {
      sku: "menuminute_ordering",
      basePlanId: "monthly",
      formattedPrice: "₹499",
      currency: "INR",
      period: "P1M",
    };
    const w = portWith(() => ({ value: quote }));
    expect(await queryPlayLocalizedPrice(quote.sku, "monthly", w)).toEqual({
      formattedPrice: "₹499",
      currency: "INR",
      period: "P1M",
    });
    const wrong = portWith(() => ({ value: { ...quote, period: "P1Y" } }));
    expect(await queryPlayLocalizedPrice(quote.sku, "monthly", wrong)).toBeNull();
    expect(await queryPlayLocalizedPrice(quote.sku, "monthly", {})).toBeNull();
  });

  it("does not expose Play checkout in a normal browser", () => {
    expect(playBillingSupported({})).toBe(false);
  });
});
