package com.bababuilds.menuminute;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;
import org.json.JSONObject;
import java.util.UUID;
import java.util.function.BiConsumer;

/** Opt-in only. Local identity is random, never a hardware or advertising identifier. */
final class NativePush {
    static final int PERMISSION = 104;
    private static final String PREFS = "native_alerts";
    private final MainActivity activity;
    private BiConsumer<Object,String> pending;
    private int generation;
    private static boolean deletingToken;
    private final android.os.Handler handler = new android.os.Handler(android.os.Looper.getMainLooper());
    private Runnable timeout;

    NativePush(MainActivity activity) { this.activity = activity; }

    static boolean configured(Context context) {
        return !FirebaseApp.getApps(context).isEmpty();
    }

    static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static String installation(Context context) {
        SharedPreferences p = prefs(context);
        String id = p.getString("installation", "");
        if (id == null || !id.matches("[a-f0-9]{32}")) {
            id = UUID.randomUUID().toString().replace("-", "");
            p.edit().putString("installation", id).commit();
        }
        return id;
    }

    static boolean permitted(Context context) {
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        return manager != null && manager.areNotificationsEnabled()
            && (Build.VERSION.SDK_INT < 33 ||
                context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED);
    }

    JSONObject status() throws org.json.JSONException {
        return new JSONObject().put("installationId", installation(activity))
            .put("configured", configured(activity))
            .put("active", prefs(activity).getBoolean("active", false))
            .put("permission", permitted(activity) ? "granted" : "denied");
    }

    void register(boolean interactive, BiConsumer<Object,String> done) {
        if (!configured(activity)) { done.accept(null,"Native alerts are not configured"); return; }
        if (pending != null || deletingToken) { done.accept(null,"An alert request is already running"); return; }
        if (!interactive && !prefs(activity).getBoolean("active", false)) {
            done.accept(null,"Alerts are not enabled on this device"); return;
        }
        pending = done;
        final int current = ++generation;
        timeout = () -> {
            if (generation != current || pending == null) return;
            generation++;
            finish(null,"Alert registration timed out. Try again.");
        };
        handler.postDelayed(timeout, 55_000);
        if (!permitted(activity)) {
            if (interactive && Build.VERSION.SDK_INT >= 33 &&
                activity.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, PERMISSION);
            } else finish(null,"Allow notifications in Android settings first");
            return;
        }
        token();
    }

    void permissionResult() {
        if (pending == null) return;
        if (permitted(activity)) token();
        else finish(null,"Notifications were not allowed. You can change this in Android settings.");
    }

    private void token() {
        prefs(activity).edit().putBoolean("token_requested", true).apply();
        final int current = generation;
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(activity, task -> {
            if (current != generation || pending == null) return;
            if (!task.isSuccessful() || task.getResult() == null) {
                finish(null,"Could not register Android alerts. Check Google Play services and your connection.");
                return;
            }
            try {
                finish(new JSONObject().put("installationId", installation(activity))
                    .put("registrationToken", task.getResult()), null);
            } catch (Exception ignored) { finish(null,"Could not prepare Android registration"); }
        });
    }

    boolean activate(String id) {
        if (!configured(activity) || !permitted(activity) || !installation(activity).equals(id)) return false;
        return prefs(activity).edit().putBoolean("active", true).commit();
    }

    void reset() {
        boolean hadRegistration = pending != null || prefs(activity).getBoolean("active", false)
            || prefs(activity).getBoolean("token_requested", false);
        generation++;
        finish(null,"Alert registration cancelled");
        // Rotate the local scope before deleting the old provider token. Any in-flight
        // message addressed to the former installation will be ignored by the service.
        prefs(activity).edit().clear().commit();
        NotificationManager manager = activity.getSystemService(NotificationManager.class);
        if (manager != null) manager.cancelAll();
        if (hadRegistration && configured(activity) && !deletingToken) {
            FirebaseMessaging.getInstance().setAutoInitEnabled(false);
            deletingToken = true;
            FirebaseMessaging.getInstance().deleteToken().addOnCompleteListener(task -> deletingToken = false);
        }
    }

    void close() {
        generation++;
        finish(null,"Alert registration interrupted");
    }

    private void finish(Object value, String error) {
        if (timeout != null) handler.removeCallbacks(timeout);
        timeout = null;
        BiConsumer<Object,String> callback = pending;
        pending = null;
        if (callback != null) callback.accept(value,error);
    }
}
