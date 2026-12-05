package com.bababuilds.menuminute;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

/** Data-only notifications: do not display payloads addressed to an old local account scope. */
public final class MenuMinuteMessagingService extends FirebaseMessagingService {
    @Override public void onMessageReceived(RemoteMessage message) {
        String installation = message.getData().get("installationId");
        String kind = message.getData().get("kind");
        String delivery = message.getData().get("deliveryId");
        if (!NativePush.prefs(this).getBoolean("active", false) || !NativePush.permitted(this)
            || installation == null || !installation.equals(NativePush.prefs(this).getString("installation", ""))
            || delivery == null || !delivery.matches("[A-Za-z0-9_-]{1,128}")) return;
        if (message.getSentTime() > 0 && System.currentTimeMillis() - message.getSentTime() > 120000) return;
        boolean order = "order.created".equals(kind);
        if (!order && !"kitchen.changed".equals(kind)) return;
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) return;
        String channel = order ? "mm_new_orders" : "mm_kitchen_activity";
        manager.createNotificationChannel(new NotificationChannel(channel,
            order ? "New orders" : "Kitchen activity",
            order ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_DEFAULT));
        // No arbitrary URL or customer information from the payload. The server
        // reauthorizes the opaque delivery before switching to its live workspace.
        Intent intent = new Intent(this, MainActivity.class)
            .setAction(Intent.ACTION_VIEW)
            .setData(Uri.parse("https://food.bababuilds.com/android/notification?delivery=" + delivery))
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent open = PendingIntent.getActivity(this, 0, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification notification = new Notification.Builder(this, channel)
            .setSmallIcon(R.drawable.ic_notification)
            .setContentTitle("MenuMinute")
            .setContentText(order ? "New restaurant activity. Check your orders." : "Kitchen activity. Check your live queue.")
            .setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(true)
            .build();
        manager.notify(delivery, 1, notification);
    }

    @Override public void onNewToken(String token) {
        // Never log or persist the provider token here. The authorized foreground
        // synchronization retrieves the current token and rotates the server record.
    }
}
