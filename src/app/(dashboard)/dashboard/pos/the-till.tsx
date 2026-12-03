"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Minus,
  Plus,
  Search,
  Settings2,
  ShoppingBasket,
  BookOpenText,
  Utensils,
  Printer,
  Wallet,
  X,
} from "lucide-react";
import type {
  PosWorkspace,
  PosSaleResult,
  PosRegisterRow,
  PosRepeatSelection,
} from "@/modules/pos/service";
import { prepareRepeatCart } from "@/lib/pos/repeat-selection";
import {
  getOnlineStatus,
  getServerOnlineStatus,
  subscribeOnlineStatus,
} from "@/lib/pwa/connectivity";
import type { QuoteInput } from "@/modules/orders/quote";
import {
  fetchMutationWithDeadline,
  MutationOutcomeUnknownError,
} from "@/lib/pwa/mutation-deadline";
import { previewMerchantSalesTax } from "@/modules/tax/sales-tax";
import type { CheckoutTaxPolicy } from "@/modules/tax/checkout";
import { resolvePosDisplayTotals } from "@/modules/pos/display-totals";
import { PosNavigation } from "./pos-navigation";
import { PosGuestLookup } from "./pos-guest-lookup";
import { PosIncomingOrders } from "./pos-incoming-orders";
import { PosOrderRegister } from "./pos-order-register";
import {
  readTerminalReceiptSettings,
  saveTerminalReceiptSettings,
  reserveReceiptWindow,
  receiptHref,
  dispatchReceiptToWindow,
  discardReservedWindow,
  type ReceiptPaper,
} from "@/lib/pos/receipt-printing";

type Menu = PosWorkspace["menus"][number];
type Dish = Menu["categories"][number]["items"][number];
type Line = QuoteInput["lines"][number];
type CartLine = {
  id: string;
  line: Line;
  name: string;
  variantName: string | null;
  unitMinor: number;
};
type AttachOrder = PosWorkspace["attachable"][number];

function money(minor: number | string, currency: string) {
  const precision =
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  const amount = Number(minor) / 10 ** precision;
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(amount);
}
async function json<T>(response: Response): Promise<T> {
  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(
      result?.message ??
        (response.status === 409
          ? "Another operator changed this order. Refresh and retry."
          : "The request failed.")
    );
    Object.assign(error, { statusCode: response.status });
    throw error;
  }
  return result as T;
}

