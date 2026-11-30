package com.bababuilds.menuminute;

import android.app.Activity;
import com.android.billingclient.api.*;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.List;
import java.util.function.BiConsumer;

/** Only obtains Play tokens. The existing server remains the entitlement authority. */
final class NativeBilling implements PurchasesUpdatedListener {
    private final Activity activity;
    private final BillingClient client;
    private BiConsumer<Object,String> pending;
    private String pendingSku;
    private String pendingAccount;
    private String pendingAttempt;
    private boolean sheetLaunched;
    private boolean closed, connecting;
    private final java.util.ArrayList<Runnable> readyQueue = new java.util.ArrayList<>();
    private final java.util.ArrayList<BiConsumer<Object,String>> failureQueue = new java.util.ArrayList<>();

    NativeBilling(Activity activity) {
        this.activity = activity;
        client = BillingClient.newBuilder(activity)
            .setListener(this)
            .enableAutoServiceReconnection()
            .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
            .build();
    }
    private static boolean valid(String sku) {
        return "menuminute_ordering".equals(sku) || "menuminute_kitchen_pro".equals(sku);
    }
    private void ready(Runnable work, BiConsumer<Object,String> done) {
        if (closed) { done.accept(null,"Billing unavailable"); return; }
        if (client.isReady()) { work.run(); return; }
        if (readyQueue.size() >= 8) { done.accept(null,"Billing busy"); return; }
        readyQueue.add(work);
        failureQueue.add(done);
        if (connecting) return;
        connecting = true;
        client.startConnection(new BillingClientStateListener() {
            @Override public void onBillingSetupFinished(BillingResult result) {
                activity.runOnUiThread(() -> {
                    connecting = false;
                    java.util.ArrayList<Runnable> works = new java.util.ArrayList<>(readyQueue);
                    java.util.ArrayList<BiConsumer<Object,String>> failures = new java.util.ArrayList<>(failureQueue);
                    readyQueue.clear(); failureQueue.clear();
                    if (!closed && result.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                        for (Runnable queued : works) queued.run();
                    } else {
                        for (BiConsumer<Object,String> failure : failures) failure.accept(null,"Google Play Billing unavailable");
                    }
                });
            }
            @Override public void onBillingServiceDisconnected() { }
        });
    }
    void purchase(String sku, String basePlanId, String accountId, String attemptId, BiConsumer<Object,String> done) {
        if (!valid(sku) || !"monthly".equals(basePlanId) || !accountId.matches("[a-f0-9]{64}") || !attemptId.matches("[a-f0-9-]{36}") || pending != null) { done.accept(null,"Purchase unavailable"); return; }
        pending = done;
        pendingSku = sku;
        pendingAccount = accountId;
        pendingAttempt = attemptId;
        sheetLaunched = false;
        ready(() -> client.queryPurchasesAsync(QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.SUBS).build(), (status, existing) -> activity.runOnUiThread(() -> {
            if (closed || pending == null) return;
            if (status.getResponseCode() != BillingClient.BillingResponseCode.OK) { finish(null,"not-launched: Could not check existing purchases. Restore before paying."); return; }
            for (Purchase purchase : existing) {
                if (purchase.getProducts().contains(sku)
                    && (purchase.getPurchaseState() == Purchase.PurchaseState.PURCHASED
                        || purchase.getPurchaseState() == Purchase.PurchaseState.PENDING)) {
                    finish(null,"not-launched: Google Play already has this product. Restore purchases before paying again.");
                    return;
                }
            }
            QueryProductDetailsParams params = QueryProductDetailsParams.newBuilder().setProductList(java.util.Collections.singletonList(
                QueryProductDetailsParams.Product.newBuilder().setProductId(sku)
                    .setProductType(BillingClient.ProductType.SUBS).build())).build();
            client.queryProductDetailsAsync(params, (result, details) -> activity.runOnUiThread(() -> {
                if (closed || pending == null) return;
                if (result.getResponseCode() != BillingClient.BillingResponseCode.OK
                    || details.getProductDetailsList().size() != 1) { finish(null,"not-launched: Subscription unavailable"); return; }
                ProductDetails product = details.getProductDetailsList().get(0);
                List<ProductDetails.SubscriptionOfferDetails> offers = product.getSubscriptionOfferDetails();
                if (offers == null) { finish(null,"not-launched: Subscription unavailable"); return; }
                ProductDetails.SubscriptionOfferDetails selected = null;
                for (ProductDetails.SubscriptionOfferDetails offer : offers) {
                    if (basePlanId.equals(offer.getBasePlanId()) && offer.getOfferId() == null) {
                        if (selected != null) { finish(null,"not-launched: Ambiguous subscription"); return; }
                        selected = offer;
                    }
                }
                if (selected == null) { finish(null,"not-launched: Monthly subscription unavailable"); return; }
                BillingFlowParams flow = BillingFlowParams.newBuilder().setObfuscatedAccountId(accountId).setObfuscatedProfileId(attemptId).setProductDetailsParamsList(java.util.Collections.singletonList(
                    BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(product)
                        .setOfferToken(selected.getOfferToken()).build())).build();
                BillingResult launched = client.launchBillingFlow(activity, flow);
                if (launched.getResponseCode() != BillingClient.BillingResponseCode.OK) finish(null,"not-launched: Unable to open Google Play");
                else sheetLaunched = true;
            }));
        })), (value,error) -> finish(value,"not-launched: " + error));
    }
    @Override public void onPurchasesUpdated(BillingResult result, List<Purchase> purchases) {
        activity.runOnUiThread(() -> {
            if (pending == null || !sheetLaunched) return;
            if (result.getResponseCode() == BillingClient.BillingResponseCode.USER_CANCELED) { finish(null,"cancelled"); return; }
            if (result.getResponseCode() == BillingClient.BillingResponseCode.OK && purchases != null) {
                for (Purchase p : purchases) {
                    AccountIdentifiers ids = p.getAccountIdentifiers();
                    if (p.getProducts().contains(pendingSku) && ids != null
                        && pendingAccount.equals(ids.getObfuscatedAccountId())
                        && pendingAttempt.equals(ids.getObfuscatedProfileId())
                        && (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED
                            || p.getPurchaseState() == Purchase.PurchaseState.PENDING)) {
                        // Pending tokens are durable lookup keys too. Only the server decides access.
                        finish(p.getPurchaseToken(),null); return;
                    }
                }
            }
            finish(null,"Purchase not completed. Pending purchases can be restored later.");
        });
    }
    void restore(String sku, BiConsumer<Object,String> done) {
        if (!valid(sku)) { done.accept(null,"Invalid subscription"); return; }
        ready(() -> client.queryPurchasesAsync(QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.SUBS).build(), (result,purchases) -> activity.runOnUiThread(() -> {
                if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) { done.accept(null,"Restore unavailable"); return; }
                JSONArray tokens = new JSONArray();
                for (Purchase p : purchases) if (p.getProducts().contains(sku)
                    && (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED
                        || p.getPurchaseState() == Purchase.PurchaseState.PENDING)) tokens.put(p.getPurchaseToken());
                done.accept(tokens,null);
            })), done);
    }
    void price(String sku, String basePlanId, BiConsumer<Object,String> done) {
        if (!valid(sku) || !"monthly".equals(basePlanId)) { done.accept(null,"Invalid subscription"); return; }
        ready(() -> client.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(
            java.util.Collections.singletonList(QueryProductDetailsParams.Product.newBuilder()
                .setProductId(sku).setProductType(BillingClient.ProductType.SUBS).build())).build(),
            (result, details) -> activity.runOnUiThread(() -> {
                if (closed || result.getResponseCode() != BillingClient.BillingResponseCode.OK
                    || details.getProductDetailsList().size() != 1) { done.accept(null,"Play price unavailable"); return; }
                ProductDetails product = details.getProductDetailsList().get(0);
                if (!sku.equals(product.getProductId()) || product.getSubscriptionOfferDetails() == null) {
                    done.accept(null,"Play price unavailable"); return;
                }
                ProductDetails.PricingPhase phase = null;
                for (ProductDetails.SubscriptionOfferDetails offer : product.getSubscriptionOfferDetails()) {
                    if (!basePlanId.equals(offer.getBasePlanId()) || offer.getOfferId() != null) continue;
                    List<ProductDetails.PricingPhase> phases = offer.getPricingPhases().getPricingPhaseList();
                    if (phase != null || phases.size() != 1) { done.accept(null,"Ambiguous Play price"); return; }
                    phase = phases.get(0);
                }
                if (phase == null || !"P1M".equals(phase.getBillingPeriod())
                    || phase.getRecurrenceMode() != ProductDetails.RecurrenceMode.INFINITE_RECURRING) {
                    done.accept(null,"Monthly Play price unavailable"); return;
                }
                try {
                    done.accept(new JSONObject().put("sku",sku).put("basePlanId",basePlanId)
                        .put("formattedPrice",phase.getFormattedPrice()).put("currency",phase.getPriceCurrencyCode())
                        .put("period",phase.getBillingPeriod()),null);
                } catch (Exception ignored) { done.accept(null,"Play price unavailable"); }
            })), done);
    }
    private void finish(Object value, String error) {
        BiConsumer<Object,String> callback = pending;
        pending = null; pendingSku = null; pendingAccount = null; pendingAttempt = null; sheetLaunched = false;
        if (callback != null) callback.accept(value,error);
    }
    void close() { closed = true; finish(null,"Billing closed"); readyQueue.clear(); failureQueue.clear(); client.endConnection(); }
}
