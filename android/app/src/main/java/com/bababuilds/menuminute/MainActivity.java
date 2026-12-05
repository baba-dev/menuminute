package com.bababuilds.menuminute;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.MediaStore;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowManager;
import android.webkit.*;
import android.widget.*;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.content.FileProvider;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONObject;
import java.io.File;
import java.util.Collections;

public final class MainActivity extends Activity {
    private static final String ORIGIN = "https://food.bababuilds.com";
    private static final int PICK_FILE = 101, CAMERA_PERMISSION = 102, FILE_CAMERA_PERMISSION = 103;
    private WebView web;
    private FrameLayout root, overlay;
    private ValueCallback<Uri[]> chooser;
    private Uri cameraUri;
    private PermissionRequest cameraRequest;
    private WebChromeClient.FileChooserParams pendingChooser;
    private long lastPrintAt;
    private android.window.OnBackInvokedCallback backCallback;
    private boolean backRegistered, backPending;
    private long backSequence;
    private boolean darkTheme;
    private String appearanceMode = "system";
    private String errorMessage = "MenuMinute couldn't connect.\nCheck your connection and try again.";
    private long lastAuthAt;
    private NativeBilling billing;
    private NativePush push;
    private NativeDownloads downloads;
    private String pendingLink;
    private String authChallenge;
    private String authDocumentUrl;
    private long authDeadline;
    private boolean browserOpened, browserPaused, resetting;
    private long documentGeneration;
    private AlertDialog authDialog;
    private Runnable authExpiry;
    private boolean localLoginCleared;
    private java.util.function.BiConsumer<Object,String> authReply;
    private boolean failed, firstPage = true;
    private final ErrorDiagnostics diagnostics = new ErrorDiagnostics();
    private boolean detailsVisible;
    private static final String WEBVIEW_LOG = "MenuMinuteWebView";
    private final android.os.Handler startupHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable startupRetry;
    private int startupRetries;
    private Runnable startupDeadline;
    private long startupStartedAt;
    private long activityCreatedAt;
    private boolean reactRootReported;
    private boolean startupAbandoned;
    private boolean debugProbeStarted;
    private int debugPings;
    private long debugProbeGeneration = -1;
    private static final long STARTUP_TIMEOUT_MS = 40_000;

    static boolean trusted(Uri uri) {
        if (uri == null) return false;
        try {
            java.net.URI parsed = new java.net.URI(uri.toString());
            return "https".equals(parsed.getScheme())
                && "food.bababuilds.com".equals(parsed.getHost())
                && (parsed.getPort() == -1 || parsed.getPort() == 443)
                && parsed.getRawUserInfo() == null;
        } catch (java.net.URISyntaxException invalid) { return false; }
    }

    private static boolean merchantLink(Uri uri) {
        if (!trusted(uri)) return false;
        String p = uri.getPath();
        if (p == null) return false;
        for (String prefix : new String[]{"/app", "/login", "/dashboard", "/kitchen",
                "/invite", "/verify-email", "/reset-password", "/api/app/launch", "/android/notification"}) {
            if (p.equals(prefix) || p.startsWith(prefix + "/")) return true;
        }
        return false;
    }

