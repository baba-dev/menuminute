package com.bababuilds.menuminute;

import android.content.Context;
import android.content.pm.PackageManager;
import org.json.JSONObject;
import org.json.JSONException;

/** Describes implemented features and hardware presence, never grants permission or access. */
final class NativeCapabilities {
    static final int VERSION = 2;

    static JSONObject describe(Context context) throws JSONException {
        PackageManager pm = context.getPackageManager();
        JSONObject flags = new JSONObject()
            .put("nativeBilling", true)
            .put("checkoutAttribution", true)
            .put("nativePush", NativePush.configured(context))
            .put("bluetoothClassic", pm.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH))
            .put("bluetoothLE", pm.hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE))
            .put("usbPrinting", pm.hasSystemFeature(PackageManager.FEATURE_USB_HOST))
            .put("systemPrinting", true)
            .put("printerSetup", true)
            .put("camera", pm.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY))
            .put("fileUploads", true)
            .put("downloads", true)
            .put("passkeys", false)
            .put("sharedDeviceReset", true);
        return new JSONObject().put("platform", "android")
            .put("bridgeVersion", VERSION).put("capabilities", flags);
    }

    private NativeCapabilities() {}
}
