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
    private boolean closed, connecting, purchaseUncertain;
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable connectTimeout, purchaseTimeout;
    private final java.util.Set<ReadOperation> reads = new java.util.HashSet<>();
    private static final long CONNECT_TIMEOUT_MS = 10_000, READ_TIMEOUT_MS = 12_000;
    private static final long PURCHASE_PREPARE_MS = 25_000, PURCHASE_SHEET_MS = 600_000;

    private final class ReadOperation implements BiConsumer<Object,String> {
        private final BiConsumer<Object,String> callback;
        private final Runnable timeout;
        private boolean finished;
        ReadOperation(BiConsumer<Object,String> callback) {
            this.callback = callback;
            timeout = () -> accept(null,"Google Play query timed out. Try again.");
            reads.add(this);
            handler.postDelayed(timeout, READ_TIMEOUT_MS);
        }
        boolean active() { return !closed && !finished; }
        @Override public void accept(Object value, String error) {
            if (finished) return;
            finished = true;
            handler.removeCallbacks(timeout);
            reads.remove(this);
            callback.accept(value,error);
        }
    }

    private ReadOperation beginRead(BiConsumer<Object,String> callback) {
        if (closed || reads.size() >= 4) { callback.accept(null,"Google Play query unavailable or busy"); return null; }
        return new ReadOperation(callback);
    }

    private void failConnection(String error) {
        if (connectTimeout != null) handler.removeCallbacks(connectTimeout);
        connectTimeout = null;
        connecting = false;
        java.util.ArrayList<BiConsumer<Object,String>> failures = new java.util.ArrayList<>(failureQueue);
        readyQueue.clear(); failureQueue.clear();
        for (BiConsumer<Object,String> failure : failures) failure.accept(null,error);
    }

    private boolean currentAttempt(String attemptId) {
        return !closed && pending != null && attemptId.equals(pendingAttempt);
    }

    private void armPurchaseTimeout(String attemptId, long delay) {
        if (purchaseTimeout != null) handler.removeCallbacks(purchaseTimeout);
        purchaseTimeout = () -> {
            if (!currentAttempt(attemptId)) return;
            if (sheetLaunched) {
                purchaseUncertain = true;
                finish(null,"Purchase outcome unknown. Restore purchases before paying again.");
            } else finish(null,"not-launched: Google Play preparation timed out");
        };
        handler.postDelayed(purchaseTimeout, delay);
    }

    void cancelBeforeLaunch() {
        if (pending != null && !sheetLaunched) finish(null,"not-launched: Purchase interrupted by navigation");
    }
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
        if (client.isReady()) {
            try { work.run(); }
            catch (RuntimeException unavailable) { done.accept(null,"Google Play query unavailable"); }
            return;
        }
        if (readyQueue.size() >= 8) { done.accept(null,"Billing busy"); return; }
        readyQueue.add(work);
        failureQueue.add(done);
        if (connecting) return;
        connecting = true;
        // Close a timed-out connection rather than create overlapping BillingClient setup attempts.
        connectTimeout = () -> {
            if (!connecting || closed) return;
            failConnection("Google Play connection timed out. Reopen the app to retry.");
            close();
        };
        handler.postDelayed(connectTimeout, CONNECT_TIMEOUT_MS);
        try { client.startConnection(new BillingClientStateListener() {
            @Override public void onBillingSetupFinished(BillingResult result) {
                activity.runOnUiThread(() -> {
                    if (closed || !connecting) return;
                    if (connectTimeout != null) handler.removeCallbacks(connectTimeout);
                    connectTimeout = null;
                    connecting = false;
                    java.util.ArrayList<Runnable> works = new java.util.ArrayList<>(readyQueue);
                    java.util.ArrayList<BiConsumer<Object,String>> failures = new java.util.ArrayList<>(failureQueue);
                    readyQueue.clear(); failureQueue.clear();
                    if (!closed && result.getResponseCode() == BillingClient.BillingResponseCode.OK) {
                        for (int i = 0; i < works.size(); i++) {
                            try { works.get(i).run(); }
                            catch (RuntimeException unavailable) { failures.get(i).accept(null,"Google Play query unavailable"); }
                        }
                    } else {
                        for (BiConsumer<Object,String> failure : failures) failure.accept(null,"Google Play Billing unavailable");
                    }
                });
            }
            @Override public void onBillingServiceDisconnected() { }
        }); } catch (RuntimeException unavailable) {
            failConnection("Google Play Billing unavailable");
            close();
        }
    }
    void purchase(String sku, String basePlanId, String accountId, String attemptId, BiConsumer<Object,String> done) {
        if (!valid(sku) || !"monthly".equals(basePlanId) || !accountId.matches("[a-f0-9]{64}") || !attemptId.matches("[a-f0-9-]{36}") || pending != null || closed || purchaseUncertain) { done.accept(null,"not-launched: Purchase unavailable. Restore purchases or reopen the app."); return; }
        pending = done;
        pendingSku = sku;
        pendingAccount = accountId;
        pendingAttempt = attemptId;
        sheetLaunched = false;
        armPurchaseTimeout(attemptId, PURCHASE_PREPARE_MS);
        ready(() -> {
            if (!currentAttempt(attemptId)) return;
            client.queryPurchasesAsync(QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.SUBS).build(), (status, existing) -> activity.runOnUiThread(() -> {
            if (!currentAttempt(attemptId)) return;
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
                if (!currentAttempt(attemptId)) return;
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
                if (activity.isFinishing() || activity.isDestroyed() || !activity.hasWindowFocus()) {
                    finish(null,"not-launched: Return to MenuMinute before purchasing"); return;
                }
                // Set before invoking Play: an exception may occur after the sheet was requested.
                sheetLaunched = true;
                try {
                    BillingResult launched = client.launchBillingFlow(activity, flow);
                    if (launched.getResponseCode() != BillingClient.BillingResponseCode.OK) {
                        sheetLaunched = false;
                        finish(null,"not-launched: Unable to open Google Play");
                    } else armPurchaseTimeout(attemptId, PURCHASE_SHEET_MS);
                } catch (RuntimeException uncertain) {
                    purchaseUncertain = true;
                    finish(null,"Purchase outcome unknown. Restore purchases before paying again.");
                }
            }));
        })); }, (value,error) -> {
            if (currentAttempt(attemptId)) finish(value,"not-launched: " + error);
        });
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
            purchaseUncertain = true;
            finish(null,"Purchase outcome unknown. Restore purchases before paying again.");
        });
    }
    void restore(String sku, BiConsumer<Object,String> done) {
        if (!valid(sku)) { done.accept(null,"Invalid subscription"); return; }
        final ReadOperation op = beginRead(done);
        if (op == null) return;
        ready(() -> {
            if (!op.active()) return;
            client.queryPurchasesAsync(QueryPurchasesParams.newBuilder()
            .setProductType(BillingClient.ProductType.SUBS).build(), (result,purchases) -> activity.runOnUiThread(() -> {
                if (!op.active()) return;
                if (result.getResponseCode() != BillingClient.BillingResponseCode.OK) { op.accept(null,"Restore unavailable"); return; }
                JSONArray tokens = new JSONArray();
                for (Purchase p : purchases) if (p.getProducts().contains(sku)
                    && (p.getPurchaseState() == Purchase.PurchaseState.PURCHASED
                        || p.getPurchaseState() == Purchase.PurchaseState.PENDING)) tokens.put(p.getPurchaseToken());
                // A completed restore query proves no purchase sheet is running; allow a fresh attempt.
                if (pending == null) purchaseUncertain = false;
                op.accept(tokens,null);
            })); }, op);
    }
    void price(String sku, String basePlanId, BiConsumer<Object,String> done) {
        if (!valid(sku) || !"monthly".equals(basePlanId)) { done.accept(null,"Invalid subscription"); return; }
        final ReadOperation op = beginRead(done);
        if (op == null) return;
        ready(() -> {
            if (!op.active()) return;
            client.queryProductDetailsAsync(QueryProductDetailsParams.newBuilder().setProductList(
            java.util.Collections.singletonList(QueryProductDetailsParams.Product.newBuilder()
                .setProductId(sku).setProductType(BillingClient.ProductType.SUBS).build())).build(),
            (result, details) -> activity.runOnUiThread(() -> {
                if (!op.active()) return;
                if (result.getResponseCode() != BillingClient.BillingResponseCode.OK
                    || details.getProductDetailsList().size() != 1) { op.accept(null,"Play price unavailable"); return; }
                ProductDetails product = details.getProductDetailsList().get(0);
                if (!sku.equals(product.getProductId()) || product.getSubscriptionOfferDetails() == null) {
                    op.accept(null,"Play price unavailable"); return;
                }
                ProductDetails.PricingPhase phase = null;
                for (ProductDetails.SubscriptionOfferDetails offer : product.getSubscriptionOfferDetails()) {
                    if (!basePlanId.equals(offer.getBasePlanId()) || offer.getOfferId() != null) continue;
                    List<ProductDetails.PricingPhase> phases = offer.getPricingPhases().getPricingPhaseList();
                    if (phase != null || phases.size() != 1) { op.accept(null,"Ambiguous Play price"); return; }
                    phase = phases.get(0);
                }
                if (phase == null || !"P1M".equals(phase.getBillingPeriod())
                    || phase.getRecurrenceMode() != ProductDetails.RecurrenceMode.INFINITE_RECURRING) {
                    op.accept(null,"Monthly Play price unavailable"); return;
                }
                try {
                    op.accept(new JSONObject().put("sku",sku).put("basePlanId",basePlanId)
                        .put("formattedPrice",phase.getFormattedPrice()).put("currency",phase.getPriceCurrencyCode())
                        .put("period",phase.getBillingPeriod()),null);
                } catch (Exception ignored) { op.accept(null,"Play price unavailable"); }
            })); }, op);
    }
    private void finish(Object value, String error) {
        if (purchaseTimeout != null) handler.removeCallbacks(purchaseTimeout);
        purchaseTimeout = null;
        BiConsumer<Object,String> callback = pending;
        pending = null; pendingSku = null; pendingAccount = null; pendingAttempt = null; sheetLaunched = false;
        if (callback != null) callback.accept(value,error);
    }
    void close() {
        if (closed) return;
        closed = true;
        failConnection("Billing closed");
        finish(null,"Billing closed. Restore any pending purchase.");
        for (ReadOperation op : new java.util.ArrayList<>(reads)) op.accept(null,"Billing closed");
        client.endConnection();
    }
}