    @Override public void onCreate(Bundle state) {
        activityCreatedAt = android.os.SystemClock.elapsedRealtime();
        super.onCreate(state);
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false);
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        root = new FrameLayout(this);
        web = new WebView(this);
        overlay = new FrameLayout(this);
        // Block interaction with the protected WebView until the splash/error overlay is dismissed.
        overlay.setClickable(true);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        root.addView(overlay, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);
        // First frame eligibility (pre-draw), distinct from actual pixels on screen.
        // Only anonymous monotonic timing: no routes, tokens or restaurant data.
        root.getViewTreeObserver().addOnPreDrawListener(new android.view.ViewTreeObserver.OnPreDrawListener() {
            private boolean reported;
            @Override public boolean onPreDraw() {
                if (!reported) {
                    reported = true;
                    root.getViewTreeObserver().removeOnPreDrawListener(this);
                    android.util.Log.i(WEBVIEW_LOG, "Native first pre-draw elapsedMs="
                        + (android.os.SystemClock.elapsedRealtime() - activityCreatedAt));
                }
                return true;
            }
        });
        configureInsets();
        splash();
        billing = new NativeBilling(this);
        push = new NativePush(this);
        downloads = new NativeDownloads(this);
        configureWeb();
        if (Build.VERSION.SDK_INT >= 33) backCallback = this::handleBack;
        Uri data = getIntent().getData();
        setIntent(new Intent(this, MainActivity.class)); // never retain external bearer return data
        if (merchantLink(data) && !"/api/app/launch".equals(data.getPath())) pendingLink = data.toString();
        // Start through the server's Play cookie boundary on every new Activity.
        // Never restore a stale page that might expose web-only checkout.
        launchInitialPage();
    }

    private void cancelStartupDeadline() {
        if (startupDeadline != null) startupHandler.removeCallbacks(startupDeadline);
        startupDeadline = null;
    }

    private void launchInitialPage() {
        if (web == null || resetting || isFinishing() || isDestroyed()) return;
        cancelStartupRetry();
        cancelStartupDeadline();
        startupAbandoned = false;
        firstPage = true;
        failed = false;
        errorMessage = "MenuMinute couldn't connect.\nCheck your connection and try again.";
        diagnostics.clear();
        final WebView launching = web;
        startupStartedAt = android.os.SystemClock.elapsedRealtime();
        startupDeadline = () -> {
            startupDeadline = null;
            if (web != launching || resetting || !firstPage || isFinishing() || isDestroyed()) return;
            startupAbandoned = true;
            launching.stopLoading();
            android.util.Log.w(WEBVIEW_LOG, "Initial launch deadline exceeded");
            diagnostics.recordOther("Launch timed out after " + (STARTUP_TIMEOUT_MS / 1000) + "s with no finished page", "startup");
            showError();
        };
        startupHandler.postDelayed(startupDeadline, STARTUP_TIMEOUT_MS);
        splash();
        launching.loadUrl(getString(R.string.launch_url));
    }

    private void configureInsets() {
        applyTheme((getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
                v.setPadding(bars.left, bars.top, bars.right, Math.max(bars.bottom, ime.bottom));
                v.invalidate();
                return new WindowInsets.Builder(insets)
                    .setInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime(), android.graphics.Insets.NONE)
                    .build();
            });
            root.requestApplyInsets();
        }
    }

    private void applyTheme(boolean dark) {
        darkTheme = dark;
        int status = getColor(dark ? R.color.mm_status_bar_dark : R.color.mm_status_bar);
        int nav = getColor(dark ? R.color.mm_navigation_bar_dark : R.color.mm_navigation_bar);
        root.setBackground(new android.graphics.drawable.Drawable() {
            private final android.graphics.Paint paint = new android.graphics.Paint();
            @Override public void draw(android.graphics.Canvas canvas) {
                canvas.drawColor(nav);
                paint.setColor(status);
                canvas.drawRect(0, 0, getBounds().width(), root.getPaddingTop(), paint);
            }
            @Override public void setAlpha(int value) {}
            @Override public void setColorFilter(android.graphics.ColorFilter filter) {}
            @Override public int getOpacity() { return android.graphics.PixelFormat.OPAQUE; }
        });
        getWindow().setStatusBarColor(status);
        getWindow().setNavigationBarColor(nav);
        if (Build.VERSION.SDK_INT >= 30) {
            if (getWindow().getInsetsController() != null) {
                int light = android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                    | android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
                getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : light, light);
            }
        } else {
            int light = View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            getWindow().getDecorView().setSystemUiVisibility(dark ? 0 : light);
        }
    }

    private void splash() {
        overlay.removeAllViews();
        overlay.setBackgroundColor(getColor(darkTheme ? R.color.mm_navigation_bar_dark : R.color.mm_splash_background));
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.drawable.splash);
        logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
        int size = (int)(144 * getResources().getDisplayMetrics().density);
        FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(size, size, Gravity.CENTER);
        overlay.addView(logo, lp);
        overlay.setVisibility(View.VISIBLE);
    }

    private void cancelStartupRetry() {
        if (startupRetry != null) startupHandler.removeCallbacks(startupRetry);
        startupRetry = null;
    }

    private boolean retryStartup(WebResourceRequest request, int code) {
        if (code != WebViewClient.ERROR_HOST_LOOKUP && code != WebViewClient.ERROR_CONNECT
            && code != WebViewClient.ERROR_TIMEOUT && code != WebViewClient.ERROR_IO) return false;
        return scheduleStartupRetry(request);
    }

    private boolean retryStartupHttp(WebResourceRequest request, int status) {
        // Temporary application/gateway failures, including Cloudflare origin errors.
        if (status != 500 && status != 502 && status != 503 && status != 504
            && (status < 520 || status > 524)) return false;
        return scheduleStartupRetry(request);
    }

    private boolean scheduleStartupRetry(WebResourceRequest request) {
        // Only replay the safe initial launch GET, never a merchant form or an SSL failure.
        if (startupAbandoned || !firstPage || !request.isForMainFrame()
            || !"GET".equals(request.getMethod()) || !trusted(request.getUrl())) return false;
        if (startupRetry != null) return true;
        if (startupRetries >= 2) return false;
        failed = true;
        updateBackCallback();
        long delay = 3000L * ++startupRetries;
        android.util.Log.w(WEBVIEW_LOG, "Retrying initial launch; attempt=" + startupRetries + " delayMs=" + delay);
        diagnostics.recordEvent("Launch retry " + startupRetries + " scheduled in " + delay + "ms");
        startupRetry = () -> {
            startupRetry = null;
            if (web == null || !firstPage || isFinishing() || isDestroyed()) return;
            launchInitialPage();
        };
        startupHandler.postDelayed(startupRetry, delay);
        return true;
    }

    private void showError() {
        cancelStartupRetry();
        cancelStartupDeadline();
        failed = true;
        updateBackCallback();
        overlay.removeAllViews();
        overlay.setBackgroundColor(getColor(darkTheme ? R.color.mm_navigation_bar_dark : R.color.mm_navigation_bar));
        LinearLayout content = new LinearLayout(this);
        content.setGravity(Gravity.CENTER);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(32, 32, 32, 32);
        TextView message = new TextView(this);
        message.setText(errorMessage);
        message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE);
        message.setTextColor(darkTheme ? Color.WHITE : Color.BLACK);
        message.setGravity(Gravity.CENTER);
        message.setTextSize(18);
        Button retry = new Button(this);
        retry.setText("Try again");
        retry.setMinHeight((int) (48 * getResources().getDisplayMetrics().density));
        retry.setOnClickListener(v -> { startupRetries = 0; launchInitialPage(); });
        content.addView(message);
        content.addView(retry);
        addErrorDetails(content);
        overlay.addView(content, new FrameLayout.LayoutParams(-1, -1));
        overlay.setVisibility(View.VISIBLE);
    }

    // User-initiated technical details. Nothing is uploaded: the text leaves the device only through
    // Copy or Share, and ErrorDiagnostics already strips queries, long identifiers and cookies.
    private void addErrorDetails(LinearLayout content) {
        final int minHeight = (int) (48 * getResources().getDisplayMetrics().density);
        final int textColor = darkTheme ? Color.WHITE : Color.BLACK;
        final String report = buildErrorReport();
        TextView details = new TextView(this);
        details.setText(report);
        details.setTextIsSelectable(true);
        details.setTypeface(android.graphics.Typeface.MONOSPACE);
        details.setTextSize(11);
        details.setTextColor(textColor);
        details.setPadding(16, 16, 16, 16);
        ScrollView scroll = new ScrollView(this);
        scroll.addView(details);
        scroll.setVisibility(detailsVisible ? View.VISIBLE : View.GONE);
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setGravity(Gravity.CENTER);
        actions.setVisibility(detailsVisible ? View.VISIBLE : View.GONE);
        Button copy = new Button(this);
        copy.setText("Copy details");
        copy.setMinHeight(minHeight);
        copy.setOnClickListener(v -> {
            android.content.ClipboardManager clipboard = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (clipboard == null) { Toast.makeText(this, "Clipboard unavailable", Toast.LENGTH_SHORT).show(); return; }
            clipboard.setPrimaryClip(ClipData.newPlainText("MenuMinute connection report", buildErrorReport()));
            Toast.makeText(this, "Details copied", Toast.LENGTH_SHORT).show();
        });
        Button share = new Button(this);
        share.setText("Share details");
        share.setMinHeight(minHeight);
        share.setOnClickListener(v -> {
            try {
                Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain")
                    .putExtra(Intent.EXTRA_SUBJECT, "MenuMinute connection report")
                    .putExtra(Intent.EXTRA_TEXT, buildErrorReport());
                startActivity(Intent.createChooser(send, "Share details"));
            } catch (Exception ignored) { Toast.makeText(this, "No app available", Toast.LENGTH_SHORT).show(); }
        });
        actions.addView(copy);
        actions.addView(share);
        Button toggle = new Button(this);
        toggle.setText(detailsVisible ? "Hide technical details" : "Show technical details");
        toggle.setMinHeight(minHeight);
        toggle.setOnClickListener(v -> {
            detailsVisible = !detailsVisible;
            scroll.setVisibility(detailsVisible ? View.VISIBLE : View.GONE);
            actions.setVisibility(detailsVisible ? View.VISIBLE : View.GONE);
            toggle.setText(detailsVisible ? "Hide technical details" : "Show technical details");
            if (detailsVisible) details.setText(buildErrorReport());
        });
        content.addView(toggle);
        content.addView(scroll, new LinearLayout.LayoutParams(-1,
            (int) (getResources().getDisplayMetrics().heightPixels * 0.35f)));
        content.addView(actions);
    }

    private String buildErrorReport() {
        StringBuilder env = new StringBuilder();
        try {
            android.content.pm.PackageInfo info = getPackageManager().getPackageInfo(getPackageName(), 0);
            env.append("App: ").append(info.versionName).append(" (")
                .append(androidx.core.content.pm.PackageInfoCompat.getLongVersionCode(info)).append(")\n");
        } catch (Exception ignored) { env.append("App: unknown\n"); }
        env.append("Android: ").append(Build.VERSION.RELEASE).append(" (API ").append(Build.VERSION.SDK_INT)
            .append("); device: ").append(Build.MANUFACTURER).append(' ').append(Build.MODEL).append('\n');
        PackageInfoHolder.append(env, this);
        env.append("Since launch: ").append(startupStartedAt == 0 ? "n/a"
            : (android.os.SystemClock.elapsedRealtime() - startupStartedAt) + "ms").append("; launch retries: ").append(startupRetries);
        return diagnostics.report(env.toString());
    }

    private static final class PackageInfoHolder {
        static void append(StringBuilder env, Activity activity) {
            try {
                android.content.pm.PackageInfo wv = WebViewCompat.getCurrentWebViewPackage(activity);
                if (wv != null) env.append("WebView: ").append(wv.packageName).append(' ').append(wv.versionName).append('\n');
            } catch (Exception ignored) { }
        }
    }

    private boolean debugBuild() {
        return (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    // Separate synthetic echo channel: never override the app bridge's response listener.
    // Disabled in production builds and limited to the trusted current main document.
    private void installDebugProbe() {
        if (!debugBuild() || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.addWebMessageListener(web, "MenuMinuteDiagnostics", Collections.singleton(ORIGIN),
            (view, message, origin, mainFrame, reply) -> {
                if (view != web || resetting || !mainFrame || !trusted(origin)
                    || documentGeneration != debugProbeGeneration
                    || !trusted(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) return;
                String data = message.getData();
                if (data == null || data.length() > 80) return;
                if ("ping".equals(data) && debugPings < 30) {
                    debugPings++;
                    reply.postMessage("pong");
                } else if (debugPings == 30 && data.matches("report:[0-9]{1,5}:[0-9]{1,5}")) {
                    String[] fields = data.split(":");
                    debugProbeGeneration = -1;
                    android.util.Log.i(WEBVIEW_LOG, "Synthetic bridge samples=30 p50Ms=" + fields[1] + " p95Ms=" + fields[2]);
                }
            });
    }

    private void runDebugProbe() {
        if (!debugBuild() || debugProbeStarted || web == null
            || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        debugProbeStarted = true;
        debugProbeGeneration = documentGeneration;
        debugPings = 0;
        web.evaluateJavascript("(()=>{const p=window.MenuMinuteDiagnostics;if(!p)return;"
            + "const samples=[];let start=0;let stopped=false;"
            + "const timer=setTimeout(()=>{stopped=true;p.onmessage=null},3000);"
            + "function ping(){start=performance.now();p.postMessage('ping')}"
            + "p.onmessage=e=>{if(stopped||e.data!=='pong')return;samples.push(performance.now()-start);"
            + "if(samples.length<30){ping();return}clearTimeout(timer);p.onmessage=null;"
            + "samples.sort((a,b)=>a-b);p.postMessage('report:'+Math.ceil(samples[14])+':'+Math.ceil(samples[28]))};ping()})()", null);
    }

    private void configureWeb() {
        WebView.setWebContentsDebuggingEnabled(false);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setAllowFileAccessFromFileURLs(false);
        s.setAllowUniversalAccessFromFileURLs(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setSupportMultipleWindows(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setSafeBrowsingEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " MenuMinuteAndroidWebView/1");
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, false);
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "MenuMinuteNative", Collections.singleton(ORIGIN),
                (view, message, origin, mainFrame, reply) -> {
                    if (resetting || view != web || !mainFrame || !trusted(origin) || !trusted(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) return;
                    String raw = message.getData();
                    if (raw == null || raw.length() > 20_000_000) return;
                    try {
                        JSONObject req = new JSONObject(raw);
                        String id = req.optString("id");
                        if (!id.matches("[A-Za-z0-9_-]{1,80}")) return;
                        String action = req.optString("action");
                        final long generation = documentGeneration;
                        java.util.function.BiConsumer<Object,String> respond = (value,error) -> {
                            if (view != web || resetting || generation != documentGeneration) return;
                            try {
                                JSONObject result = new JSONObject().put("id", id);
                                if (error != null) result.put("error", error);
                                else result.put("value", value == null ? JSONObject.NULL : value);
                                reply.postMessage(result.toString());
                            } catch (Exception ignored) { }
                        };
                        switch (action) {
                            case "capabilities.get": respond.accept(NativeCapabilities.describe(this),null); break;
                            case "diagnostics.stage": {
                                // A mounted React root is an observable milestone, not proof
                                // that every control or authorized API result is ready.
                                if (!"react-root".equals(req.optString("stage"))) {
                                    respond.accept(null,"Unsupported diagnostic stage"); break;
                                }
                                if (!reactRootReported && startupStartedAt != 0) {
                                    reactRootReported = true;
                                    android.util.Log.i(WEBVIEW_LOG, "React root mounted elapsedMs="
                                        + (android.os.SystemClock.elapsedRealtime() - startupStartedAt));
                                }
                                respond.accept(true,null); break;
                            }
                            case "print.settings": {
                                if (!web.getUrl().startsWith(ORIGIN + "/dashboard/settings/device")) { respond.accept(null,"Open Device & App settings first"); break; }
                                startActivity(new Intent(this, PrintBridgeActivity.class).putExtra("mm_dark", darkTheme));
                                respond.accept(true,null); break;
                            }
                            case "session.reset": respond.accept(true,null); resetSession(); break;
                            case "session.clearLocal": {
                                if (!"/login".equals(Uri.parse(web.getUrl()).getPath())) { respond.accept(null,"Login required"); break; }
                                if (!localLoginCleared) {
                                    localLoginCleared = true;
                                    clearLocalIdentity();
                                    web.clearHistory();
                                    updateBackCallback();
                                }
                                respond.accept(true,null); break;
                            }
                            case "push.status": respond.accept(push.status(),null); break;
                            case "push.register": push.register(true,respond); break;
                            case "push.refresh": push.register(false,respond); break;
                            case "push.activate": respond.accept(push.activate(req.optString("installationId")),null); break;
                            case "push.reset": push.reset(); respond.accept(true,null); break;
                            case "billing.purchase": billing.purchase(req.optString("sku"), req.optString("basePlanId"), req.optString("obfuscatedAccountId"), req.optString("attemptId"), respond); break;
                            case "billing.restore": billing.restore(req.optString("sku"), respond); break;
                            case "billing.price": billing.price(req.optString("sku"), req.optString("basePlanId"), respond); break;
                            case "auth.open": {
                                String challenge = req.optString("challenge");
                                String path = Uri.parse(web.getUrl()).getPath();
                                if (!"/login".equals(path) && !"/register".equals(path)) {
                                    respond.accept(null,"Sign out before connecting an account"); break;
                                }
                                if (authReply != null) { respond.accept(null,"Sign-in already in progress"); break; }
                                long now = android.os.SystemClock.elapsedRealtime();
                                if (lastAuthAt != 0 && now - lastAuthAt < 1500) { respond.accept(null,"Sign-in already opening"); break; }
                                lastAuthAt = now;
                                if (!challenge.matches("[a-f0-9]{64}")) { respond.accept(null,"Invalid sign-in request"); break; }
                                authChallenge = challenge;
                                authDocumentUrl = web.getUrl();
                                authReply = respond;
                                authDeadline = now + 300_000;
                                Uri url = Uri.parse(ORIGIN + "/android/authorize?challenge=" + challenge);
                                authExpiry = () -> finishAuth(null,"Sign-in expired. Please retry.");
                                startupHandler.postDelayed(authExpiry, 300_000);
                                authDialog = new AlertDialog.Builder(this).setTitle("Continue in browser")
                                    .setMessage("Confirm this code on the browser's approval screen: " + challenge.substring(0, 8).toUpperCase(java.util.Locale.ROOT))
                                    .setPositiveButton("Continue", (dialog, which) -> {
                                        if (!challenge.equals(authChallenge)) return;
                                        try {
                                            browserOpened = true;
                                            new CustomTabsIntent.Builder().build().launchUrl(this, url);
                                        } catch (Exception e) { finishAuth(null,"No browser available"); }
                                    })
                                    .setNegativeButton("Cancel", (dialog, which) -> finishAuth(null,"Sign-in cancelled"))
                                    .setOnCancelListener(dialog -> finishAuth(null,"Sign-in cancelled")).create();
                                authDialog.show();
                                break;
                            }
                            case "theme.set": {
                                String mode = req.optString("mode");
                                if (!"dark".equals(mode) && !"light".equals(mode)
                                    && !"system".equals(mode)) {
                                    respond.accept(null,"Invalid appearance mode"); break;
                                }
                                appearanceMode = mode;
                                boolean dark = "system".equals(mode)
                                    ? (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
                                        == Configuration.UI_MODE_NIGHT_YES
                                    : "dark".equals(mode);
                                applyTheme(dark);
                                respond.accept(true,null); break;
                            }
                            case "print.document": {
                                long now = android.os.SystemClock.elapsedRealtime();
                                if (lastPrintAt != 0 && now - lastPrintAt < 2000) { respond.accept(null,"Print already requested"); break; }
                                lastPrintAt = now;
                                android.print.PrintManager manager = (android.print.PrintManager)getSystemService(PRINT_SERVICE);
                                if (manager == null) { respond.accept(null,"Printing unavailable"); break; }
                                manager.print("MenuMinute", web.createPrintDocumentAdapter("MenuMinute"),
                                    new android.print.PrintAttributes.Builder().build());
                                respond.accept(true,null); break;
                            }
                            case "download.blob": downloads.saveBlob(req, respond); break;
                            default: respond.accept(null,"Unsupported native action");
                        }
                    } catch (Exception ignored) { }
                });
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
            && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addDocumentStartJavaScript(web,
                "(()=>{if(window!==top)return;window.print=()=>{try{MenuMinuteNative.postMessage(JSON.stringify({id:'printDocument',action:'print.document'}))}catch(e){alert('Printing unavailable')}}})()",
                Collections.singleton(ORIGIN));
        }
        installDebugProbe();
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                if (!req.isForMainFrame()) return !trusted(req.getUrl()) && !"https".equals(req.getUrl().getScheme());
                Uri uri = req.getUrl();
                if (trusted(uri)) return false;
                if (req.hasGesture() && trusted(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) {
                    if ("intent".equals(uri.getScheme())) openPrint(uri);
                    else if ("https".equals(uri.getScheme()) && uri.getUserInfo() == null) openExternal(uri);
                    else if ("mailto".equals(uri.getScheme()) || "tel".equals(uri.getScheme())) {
                        try {
                            startActivity(new Intent("tel".equals(uri.getScheme()) ? Intent.ACTION_DIAL : Intent.ACTION_SENDTO, uri));
                        } catch (Exception ignored) { Toast.makeText(MainActivity.this,"No app available",Toast.LENGTH_SHORT).show(); }
                    }
                }
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                if (view != web || resetting || startupAbandoned) return;
                finishAuth(null,"Sign-in interrupted by navigation");
                if (billing != null) billing.cancelBeforeLaunch();
                documentGeneration++;
                backPending = false;
                localLoginCleared = false;
                cancelDocumentRequests();
                if (startupRetry != null) return;
                if (!trusted(Uri.parse(url))) {
                    android.util.Log.w(WEBVIEW_LOG, "Blocked untrusted main-frame navigation");
                    view.stopLoading();
                    showError();
                    return;
                }
                failed = false;
                updateBackCallback();
            }
            @Override public void doUpdateVisitedHistory(WebView view, String url, boolean reload) {
                if (authDocumentUrl != null && !authDocumentUrl.equals(url)) finishAuth(null,"Sign-in interrupted by navigation");
                updateBackCallback();
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (view != web || resetting || failed || startupAbandoned || !trusted(Uri.parse(url))) return;
                if (startupRetry != null) return;
                CookieManager.getInstance().flush();
                if (firstPage) {
                    if ("/api/app/launch".equals(Uri.parse(url).getPath())) return;
                    if (pendingLink != null) { String link = pendingLink; pendingLink = null; web.loadUrl(link); return; }
                    firstPage = false;
                    cancelStartupDeadline();
                    android.util.Log.i(WEBVIEW_LOG, "Initial document loaded; elapsedMs="
                        + (android.os.SystemClock.elapsedRealtime() - startupStartedAt));
                    runDebugProbe();
                }
                overlay.setVisibility(View.GONE);
                updateBackCallback();
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (view != web || resetting || startupAbandoned) return;
                if (ErrorDiagnostics.isSpeculativePrefetch(request.getRequestHeaders(), null)) {
                    diagnostics.recordEvent("Ignored failed speculative prefetch " + error.getErrorCode() + " "
                        + ErrorDiagnostics.redactUrl(request.getUrl().toString()));
                    return;
                }
                if (!request.isForMainFrame()) {
                    diagnostics.recordEvent("Resource failed " + error.getErrorCode() + " " + error.getDescription()
                        + " " + request.getMethod() + " " + ErrorDiagnostics.redactUrl(request.getUrl().toString()));
                    return;
                }
                int code = error.getErrorCode();
                android.util.Log.w(WEBVIEW_LOG, "Main-frame network failure; code=" + code + " startup=" + firstPage);
                diagnostics.recordNetworkFailure(request.getMethod(), request.getUrl().toString(), code,
                    String.valueOf(error.getDescription()), firstPage ? "startup" : "in-app navigation");
                if (!retryStartup(request, code)) {
                    errorMessage = code == WebViewClient.ERROR_TIMEOUT
                        ? "The connection timed out. Check your network and try again."
                        : "The page could not load. Check your connection and try again.";
                    showError();
                }
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (view != web || resetting || startupAbandoned) return;
                int status = response.getStatusCode();
                if (status < 400) return;
                // Cloudflare Speed Brain asks the browser to prefetch every same-origin link and refuses
                // non-eligible pages with a 503. Chrome ignores that; WebView reports it as a main-frame
                // error, which previously blocked the whole app on every link tap. It is not a page load.
                if (ErrorDiagnostics.isSpeculativePrefetch(request.getRequestHeaders(), response.getResponseHeaders())) {
                    diagnostics.recordEvent("Ignored refused speculative prefetch HTTP " + status + " "
                        + ErrorDiagnostics.redactUrl(request.getUrl().toString()));
                    return;
                }
                if (!request.isForMainFrame()) {
                    diagnostics.recordEvent("Resource HTTP " + status + " " + request.getMethod() + " "
                        + ErrorDiagnostics.redactUrl(request.getUrl().toString()));
                    return;
                }
                android.util.Log.w(WEBVIEW_LOG, "Main-frame HTTP failure; status=" + status + " startup=" + firstPage);
                diagnostics.recordHttpFailure(request.getMethod(), request.getUrl().toString(), status,
                    response.getReasonPhrase(), response.getResponseHeaders(), firstPage ? "startup" : "in-app navigation");
                if (status >= 500 && !retryStartupHttp(request, status)) {
                    errorMessage = "MenuMinute is temporarily unavailable. Try again when service is restored."
                        + "\nError code: HTTP " + status;
                    showError();
                }
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, android.net.http.SslError error) {
                handler.cancel();
                if (view != web || resetting) return;
                android.util.Log.w(WEBVIEW_LOG, "TLS validation failed; primaryError=" + error.getPrimaryError());
                diagnostics.recordOther("TLS validation failed (primaryError=" + error.getPrimaryError() + ") for "
                    + ErrorDiagnostics.redactUrl(error.getUrl()), firstPage ? "startup" : "in-app navigation");
                if (web.getUrl() == null || error.getUrl().equals(web.getUrl()) || firstPage) {
                    errorMessage = "Secure connection failed. Check your device date and network; never bypass certificate warnings.";
                    showError();
                }
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (view != web || resetting) return true;
                // A crashed renderer cannot be reused. Do not replay a financial form.
                diagnostics.recordEvent("WebView renderer process ended (crash=" + detail.didCrash() + ")");
                finishAuth(null,"Sign-in interrupted");
                cancelDocumentRequests();
                documentGeneration++;
                root.removeView(view);
                view.destroy();
                web = null;
                updateBackCallback();
                recreate();
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onConsoleMessage(ConsoleMessage message) {
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR)
                    diagnostics.recordEvent("Page script error: " + message.message() + " ("
                        + ErrorDiagnostics.redactUrl(message.sourceId()) + ":" + message.lineNumber() + ")");
                return false;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (!trusted(Uri.parse(view.getUrl() == null ? "" : view.getUrl()))) { callback.onReceiveValue(null); return true; }
                if (chooser != null) chooser.onReceiveValue(null);
                chooser = callback;
                cameraUri = null;
                // Picking an existing image must not trigger a camera permission prompt.
                // Request CAMERA only for an explicit capture workflow.
                boolean capture = isImageChooser(params) && params.isCaptureEnabled();
                if (capture && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                    pendingChooser = params;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, FILE_CAMERA_PERMISSION);
                } else launchFileChooser(params);
                return true;
            }
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (resetting || web == null || !trusted(request.getOrigin()) || !trusted(Uri.parse(web.getUrl() == null ? "" : web.getUrl()))
                    || request.getResources().length != 1
                    || !PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(request.getResources()[0])) { request.deny(); return; }
                if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE}); return;
                }
                if (cameraRequest != null) cameraRequest.deny();
                cameraRequest = request;
                requestPermissions(new String[]{Manifest.permission.CAMERA}, CAMERA_PERMISSION);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (cameraRequest == request) cameraRequest = null;
            }
        });
        web.setDownloadListener((url, ua, disposition, mime, length) -> {
            if (web == null || !trusted(Uri.parse(web.getUrl() == null ? "" : web.getUrl()))) return;
            Uri uri = Uri.parse(url);
            if (trusted(uri)) downloads.download(uri, ua, disposition, mime);
            else if ("blob".equals(uri.getScheme()) && url.startsWith("blob:" + ORIGIN + "/")) {
                // Only the current trusted document can resolve its own blob URL.
                String script = "(async()=>{try{const r=await fetch("+JSONObject.quote(url)+");const b=await r.blob();"
                    +"if(b.size>12000000)throw Error();const f=new FileReader();f.onload=()=>MenuMinuteNative.postMessage(JSON.stringify({id:'blobDownload',action:'download.blob',data:f.result,name:'"+ "MenuMinute-download" +"'}));f.readAsDataURL(b)}catch(e){alert('Download unavailable')}})()";
                web.evaluateJavascript(script, null);
            }
        });
    }

    private boolean isImageChooser(WebChromeClient.FileChooserParams params) {
        for (String type : params.getAcceptTypes()) if (type.startsWith("image/")) return true;
        return false;
    }

    private void launchFileChooser(WebChromeClient.FileChooserParams params) {
        if (chooser == null) return;
        try {
            // The Storage Access Framework supplies a user-selected, read-granted content URI.
            Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            String[] types = params.getAcceptTypes();
            java.util.ArrayList<String> mimes = new java.util.ArrayList<>();
            for (String type : types) if (type.matches("[A-Za-z0-9.+_-]+/[A-Za-z0-9.+_*-]+")) mimes.add(type);
            pick.setType(mimes.size() == 1 ? mimes.get(0) : "*/*");
            if (mimes.size() > 1) pick.putExtra(Intent.EXTRA_MIME_TYPES, mimes.toArray(new String[0]));
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
            Intent select = Intent.createChooser(pick, "Choose a file");
            if (isImageChooser(params) && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                File dir = new File(getCacheDir(), "camera");
                if (!dir.exists() && !dir.mkdirs()) throw new java.io.IOException("Camera storage unavailable");
                File file = File.createTempFile("menu-", ".jpg", dir);
                cameraUri = FileProvider.getUriForFile(this, getPackageName()+".fileprovider", file);
                Intent capture = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
                capture.setClipData(ClipData.newRawUri("photo", cameraUri));
                capture.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
                if (params.isCaptureEnabled()) select = capture;
                else select.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{capture});
            }
            startActivityForResult(select, PICK_FILE);
        } catch (Exception error) { chooser.onReceiveValue(null); chooser = null; }
    }

    private void openExternal(Uri uri) {
        try { new CustomTabsIntent.Builder().build().launchUrl(this, uri); }
        catch (Exception e) { Toast.makeText(this, "No browser available", Toast.LENGTH_SHORT).show(); }
    }

    private void openPrint(Uri uri) {
        try {
            Intent parsed = Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME);
            Uri data = parsed.getData();
            if (!getPackageName().equals(parsed.getPackage()) || data == null
                || !"menuminute-print".equals(data.getScheme()) || !"receipt".equals(data.getHost())) return;
            String grant = data.getQueryParameter("grant");
            if (grant == null || !grant.matches("[A-Za-z0-9_-]{20,1900}\\.[A-Za-z0-9_-]{20,200}")) return;
            // Construct a new explicit intent; never forward arbitrary parsed components or extras.
            startActivity(new Intent(this, PrintBridgeActivity.class).putExtra("mm_dark", darkTheme).setData(
                new Uri.Builder().scheme("menuminute-print").authority("receipt").appendQueryParameter("grant", grant).build()));
        } catch (Exception ignored) { }
    }

    private void finishAuth(String code, String error) {
        java.util.function.BiConsumer<Object,String> reply = authReply;
        authReply = null; authChallenge = null; authDocumentUrl = null; authDeadline = 0;
        browserOpened = false; browserPaused = false;
        if (authExpiry != null) startupHandler.removeCallbacks(authExpiry);
        authExpiry = null;
        if (authDialog != null) { authDialog.dismiss(); authDialog = null; }
        if (reply != null) reply.accept(code,error);
    }

    private void cancelDocumentRequests() {
        if (chooser != null) { chooser.onReceiveValue(null); chooser = null; }
        if (cameraRequest != null) { cameraRequest.deny(); cameraRequest = null; }
        pendingChooser = null;
        if (cameraUri != null) {
            revokeUriPermission(cameraUri, Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            cameraUri = null;
        }
    }

    private void clearLocalIdentity() {
        finishAuth(null,"Sign-in interrupted");
        cancelDocumentRequests();
        if (push != null) push.reset();
        if (billing != null) billing.close();
        billing = new NativeBilling(this);
        if (downloads != null) downloads.clearPrivateFiles();
        downloads = new NativeDownloads(this);
        if (web != null) {
            web.clearCache(true);
            web.clearFormData();
            web.clearHistory();
        }
    }

    private void resetSession() {
        if (resetting) return;
        resetting = true;
        cancelStartupDeadline();
        cancelStartupRetry();
        pendingLink = null;
        clearLocalIdentity();
        documentGeneration++;
        backPending = false;
        splash();
        if (web != null) {
            web.stopLoading();
            root.removeView(web);
            web.destroy();
            web = null;
        }
        updateBackCallback();
        WebStorage.getInstance().deleteAllData();
        WebViewDatabase.getInstance(this).clearFormData();
        setIntent(new Intent(this, MainActivity.class));
        CookieManager cookies = CookieManager.getInstance();
        cookies.removeAllCookies(removed -> {
            cookies.flush();
            if (!isFinishing() && !isDestroyed()) recreate();
        });
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        Uri uri = intent.getData();
        setIntent(new Intent(this, MainActivity.class));
        if (resetting || web == null) return;
        if (trusted(uri) && "/android/return".equals(uri.getPath())) {
            Uri result = uri;
            if (uri.getFragment() != null) {
                if (uri.getEncodedQuery() != null) return;
                result = Uri.parse(ORIGIN + "/android/return?" + uri.getFragment());
            }
            if (result.getQueryParameterNames().size() != 2
                || result.getQueryParameters("code").size() != 1
                || result.getQueryParameters("challenge").size() != 1) return;
            String code = result.getQueryParameter("code");
            String challenge = result.getQueryParameter("challenge");
            if (browserOpened && authReply != null && authChallenge != null && authChallenge.equals(challenge)
                && authDocumentUrl != null && authDocumentUrl.equals(web.getUrl())
                && android.os.SystemClock.elapsedRealtime() < authDeadline
                && code != null && code.matches("[a-f0-9]{64}")) {
                finishAuth(code,null);
            }
            return;
        }
        if (merchantLink(uri)) {
            finishAuth(null,"Sign-in interrupted");
            if (firstPage) pendingLink = uri.toString();
            else web.loadUrl(uri.toString());
        }
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (resetting || web == null) return;
        if (code == NativePush.PERMISSION) { push.permissionResult(); return; }
        if (code == FILE_CAMERA_PERMISSION && pendingChooser != null) {
            WebChromeClient.FileChooserParams params = pendingChooser;
            pendingChooser = null;
            if (results.length == 0 || results[0] != PackageManager.PERMISSION_GRANTED)
                Toast.makeText(this, "Camera unavailable. You can still choose an existing photo.", Toast.LENGTH_LONG).show();
            launchFileChooser(params); // gallery remains available after denial
            return;
        }
        if (code == CAMERA_PERMISSION && cameraRequest != null) {
            if (results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED
                && trusted(cameraRequest.getOrigin()) && trusted(Uri.parse(web.getUrl() == null ? "" : web.getUrl())))
                cameraRequest.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            else cameraRequest.deny();
            cameraRequest = null;
        }
    }

    @Override protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (resetting || web == null || request != PICK_FILE || chooser == null) return;
        Uri[] values = result == RESULT_OK ? WebChromeClient.FileChooserParams.parseResult(result, data) : null;
        if (result == RESULT_OK && values == null && cameraUri != null) values = new Uri[]{cameraUri};
        if (values != null && values.length > 25) values = null;
        if (values != null) for (Uri value : values) {
            if (!"content".equals(value.getScheme()) ||
                (value.getAuthority() == null) ||
                (getPackageName()+".fileprovider").equals(value.getAuthority()) && !value.equals(cameraUri) ||
                (!value.equals(cameraUri) && checkUriPermission(value, android.os.Process.myPid(),
                    android.os.Process.myUid(), Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED)) {
                values = null; break;
            }
        }
        if (web == null || !trusted(Uri.parse(web.getUrl() == null ? "" : web.getUrl()))) values = null;
        chooser.onReceiveValue(values);
        chooser = null;
        cameraUri = null;
    }

    private void updateBackCallback() {
        if (Build.VERSION.SDK_INT < 33 || backCallback == null) return;
        // Even when browser history is empty an open React dialog may need Back.
        boolean shouldIntercept = web != null && !failed && !resetting && !firstPage;
        if (shouldIntercept && !backRegistered) {
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, backCallback);
            backRegistered = true;
        } else if (!shouldIntercept && backRegistered) {
            getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
            backRegistered = false;
        }
    }

    private void navigateBack() {
        if (web != null && !failed && web.canGoBack()) web.goBack();
        else finish();
    }

    private void handleBack() {
        if (backPending) return; // one dispatch per gesture; no duplicate navigation
        if (web == null || failed || resetting || firstPage
            || !trusted(Uri.parse(web.getUrl() == null ? "" : web.getUrl()))) {
            if (!resetting) finish();
            return;
        }
        final WebView target = web;
        final long generation = documentGeneration;
        final long attempt = ++backSequence;
        backPending = true;
        // A stalled renderer must never cause a delayed navigation after a new
        // document or account reset. Require another user gesture to try again.
        startupHandler.postDelayed(() -> {
            if (target == web && generation == documentGeneration && attempt == backSequence)
                backPending = false;
        }, 1500);
        target.evaluateJavascript(
            "(function(){try{return typeof window.MenuMinuteAndroidBack==='function'?"
                + "window.MenuMinuteAndroidBack():'unhandled'}catch(e){return 'blocked'}})()",
            result -> {
                if (target != web || resetting || generation != documentGeneration
                    || attempt != backSequence || !backPending) return;
                backPending = false;
                if (!"\"handled\"".equals(result) && !"\"blocked\"".equals(result)) navigateBack();
            });
    }

    @Override public void onBackPressed() {
        handleBack();
    }

    @Override public void onConfigurationChanged(Configuration next) {
        super.onConfigurationChanged(next);
        boolean systemDark = (next.uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
        applyTheme("system".equals(appearanceMode) ? systemDark : "dark".equals(appearanceMode));
        if (root != null && Build.VERSION.SDK_INT >= 30) root.requestApplyInsets();
    }
    @Override protected void onResume() {
        super.onResume();
        if (browserOpened && browserPaused && authChallenge != null) {
            final String challenge = authChallenge;
            startupHandler.postDelayed(() -> {
                if (challenge.equals(authChallenge)) finishAuth(null,"Browser sign-in cancelled. Please retry.");
            }, 1500);
        }
    }
    @Override protected void onPause() {
        if (browserOpened) browserPaused = true;
        CookieManager.getInstance().flush();
        super.onPause();
    }
    @Override protected void onDestroy() {
        cancelStartupDeadline();
        cancelStartupRetry();
        if (Build.VERSION.SDK_INT >= 33 && backRegistered) getOnBackInvokedDispatcher().unregisterOnBackInvokedCallback(backCallback);
        finishAuth(null,"Sign-in interrupted");
        cancelDocumentRequests();
        if (push != null) push.close();
        if (billing != null) billing.close();
        if (downloads != null) downloads.close();
        if (web != null) { root.removeView(web); web.destroy(); }
        super.onDestroy();
    }
}