function subscribeUrl(notify: () => void) {
  window.addEventListener("popstate", notify);
  return () => window.removeEventListener("popstate", notify);
}
export function TheTill({
  organizationId,
  outletId,
  initial,
  publishedSummary = null,
}: {
  organizationId: string;
  outletId: string;
  initial: PosWorkspace;
  /** Committed public-menu totals, distinct from the POS-only checkout catalogue. */
  publishedSummary?: { menus: number; dishes: number } | null;
}) {
  const endpoint =
    "/api/organizations/" +
    encodeURIComponent(organizationId) +
    "/outlets/" +
    encodeURIComponent(outletId) +
    "/pos";
  const online = useSyncExternalStore(
    subscribeOnlineStatus,
    getOnlineStatus,
    getServerOnlineStatus
  );
  const [workspace, setWorkspace] = useState(initial);
  const [selectedMenu, setSelectedMenu] = useState(initial.menus[0]?.id ?? "");
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [taxPolicyState, setTaxPolicyState] = useState<{
    fingerprint: string;
    policy: CheckoutTaxPolicy;
  } | null>(null);
  const [taxQuoteError, setTaxQuoteError] = useState("");
  const [taxQuoteRefresh, setTaxQuoteRefresh] = useState(0);
  const [dish, setDish] = useState<Dish | null>(null);
  const [editingLineId, setEditingLineId] = useState<string | null>(null);
  const [mobileTicketOpen, setMobileTicketOpen] = useState(false);
  const mobileTicketRef = useRef<HTMLElement>(null);
  const mobileTicketToggleRef = useRef<HTMLButtonElement>(null);
  const wasMobileTicketOpen = useRef(false);
  const inlineConfigRef = useRef<HTMLDivElement>(null);
  const [variant, setVariant] = useState("");
  const [groups, setGroups] = useState<Record<string, string[]>>({});
  const [customerPhone, setCustomerPhone] = useState("");
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<"dine_in" | "pickup">(
    initial.context.fulfillmentModes.includes("pickup") ? "pickup" : "dine_in"
  );
  const [tableId, setTableId] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [markAsPaid, setMarkAsPaid] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<
    "cash" | "upi_external" | "card_external" | "bank_external" | "other"
  >("cash");
  const [printInvoice, setPrintInvoice] = useState(false);
  const [receiptPaper, setReceiptPaper] = useState<ReceiptPaper>("80");
  const [printFallback, setPrintFallback] = useState<string | null>(null);
  const [submitFeedback, setSubmitFeedback] = useState<"idle" | "success" | "error">("idle");
  const feedbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [success, setSuccess] = useState<PosSaleResult | null>(null);
  const [editingSettings, setEditingSettings] = useState(!initial.context.enabled);
  const sellerTriggerUsed = useRef(false);
  useEffect(() => {
    if (mobileTicketOpen) mobileTicketRef.current?.focus();
    else if (wasMobileTicketOpen.current) mobileTicketToggleRef.current?.focus();
    wasMobileTicketOpen.current = mobileTicketOpen;
  }, [mobileTicketOpen]);
  useEffect(() => {
    if (!dish || mobileTicketOpen) return;
    // Editing from the mobile ticket closes the sheet; focus the inline editor.
    const frame = window.requestAnimationFrame(() => {
      inlineConfigRef.current?.scrollIntoView({
        block: "center",
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      });
      inlineConfigRef.current?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [dish, mobileTicketOpen]);
  useEffect(() => {
    const onAndroidBack = (event: Event) => {
      if (event.defaultPrevented) return;
      if (mobileTicketOpen) {
        event.preventDefault();
        setMobileTicketOpen(false);
      } else if (busy || dish) {
        // Do not discard a configured dish or abandon an uncertain mutation.
        event.preventDefault();
        if (dish) setMessage("Finish or close dish customization before leaving the till.");
      }
    };
    document.addEventListener("menuminute:android-back", onAndroidBack);
    return () => document.removeEventListener("menuminute:android-back", onAndroidBack);
  }, [mobileTicketOpen, busy, dish]);

  const incomingOrderId = useSyncExternalStore(
    subscribeUrl,
    () => {
      const id = new URLSearchParams(window.location.search).get("attachOrder") ?? "";
      return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? id : "";
    },
    () => ""
  );
  // The seller trigger lives in the hero; reveal the form below the POS navigation.
  useEffect(() => {
    if (editingSettings && sellerTriggerUsed.current)
      document.getElementById("pos-seller-settings")?.scrollIntoView({ block: "start" });
  }, [editingSettings]);
  const incomingOrder = workspace.attachable.find((o) => o.orderId === incomingOrderId);
  const seller = workspace.context.seller;
  const [legalName, setLegalName] = useState(seller?.legalName ?? initial.context.outletName);
  const [address, setAddress] = useState(seller?.registeredAddress ?? "");
  const [taxRegime, setTaxRegime] = useState<"unconfigured" | "not_registered" | "requires_review">(
    seller?.taxRegime ?? "unconfigured"
  );
  const [taxRegistration, setTaxRegistration] = useState(seller?.taxRegistration ?? "");
  const commandRef = useRef<{ fingerprint: string; key: string } | null>(null);
  // Volatile only: never persist customer data or purchase state in web storage.
  // An uncertain result must be reconciled, not transformed into a new sale.
  const [uncertainChecked, setUncertainChecked] = useState(false);
  const [uncertainSale, setUncertainSale] = useState<{
    input: Record<string, unknown>;
    key: string;
  } | null>(null);
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const settings = readTerminalReceiptSettings(outletId);
      setPrintInvoice(settings.enabled);
      setReceiptPaper(settings.paper);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [outletId]);
  useEffect(
    () => () => {
      if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    },
    []
  );
  function feedback(next: "success" | "error") {
    if (feedbackTimer.current) clearTimeout(feedbackTimer.current);
    setSubmitFeedback(next);
    feedbackTimer.current = setTimeout(() => {
      setSubmitFeedback("idle");
      feedbackTimer.current = null;
    }, 1000);
  }
  function changePrint(enabled: boolean, paper: ReceiptPaper = receiptPaper) {
    setPrintInvoice(enabled);
    setReceiptPaper(paper);
    saveTerminalReceiptSettings(outletId, { enabled, paper });
  }
  const attachKeys = useRef<Record<string, string>>({});
  const menu = workspace.menus.find((m) => m.id === selectedMenu) ?? workspace.menus[0];
  const currency = workspace.context.currency;
  const { menus: publishedMenus, dishes: publishedDishes } = resolvePosDisplayTotals(
    workspace.context.enabled,
    workspace.menus,
    publishedSummary
  );
  const dishes = useMemo(
    () =>
      menu?.categories
        .filter((c) => !category || c.id === category)
        .flatMap((c) =>
          c.items.filter((i) => i.name.toLowerCase().includes(search.trim().toLowerCase()))
        ) ?? [],
    [menu, category, search]
  );
  const subtotal = cart.reduce((sum, c) => sum + BigInt(c.unitMinor) * BigInt(c.line.quantity), 0n);
  const taxFingerprint = cart
    .map((item) =>
      [
        item.line.dishId,
        item.line.variantId,
        item.line.quantity,
        item.unitMinor,
        item.line.groups.map((g) => g.groupId + ":" + g.optionIds.join(",")).join("|"),
      ].join(":")
    )
    .join(";");
  const taxPolicy = taxPolicyState?.fingerprint === taxFingerprint ? taxPolicyState.policy : null;
  let taxQuote: ReturnType<typeof previewMerchantSalesTax> | null = null;
  if (taxPolicy?.currency === currency && cart.length) {
    try {
      taxQuote = previewMerchantSalesTax(
        currency,
        cart.map((item) => String(BigInt(item.unitMinor) * BigInt(item.line.quantity))),
        {
          status: taxPolicy.applied ? "configured" : "no_tax",
          label: taxPolicy.label,
          rateBps: taxPolicy.applied ? taxPolicy.rateBps : 0,
          inclusive: taxPolicy.inclusive,
        }
      );
    } catch {
      taxQuote = null;
    }
  }
  const canCheckout = Boolean(
    online &&
    !uncertainSale &&
    workspace.context.enabled &&
    menu?.open &&
    cart.length > 0 &&
    !busy &&
    taxQuote
  );

  useEffect(() => {
    const invalidateQuote = () => {
      setTaxPolicyState(null);
      setTaxQuoteRefresh((revision) => revision + 1);
    };
    window.addEventListener("online", invalidateQuote);
    window.addEventListener("offline", invalidateQuote);
    return () => {
      window.removeEventListener("online", invalidateQuote);
      window.removeEventListener("offline", invalidateQuote);
    };
  }, []);

  useEffect(() => {
    if (!workspace.context.enabled || !online) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => {
      controller.abort();
      setTaxPolicyState(null);
      setTaxQuoteError("Tax quote timed out. Reconnect or refresh before checkout.");
    }, 12_000);
    void fetch(endpoint + "/tax-quote", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Unable to retrieve the current POS tax settings.");
        return response.json() as Promise<CheckoutTaxPolicy>;
      })
      .then((policy) => {
        if (controller.signal.aborted) return;
        if (policy.currency !== currency) throw new Error("Outlet currency changed. Refresh POS.");
        setTaxPolicyState({ fingerprint: taxFingerprint, policy });
        setTaxQuoteError("");
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setTaxQuoteError(error instanceof Error ? error.message : "Tax quote unavailable.");
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [endpoint, workspace.context.enabled, currency, taxFingerprint, taxQuoteRefresh, online]);

  async function refresh() {
    const fresh = await json<PosWorkspace>(await fetch(endpoint, { cache: "no-store" }));
    setWorkspace(fresh);
    if (!fresh.menus.some((m) => m.id === selectedMenu)) setSelectedMenu(fresh.menus[0]?.id ?? "");
  }
  async function repeatOrder(order: PosRegisterRow) {
    if (busy || uncertainSale) return;
    setBusy(true);
    setMessage("");
    try {
      const [snapshot, fresh] = await Promise.all([
        json<PosRepeatSelection>(
          await fetch(endpoint + "?view=repeat&orderId=" + encodeURIComponent(order.orderId), {
            cache: "no-store",
          })
        ),
        json<PosWorkspace>(await fetch(endpoint, { cache: "no-store" })),
      ]);
      const prepared = prepareRepeatCart(snapshot, fresh.menus, selectedMenu);
      if (cart.length && !window.confirm("Replace the current ticket with this repeated order?")) {
        return;
      }
      setWorkspace(fresh);
      setSelectedMenu(prepared.menuId);
      setCart(prepared.items.map((item) => ({ ...item, id: crypto.randomUUID() })));
      setCategory("");
      setSearch("");
      setDish(null);
      setEditingLineId(null);
      setCustomerPhone("");
      setNote("");
      setTableId("");
      setMarkAsPaid(false);
      setSuccess(null);
      setPrintFallback(null);
      commandRef.current = null;
      setMessage(
        "Order #" +
          order.orderNumber +
          " copied to a NEW draft. Current menu prices apply. Review the ticket before placing it; no new order or payment has been recorded."
      );
      if (window.innerWidth < 760) setMobileTicketOpen(true);
      window.requestAnimationFrame(() => {
        document
          .querySelector(".till-cart")
          ?.scrollIntoView({ block: "start", behavior: "smooth" });
      });
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Unable to repeat this order.");
    } finally {
      setBusy(false);
    }
  }
  async function configure(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    setBusy(true);
    try {
      await json(
        await fetch(endpoint + "/settings", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            expectedRevision: workspace.context.revision,
            enabled: true,
            legalName,
            registeredAddress: address,
            country: workspace.context.country,
            taxRegime,
            taxRegistration: taxRegistration || null,
          }),
        })
      );
      await refresh();
      setEditingSettings(false);
      setMessage(
        "Point of Sale order entry is enabled. Staff-recorded payments are available; fiscal documents require separate approval."
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Unable to save settings.");
    } finally {
      setBusy(false);
    }
  }
  function openDish(item: Dish) {
    if (item.soldOut || !item.open || busy) return;
    const validVariants = item.variants.filter((v) => v.isAvailable);
    const needsOptions = item.addOnGroups.some((g) => g.min > 0);
    // Fast path: no mandatory configuration. Optional add-ons remain editable in ticket.
    if (!needsOptions && (item.variants.length === 0 || validVariants.length === 1)) {
      const singleVariant = item.variants.length ? validVariants[0] : undefined;
      const line: Line = {
        dishId: item.id,
        variantId: singleVariant?.id ?? null,
        groups: item.addOnGroups.map((g) => ({ groupId: g.id, optionIds: [] })),
        quantity: 1,
      };
      setCart((previous) => {
        const match = previous.find(
          (c) =>
            c.line.dishId === line.dishId &&
            c.line.variantId === line.variantId &&
            !c.line.note &&
            JSON.stringify(c.line.groups) === JSON.stringify(line.groups)
        );
        if (match)
          return previous.map((c) =>
            c.id === match.id
              ? { ...c, line: { ...c.line, quantity: Math.min(99, c.line.quantity + 1) } }
              : c
          );
        if (previous.length >= 50) return previous;
        return [
          ...previous,
          {
            id: crypto.randomUUID(),
            line,
            name: item.name,
            variantName: singleVariant?.name ?? null,
            unitMinor: singleVariant?.priceMinor ?? item.priceMinor,
          },
        ];
      });
      commandRef.current = null;
      setMessage("");
      return;
    }
    setEditingLineId(null);
    setDish(item);
    setVariant("");
    setGroups({});
    setMessage("");
  }
  function customizeCartLine(entry: CartLine) {
    const item = workspace.menus
      .flatMap((m) => m.categories.flatMap((c) => c.items))
      .find((candidate) => candidate.id === entry.line.dishId);
    if (!item) return setMessage("This dish is no longer in the published menu.");
    setDish(item);
    setVariant(entry.line.variantId ?? "");
    setGroups(Object.fromEntries(entry.line.groups.map((g) => [g.groupId, g.optionIds])));
    setEditingLineId(entry.id);
    setMobileTicketOpen(false);
  }
  function choose(groupId: string, optionId: string, maximum: number) {
    setGroups((old) => {
      const values = old[groupId] ?? [];
      const next = values.includes(optionId)
        ? values.filter((id) => id !== optionId)
        : maximum === 1
          ? [optionId]
          : values.length < maximum
            ? [...values, optionId]
            : values;
      return { ...old, [groupId]: next };
    });
  }
  function addDish() {
    if (!dish || !menu) return;
    const selectedVariant = dish.variants.find((v) => v.id === variant);
    if (dish.variants.length && !selectedVariant) return setMessage("Select a variant.");
    const selectedGroups = dish.addOnGroups.map((g) => ({
      groupId: g.id,
      optionIds: groups[g.id] ?? [],
    }));
    if (dish.addOnGroups.some((g) => (groups[g.id] ?? []).length < g.min))
      return setMessage("Complete the required add-ons.");
    const optionsMinor = dish.addOnGroups.reduce(
      (s, g) =>
        s +
        g.options
          .filter((o) => (groups[g.id] ?? []).includes(o.id))
          .reduce((v, o) => v + o.priceMinor, 0),
      0
    );
    const unitMinor = (selectedVariant?.priceMinor ?? dish.priceMinor) + optionsMinor;
    const line: Line = {
      dishId: dish.id,
      variantId: selectedVariant?.id ?? null,
      groups: selectedGroups,
      quantity: 1,
    };
    setCart((prev) =>
      editingLineId
        ? prev.map((entry) =>
            entry.id === editingLineId
              ? {
                  ...entry,
                  line: {
                    ...line,
                    quantity: entry.line.quantity,
                    ...(entry.line.note !== undefined ? { note: entry.line.note } : {}),
                  },
                  name: dish.name,
                  variantName: selectedVariant?.name ?? null,
                  unitMinor,
                }
              : entry
          )
        : prev.length >= 50
          ? prev
          : [
              ...prev,
              {
                id: crypto.randomUUID(),
                line,
                name: dish.name,
                variantName: selectedVariant?.name ?? null,
                unitMinor,
              },
            ]
    );
    commandRef.current = null;
    setDish(null);
    setEditingLineId(null);
    setMessage("");
  }
  /** `undefined` closes the dish-note editor; an empty string opens it. */
  function setLineNote(id: string, value: string | undefined) {
    setCart((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        const { note: _previous, ...rest } = c.line;
        void _previous;
        return { ...c, line: value === undefined ? rest : { ...rest, note: value.slice(0, 200) } };
      })
    );
    commandRef.current = null;
  }
  function changeQty(id: string, delta: number) {
    setCart((prev) =>
      prev.flatMap((c) =>
        c.id === id
          ? c.line.quantity + delta <= 0
            ? []
            : [{ ...c, line: { ...c.line, quantity: Math.min(99, c.line.quantity + delta) } }]
          : [c]
      )
    );
    commandRef.current = null;
  }
  async function recoverUncertainSale() {
    if (!uncertainSale || busy || !navigator.onLine) return;
    setBusy(true);
    setMessage("");
    try {
      const outcome = await json<
        { state: "confirmed"; sale: PosSaleResult } | { state: "unconfirmed" }
      >(
        await fetch(endpoint, {
          method: "POST",
          cache: "no-store",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "recover",
            input: { ...uncertainSale.input, key: uncertainSale.key },
          }),
        })
      );
      if (outcome.state === "confirmed") {
        setSuccess(outcome.sale);
        setCart([]);
        setMobileTicketOpen(false);
        setMarkAsPaid(false);
        setPaymentMethod("cash");
        setCustomerPhone("");
        setNote("");
        setTableId("");
        setUncertainSale(null);
        commandRef.current = null;
        setMessage(
          "Original order verified in the register. No new sale was submitted and no receipt was automatically printed."
        );
        await refresh().catch(() => {
          setMessage(
            "Original sale confirmed. Register refresh unavailable; check the receipt directly."
          );
        });
      } else {
        setUncertainChecked(true);
        setMessage(
          "No confirmed sale was found yet. The original request may still be processing. Do not place another sale; check the register and reconcile this attempt before starting over."
        );
      }
    } catch {
      setMessage(
        "Could not verify the original sale. Do not submit a new order until the register and payment evidence have been checked."
      );
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!navigator.onLine || uncertainSale || !menu || !canCheckout || !taxQuote || !taxPolicy)
      return;
    const reservedWindow = printInvoice ? reserveReceiptWindow() : null;
    setBusy(true);
    setSubmitFeedback("idle");
    setMessage("");
    setPrintFallback(null);
    setSuccess(null);
    const payload = {
      selection: {
        menuId: menu.id,
        expectedRevision: menu.revision,
        // Empty dish notes are dropped so they never change the request fingerprint.
        lines: cart.map(({ line }) => {
          const { note, ...rest } = line;
          return note?.trim() ? { ...rest, note: note.trim() } : rest;
        }),
      },
      fulfillmentMode: mode,
      tableId: mode === "dine_in" ? tableId || null : null,
      customerName: "",
      customerPhone,
      notes: note,
      expectedSubtotalMinor: subtotal.toString(),
      expectedTaxRevision: taxPolicy.revision,
      expectedTotalMinor: taxQuote.totalMinor,
      expectedTaxMinor: taxQuote.taxMinor,
      markAsPaid,
      paymentMethod: markAsPaid ? paymentMethod : null,
    };
    const fingerprint = JSON.stringify(payload);
    if (!commandRef.current || commandRef.current.fingerprint !== fingerprint)
      commandRef.current = { fingerprint, key: crypto.randomUUID() };
    const attemptKey = commandRef.current.key;
    try {
      const result = await json<PosSaleResult>(
        await fetchMutationWithDeadline(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "submit",
            input: { ...payload, key: commandRef.current.key },
          }),
        })
      );
      setSuccess(result);
      setCart([]);
      setMobileTicketOpen(false);
      setMarkAsPaid(false);
      setPaymentMethod("cash");
      setCustomerPhone("");
      setNote("");
      setTableId("");
      commandRef.current = null;
      feedback("success");
      if (printInvoice) {
        try {
          const url = receiptHref(result.saleId, receiptPaper, true);
          if (!dispatchReceiptToWindow(reservedWindow, url)) {
            setPrintFallback(receiptHref(result.saleId, receiptPaper, false));
            setMessage(
              "Order recorded. Automatic print was blocked; open the receipt to print it manually."
            );
          }
        } catch {
          discardReservedWindow(reservedWindow);
          setMessage("Order recorded successfully, but receipt printing could not be opened.");
        }
      }
      try {
        await refresh();
      } catch {
        setMessage(
          "Order recorded successfully. Register refresh failed; reload this page to see the latest entries."
        );
      }
    } catch (e) {
      discardReservedWindow(reservedWindow);
      if (
        e instanceof TypeError ||
        e instanceof MutationOutcomeUnknownError ||
        (e instanceof Error && e.name === "AbortError") ||
        (e instanceof Error &&
          "statusCode" in e &&
          typeof e.statusCode === "number" &&
          e.statusCode >= 500)
      ) {
        // A lost fetch response may be a successfully committed order.
        setSubmitFeedback("idle");
        setUncertainChecked(false);
        setUncertainSale({ input: payload, key: attemptKey });
        setMobileTicketOpen(false);
        setMessage(
          "The original sale outcome is unknown. Use Check original sale below before changing the ticket. No automatic retry will occur."
        );
      } else {
        feedback("error");
        if (e instanceof Error && "statusCode" in e && e.statusCode === 409) {
          // A stale quote is rejected transactionally. Keep the ticket for review,
          // refresh the tax policy, and force a new command key on confirmation.
          setTaxPolicyState(null);
          setTaxQuoteRefresh((revision) => revision + 1);
          commandRef.current = null;
        }
        setMessage(
          e instanceof Error
            ? e.message
            : "Order was not confirmed. Retry the same cart to recover it."
        );
      }
    } finally {
      setBusy(false);
    }
  }
  async function attach(order: AttachOrder) {
    if (busy || uncertainSale || !navigator.onLine) return;
    setBusy(true);
    setMessage("");
    setSuccess(null);
    attachKeys.current[order.orderId] ??= crypto.randomUUID();
    try {
      const result = await json<PosSaleResult>(
        await fetchMutationWithDeadline(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "attach",
            input: { key: attachKeys.current[order.orderId], orderId: order.orderId },
          }),
        })
      );
      setSuccess(result);
      delete attachKeys.current[order.orderId];
      await refresh();
    } catch (e) {
      setMessage(
        (e instanceof Error ? e.message : "Unable to attach this ticket.") +
          " Check the existing register before retrying attachment. No automatic retry occurs."
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="till-page pos-editorial" data-testid="pos-till">
      <header className="till-heading pos-hero">
        <div>
          <span className="till-eyebrow">MENUMINUTE / POINT OF SALE</span>
          <h1>Service, meet settlement.</h1>
          <p>
            Record counter sales, prepare bills and manage cashier payments here. Use Orders to
            accept guest requests and Kitchen for preparation.
          </p>
        </div>
        <div className="till-heading-actions">
          <Link href="/dashboard/orders">
            Open Orders <ArrowRight size={15} />
          </Link>
          {workspace.context.canConfigure && workspace.context.enabled && (
            <button
              type="button"
              className="pos-seller-link"
              aria-expanded={editingSettings}
              aria-controls="pos-seller-settings"
              onClick={() => {
                sellerTriggerUsed.current = true;
                setEditingSettings((value) => !value);
              }}
            >
              <Settings2 size={15} aria-hidden="true" /> Seller details
            </button>
          )}
        </div>
        <span className="pos-hero-caption" aria-hidden="true">
          CRAFTED FOR THE COUNTER
        </span>
      </header>
      <div className="pos-body">
        <PosNavigation active="till" />
        {incomingOrderId && (
          <div role="status" className="mb-4 rounded-xl border border-amber-500/50 p-4">
            {incomingOrder ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <strong>Incoming order #{incomingOrder.orderNumber}</strong>
                  <p className="text-xs">
                    Eligible to attach to the draft POS ·{" "}
                    {money(incomingOrder.subtotalMinor, incomingOrder.currency)} pre-tax. Attachment
                    does not collect or record payment.
                  </p>
                </div>
                <button
                  disabled={busy || !online || !!uncertainSale}
                  type="button"
                  onClick={() => void attach(incomingOrder)}
                  className="min-h-11 rounded-lg border border-amber-500 px-4 py-2 text-sm font-semibold"
                >
                  {busy ? "Linking…" : "Attach order to draft sale"}
                </button>
              </div>
            ) : (
              <p className="text-sm">
                This order is not eligible for POS attachment in the selected outlet. It may already
                be attached, paid, or unavailable.
              </p>
            )}
          </div>
        )}
        <section className="pos-overview" aria-label="Point of Sale overview">
          <div className="pos-section-header">
            <span className="till-eyebrow">THE COUNTER AT A GLANCE</span>
            <small>Current outlet · Local business day</small>
          </div>
          <div className="pos-metrics">
            <div className="pos-metric">
              <ShoppingBasket aria-hidden="true" />
              <span>Total Sales Today</span>
              <strong>{money(workspace.kpis.totalSalesMinor, currency)}</strong>
              <small>Paid orders placed today · Net of recorded refunds</small>
            </div>
            <div className="pos-metric">
              <BookOpenText aria-hidden="true" />
              <span>Published menus</span>
              <strong>{publishedMenus ?? "—"}</strong>
              <small>
                {publishedMenus === null
                  ? "Menu totals unavailable for this role"
                  : "Live menus in this outlet"}
              </small>
            </div>
            <div className="pos-metric">
              <Utensils aria-hidden="true" />
              <span>Food Items on Menu</span>
              <strong>{publishedDishes ?? "—"}</strong>
              <small>
                {publishedDishes === null
                  ? "Menu totals unavailable for this role"
                  : "Unique published dishes"}
              </small>
            </div>
            <div className="pos-metric">
              <ClipboardList aria-hidden="true" />
              <span>Total Orders Today</span>
              <strong>{workspace.context.enabled ? workspace.kpis.totalOrders : "—"}</strong>
              <small>
                {workspace.context.enabled
                  ? "All channels · Including pending and cancelled"
                  : "Available after POS activation"}
              </small>
            </div>
          </div>
        </section>
        {message && (
          <div role="alert" className="till-notice">
            {message}
          </div>
        )}
        {uncertainSale && (
          <section role="alert" className="till-notice" aria-label="Unconfirmed POS submission">
            <strong>Original sale needs verification</strong>
            <p>
              Checkout is locked to prevent a new operation while the previous result is unknown.
              Check the existing sale before editing or abandoning this ticket. An absent result
              does not prove the sale failed.
            </p>
            <button
              type="button"
              className="till-primary"
              disabled={busy || !online}
              onClick={() => void recoverUncertainSale()}
            >
              {busy ? "Checking original sale…" : "Check original sale (read-only)"}
            </button>
            {uncertainChecked && (
              <button
                type="button"
                className="till-clear"
                disabled={busy}
                onClick={() => {
                  // The unchanged cart keeps its idempotency key, so a resubmit replays the original.
                  setUncertainSale(null);
                  setUncertainChecked(false);
                }}
              >
                I verified it in the register — resume the till
              </button>
            )}
            <p>Review the POS register on this page, without leaving this unfinished recovery.</p>
          </section>
        )}
        {success && (
          <div role="status" className="till-success">
            <CheckCircle2 size={20} />
            <div>
              <strong>Dispatched · Order #{success.orderNumber}</strong>
              <p>
                Sale {success.saleId} ·{" "}
                {money(success.totalMinor ?? success.subtotalMinor, success.currency)} total due ·
                Payment{" "}
                {success.paymentStatus === "complete" ? "Complete (staff recorded)" : "Pending"}.
                The order was accepted and sent to service. This confirmation is not a receipt or
                tax invoice.
              </p>
            </div>
            <Link href="/dashboard/orders">View orders</Link>
            {printFallback && (
              <Link href={printFallback} target="_blank" rel="noopener">
                Open receipt to print
              </Link>
            )}
          </div>
        )}
        {editingSettings && workspace.context.canConfigure && (
          <form
            id="pos-seller-settings"
            className="till-settings"
            onSubmit={(e) => void configure(e)}
          >
            <div>
              <span className="till-eyebrow">SELLER IDENTITY · OWNER / ADMIN</span>
              <h2>Activate Point of Sale</h2>
              <p>
                Record genuine merchant identity. Tax profiles and legally issued documents are
                separately release-gated; selecting a status here is not tax certification.
              </p>
            </div>
            <label>
              Legal seller name
              <input
                required
                maxLength={160}
                value={legalName}
                onChange={(e) => setLegalName(e.target.value)}
              />
            </label>
            <label>
              Registered seller address
              <textarea
                required
                minLength={5}
                maxLength={500}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
              />
            </label>
            <label>
              Tax review status
              <select
                value={taxRegime}
                onChange={(e) => setTaxRegime(e.target.value as typeof taxRegime)}
              >
                <option value="unconfigured">Not configured</option>
                <option value="requires_review">Requires accountant review</option>
                <option value="not_registered">
                  Merchant declares not registered (unverified)
                </option>
              </select>
            </label>
            <label>
              Tax registration, if any
              <input
                maxLength={64}
                value={taxRegistration}
                onChange={(e) => setTaxRegistration(e.target.value)}
              />
            </label>
            <button className="till-primary" type="submit" disabled={busy}>
              {busy ? "Saving…" : "Save seller details and enable POS"}
            </button>
          </form>
        )}
        {workspace.context.enabled && (
          <div
            className={"till-layout" + (mobileTicketOpen ? " is-mobile-ticket-open" : "")}
            inert={!!uncertainSale}
          >
            <button
              type="button"
              className="pos-mobile-ticket-toggle"
              ref={mobileTicketToggleRef}
              aria-expanded={mobileTicketOpen}
              aria-controls="pos-mobile-ticket"
              onClick={() => setMobileTicketOpen(true)}
            >
              <ShoppingBasket size={19} aria-hidden="true" />
              View Ticket · {cart.reduce((count, entry) => count + entry.line.quantity, 0)} items
              <strong>{money(subtotal.toString(), currency)}</strong>
            </button>
            <section className="till-catalog" aria-label="Published menu">
              <div className="till-sectionhead">
                <div>
                  <span className="till-eyebrow">01 / FAST ENTRY</span>
                  <h2>Published menu</h2>
                </div>
                <span>{dishes.length} dishes</span>
              </div>
              <div className="till-tools">
                <select
                  aria-label="Published menu"
                  value={menu?.id ?? ""}
                  onChange={(e) => {
                    if (cart.length) {
                      setMessage("Clear your current cart before switching menus.");
                      return;
                    }
                    setSelectedMenu(e.target.value);
                    setCategory("");
                  }}
                >
                  {workspace.menus.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · revision {m.revision}
                    </option>
                  ))}
                </select>
                <label className="till-search">
                  <Search size={17} />
                  <input
                    aria-label="Find a dish"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Find a dish…"
                  />
                </label>
              </div>
              <div className="till-categories">
                <button
                  type="button"
                  className={!category ? "active" : ""}
                  onClick={() => setCategory("")}
                >
                  All dishes
                </button>
                {menu?.categories.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    className={category === c.id ? "active" : ""}
                    onClick={() => setCategory(c.id)}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
              {!menu?.open && (
                <p className="till-notice">This menu is outside its scheduled service window.</p>
              )}
              <div className="till-dishes">
                {dishes.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    disabled={item.soldOut || !item.open || !menu?.open || busy}
                    onClick={() => openDish(item)}
                    className="till-dish"
                  >
                    <strong>{item.name}</strong>
                    <span>
                      {item.soldOut
                        ? "Sold out"
                        : !item.open
                          ? "Outside service"
                          : money(item.variants[0]?.priceMinor ?? item.priceMinor, currency)}
                    </span>
                    <Plus size={18} />
                  </button>
                ))}
              </div>
              {dish && (
                <div
                  className="till-inline-config"
                  id="pos-dish-config"
                  ref={inlineConfigRef}
                  tabIndex={-1}
                >
                  <section
                    className="till-inline-config-panel"
                    role="region"
                    aria-labelledby="till-dish-title"
                  >
                    <div className="till-sectionhead">
                      <div>
                        <span className="till-eyebrow">CUSTOMIZE DISH</span>
                        <h2 id="till-dish-title">{dish.name}</h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDish(null);
                          setEditingLineId(null);
                        }}
                        aria-label="Close dish chooser"
                      >
                        <X size={19} />
                      </button>
                    </div>
                    {dish.variants.length > 0 && (
                      <fieldset>
                        <legend>Choose a variant</legend>
                        {dish.variants.map((v) => (
                          <label key={v.id} className="till-option">
                            <input
                              type="radio"
                              name="dish-variant"
                              value={v.id}
                              checked={variant === v.id}
                              disabled={!v.isAvailable}
                              onChange={() => setVariant(v.id)}
                            />
                            {v.name}
                            <span>{money(v.priceMinor, currency)}</span>
                          </label>
                        ))}
                      </fieldset>
                    )}
                    {dish.addOnGroups.map((g) => (
                      <fieldset key={g.id}>
                        <legend>
                          {g.name} · choose {g.min}–{g.max}
                        </legend>
                        {g.options.map((o) => (
                          <label key={o.id} className="till-option">
                            <input
                              type="checkbox"
                              checked={(groups[g.id] ?? []).includes(o.id)}
                              disabled={!o.isAvailable}
                              onChange={() => choose(g.id, o.id, g.max)}
                            />
                            {o.name}
                            <span>+{money(o.priceMinor, currency)}</span>
                          </label>
                        ))}
                      </fieldset>
                    ))}
                    <button type="button" className="till-primary" onClick={addDish}>
                      {editingLineId ? "Save options" : "Add dish"} <Plus size={16} />
                    </button>
                  </section>
                </div>
              )}
              {!dishes.length && (
                <p className="till-empty">No dishes found. Publish a menu or adjust the search.</p>
              )}
              <PosIncomingOrders
                organizationId={organizationId}
                outletId={outletId}
                onUpdated={refresh}
              />
            </section>
            <aside
              id="pos-mobile-ticket"
              className="till-cart"
              aria-label="Staff order cart"
              tabIndex={-1}
              ref={mobileTicketRef}
              onKeyDown={(e) => {
                if (e.key === "Escape") setMobileTicketOpen(false);
              }}
            >
              <div className="till-sectionhead">
                <div>
                  <span className="till-eyebrow">03 / ORDER PAD</span>
                  <h2>Current ticket</h2>
                  <button
                    className="pos-mobile-ticket-close"
                    type="button"
                    onClick={() => setMobileTicketOpen(false)}
                    aria-label="Close ticket"
                  >
                    <X size={19} />
                  </button>
                </div>
                <ShoppingBasket size={22} />
              </div>
              <div className="till-fields">
                <label>
                  Fulfillment
                  <select value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                    {workspace.context.fulfillmentModes.includes("pickup") && (
                      <option value="pickup">Pickup / counter</option>
                    )}
                    {workspace.context.fulfillmentModes.includes("dine_in") && (
                      <option value="dine_in">Dine-in</option>
                    )}
                  </select>
                </label>
                {mode === "dine_in" && (
                  <label>
                    Table / service point
                    <select value={tableId} onChange={(e) => setTableId(e.target.value)}>
                      <option value="">No assigned table</option>
                      {workspace.context.tables.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <PosGuestLookup
                  organizationId={organizationId}
                  outletId={outletId}
                  country={workspace.context.country}
                  phone={customerPhone}
                  onPhoneChange={setCustomerPhone}
                />
              </div>
              {cart.length ? (
                cart.map((entry) => (
                  <div className="till-cartline" key={entry.id}>
                    <div>
                      <strong>{entry.name}</strong>
                      <small>
                        {entry.variantName ?? "Regular"} · {money(entry.unitMinor, currency)} each
                      </small>
                      <button
                        type="button"
                        className="pos-customize-line"
                        onClick={() => customizeCartLine(entry)}
                        aria-label={"Customize " + entry.name}
                      >
                        Edit options
                      </button>
                      {entry.line.note !== undefined ? (
                        <input
                          className="pos-linenote"
                          maxLength={200}
                          value={entry.line.note}
                          autoFocus={entry.line.note === ""}
                          aria-label={"Kitchen note for " + entry.name}
                          placeholder="e.g. less oil, no onion"
                          onChange={(e) => setLineNote(entry.id, e.target.value)}
                          onBlur={(e) => {
                            if (!e.target.value.trim()) setLineNote(entry.id, undefined);
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="pos-customize-line pos-linenote-add"
                          onClick={() => setLineNote(entry.id, "")}
                          aria-label={"Add kitchen note for " + entry.name}
                        >
                          Add dish note
                        </button>
                      )}
                    </div>
                    <div className="till-quantity">
                      <button
                        aria-label={"Reduce " + entry.name}
                        onClick={() => changeQty(entry.id, -1)}
                        type="button"
                      >
                        <Minus size={13} />
                      </button>
                      <span>{entry.line.quantity}</span>
                      <button
                        aria-label={"Increase " + entry.name}
                        onClick={() => changeQty(entry.id, 1)}
                        type="button"
                        disabled={entry.line.quantity >= 99}
                      >
                        <Plus size={13} />
                      </button>
                    </div>
                  </div>
                ))
              ) : (
                <p className="till-empty">Select a dish to start an order.</p>
              )}
              <label className="till-notefield">
                Order note (optional)
                <textarea
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Kitchen instructions or service notes"
                />
              </label>
              <div className="till-total">
                <span>
                  {taxPolicy?.applied && taxPolicy.inclusive
                    ? "Tax-inclusive item subtotal"
                    : "Pre-tax subtotal"}
                </span>
                <strong>{money(subtotal.toString(), currency)}</strong>
              </div>
              {taxQuote && taxPolicy && (
                <div className="till-total" role="status">
                  <span>
                    {taxPolicy.applied
                      ? taxPolicy.label + (taxPolicy.inclusive ? " (included)" : " (added)")
                      : "Merchant tax (not applied)"}
                  </span>
                  <strong>{money(taxQuote.taxMinor, currency)}</strong>
                  <span>Total payable · policy rev {taxPolicy.revision}</span>
                  <strong>{money(taxQuote.totalMinor, currency)}</strong>
                </div>
              )}
              {!taxQuote && (
                <p className="till-disclaimer" role="status">
                  Checking the merchant tax policy…
                </p>
              )}
              {taxQuoteError && (
                <p className="till-disclaimer" role="alert">
                  {taxQuoteError}
                </p>
              )}
              <p className="till-disclaimer">
                Amounts are rechecked against the current published menu and locked tax policy
                before staff payment is recorded. This is a non-fiscal bill, not a tax invoice.
              </p>
              <div className="till-receipt-options" aria-label="Payment and invoice options">
                <label className="till-receipt-option">
                  <span className="till-receipt-option-copy">
                    <Wallet size={17} />
                    <span>
                      <strong>Mark as Paid</strong>
                      <small>Staff-recorded; no payment system required</small>
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={markAsPaid}
                    disabled={busy}
                    onChange={(event) => {
                      setMarkAsPaid(event.target.checked);
                      commandRef.current = null;
                    }}
                  />
                </label>
                {markAsPaid && (
                  <label className="till-receipt-method">
                    Payment method
                    <select
                      value={paymentMethod}
                      disabled={busy}
                      onChange={(event) => {
                        setPaymentMethod(event.target.value as typeof paymentMethod);
                        commandRef.current = null;
                      }}
                    >
                      <option value="cash">Cash</option>
                      <option value="upi_external">UPI (staff recorded)</option>
                      <option value="card_external">Card (staff recorded)</option>
                      <option value="bank_external">Bank transfer (staff recorded)</option>
                      <option value="other">Other (staff recorded)</option>
                    </select>
                  </label>
                )}
                <label className="till-receipt-option">
                  <span className="till-receipt-option-copy">
                    <Printer size={17} />
                    <span>
                      <strong>Print Invoice</strong>
                      <small>
                        Payment: {markAsPaid ? "Complete" : "Pending"} · Provisional bill
                      </small>
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={printInvoice}
                    disabled={busy}
                    onChange={(event) => changePrint(event.target.checked)}
                  />
                </label>
                {printInvoice && (
                  <label className="till-receipt-method">
                    Thermal paper
                    <select
                      value={receiptPaper}
                      disabled={busy}
                      onChange={(event) => changePrint(true, event.target.value as ReceiptPaper)}
                    >
                      <option value="80">80 mm</option>
                      <option value="58">58 mm</option>
                    </select>
                  </label>
                )}
              </div>
              <button
                type="button"
                className={"till-primary till-submit-" + submitFeedback}
                disabled={!canCheckout}
                onClick={() => void submit()}
              >
                {busy
                  ? "Recording…"
                  : submitFeedback === "success"
                    ? "Order Sent!"
                    : submitFeedback === "error"
                      ? "Could not send"
                      : "Place Order & Send"}{" "}
                <ArrowRight size={17} />
              </button>
              <button
                type="button"
                className="till-clear"
                disabled={busy || !cart.length || !!uncertainSale}
                onClick={() => {
                  setCart([]);
                  commandRef.current = null;
                }}
              >
                Clear cart
              </button>
            </aside>
          </div>
        )}
        {workspace.context.enabled && (
          <PosOrderRegister
            organizationId={organizationId}
            outletId={outletId}
            onRepeat={repeatOrder}
            refreshVersion={workspace.kpis.totalOrders}
          />
        )}
      </div>
    </main>
  );
}
