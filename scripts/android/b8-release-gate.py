#!/usr/bin/env python3
"""B8 fail-closed Android release source and APK permission inventory.

No network, Play access, credentials or human approval. This is a build
precondition only; it cannot certify a signed install or production readiness.
"""
from __future__ import annotations

import re
import sys
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
ANDROID = "{http://schemas.android.com/apk/res/android}"
PACKAGE = "com.bababuilds.menuminute"

EXPLICIT_PERMISSIONS = {
    "android.permission.INTERNET",
    "android.permission.CAMERA",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.BLUETOOTH",
    "android.permission.BLUETOOTH_ADMIN",
    "android.permission.BLUETOOTH_CONNECT",
    "android.permission.BLUETOOTH_SCAN",
    "android.permission.ACCESS_FINE_LOCATION",
    "android.permission.ACCESS_COARSE_LOCATION",
}
# AndroidX / Firebase / Google Play can merge these into the release APK.
DEPENDENCY_PERMISSIONS = {
    "android.permission.ACCESS_NETWORK_STATE",
    "android.permission.WAKE_LOCK",
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.RECEIVE_BOOT_COMPLETED",
    "com.android.vending.BILLING",
    "com.google.android.c2dm.permission.RECEIVE",
    "com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE",
    # AndroidX Core's signature permission protects pre-API33 non-exported dynamic receivers.
    "com.bababuilds.menuminute.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION",
}

def check_source(manifest: str, gradle: str, main: str) -> None:
    root = ET.fromstring(manifest)
    if root.tag != "manifest":
        raise ValueError("Missing Android manifest root")
    actual = {}
    for child in root.findall("uses-permission"):
        name = child.get(ANDROID + "name")
        if name is None or name in actual:
            raise ValueError("Missing or duplicate Android permission")
        actual[name] = child
    if set(actual) != EXPLICIT_PERMISSIONS:
        raise ValueError(
            f"Unexpected explicit Android permissions: {sorted(set(actual) ^ EXPLICIT_PERMISSIONS)}"
        )
    for old in ("BLUETOOTH", "BLUETOOTH_ADMIN", "ACCESS_FINE_LOCATION", "ACCESS_COARSE_LOCATION"):
        if actual["android.permission." + old].get(ANDROID + "maxSdkVersion") != "30":
            raise ValueError(f"Legacy permission {old} must be capped at API 30")
    if actual["android.permission.BLUETOOTH_SCAN"].get(ANDROID + "usesPermissionFlags") != "neverForLocation":
        raise ValueError("Bluetooth scan must not declare location use on Android 12+")

    app = root.find("application")
    if app is None:
        raise ValueError("Missing application")
    for name, expected in (("allowBackup", "false"), ("usesCleartextTraffic", "false")):
        if app.get(ANDROID + name) != expected:
            raise ValueError(f"Android {name} must be {expected}")
    if app.get(ANDROID + "debuggable") == "true":
        raise ValueError("Production manifest cannot enable debugging")
    components = {}
    for kind in ("activity", "service", "provider"):
        for item in app.findall(kind):
            components[item.get(ANDROID + "name")] = item
    for name, export in (
        (".MainActivity", "true"),
        (".PrintBridgeActivity", "true"),
        (".MenuMinuteMessagingService", "false"),
        ("androidx.core.content.FileProvider", "false"),
    ):
        if name not in components or components[name].get(ANDROID + "exported") != export:
            raise ValueError(f"Unexpected {name} exported state")
    launcher = components[".MainActivity"]
    filters = launcher.findall("intent-filter")
    hosts = {
        data.get(ANDROID + "host")
        for entry in filters for data in entry.findall("data")
        if data.get(ANDROID + "host")
    }
    if hosts != {"food.bababuilds.com"}:
        raise ValueError("Merchant App Links must use only the first-party HTTPS host")
    for entry in filters:
        for data in entry.findall("data"):
            if data.get(ANDROID + "scheme") not in (None, "https"):
                raise ValueError("Unexpected MainActivity URL scheme")
    printer = components[".PrintBridgeActivity"]
    print_data = [d for i in printer.findall("intent-filter") for d in i.findall("data")]
    if len(print_data) != 1 or print_data[0].get(ANDROID + "scheme") != "menuminute-print" or print_data[0].get(ANDROID + "host") != "receipt":
        raise ValueError("Unexpected external printer intent")
    for fragment in (
        "applicationId = \"com.bababuilds.menuminute\"",
        "compileSdk = 36", "minSdk = 26", "targetSdk = 36",
        "com.android.billingclient:billing:8.3.0",
    ):
        if fragment not in gradle:
            raise ValueError(f"Build contract missing: {fragment}")
    for fragment in (
        'private static final String ORIGIN = "https://food.bababuilds.com";',
        "WebView.setWebContentsDebuggingEnabled(false)",
        "s.setAllowFileAccess(false)",
        "s.setAllowUniversalAccessFromFileURLs(false)",
        "s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW)",
        "handler.cancel();",
        "WebViewCompat.addWebMessageListener",
        "Collections.singleton(ORIGIN)",
    ):
        if fragment not in main:
            raise ValueError("Secure WebView contract missing: " + fragment)

def check_badging(text: str, version_code: str) -> None:
    """Validate exact APK identity across legacy and current AAPT2 output labels."""
    if not re.fullmatch(r"[1-9][0-9]*", version_code):
        raise ValueError("Invalid expected APK version code")
    packages = [line for line in text.splitlines() if line.startswith("package:")]
    if len(packages) != 1:
        raise ValueError("Missing or ambiguous APK package metadata")
    for key, expected in (("name", PACKAGE), ("versionCode", version_code)):
        values = re.findall(r"(?<!\S)" + key + r"='([^']*)'", packages[0])
        if values != [expected]:
            raise ValueError(f"APK {key} does not match expected {expected}")
    # AAPT2 renamed sdkVersion to minSdkVersion. Accept either spelling,
    # never a substring match or contradictory/duplicate declarations.
    for label, pattern, expected in (
        ("minimum SDK", r"(?:sdkVersion|minSdkVersion):'([^']*)'", "26"),
        ("target SDK", r"targetSdkVersion:'([^']*)'", "36"),
    ):
        values = re.findall(r"^" + pattern + r"$", text, re.MULTILINE)
        if values != [expected]:
            raise ValueError(f"APK {label} must be exactly {expected}; found {values!r}")


def check_permissions(text: str) -> list[str]:
    permissions = re.findall(r"uses-permission(?:-sdk-\d+)?: name='([^']+)'", text)
    if not permissions or "android.permission.INTERNET" not in permissions:
        raise ValueError("Missing parsed APK permissions or required INTERNET")
    unexpected = set(permissions) - EXPLICIT_PERMISSIONS - DEPENDENCY_PERMISSIONS
    if unexpected:
        raise ValueError("Unreviewed merged Android permission(s): " + ", ".join(sorted(unexpected)))
    return sorted(set(permissions))

def main() -> int:
    try:
        if len(sys.argv) == 2 and sys.argv[1] == "source":
            check_source(
                (ROOT / "android/app/src/main/AndroidManifest.xml").read_text(),
                (ROOT / "android/app/build.gradle.kts").read_text(),
                (ROOT / "android/app/src/main/java/com/bababuilds/menuminute/MainActivity.java").read_text(),
            )
            print("B8_SOURCE_RELEASE_CONTRACT_OK (not physical release approval)")
        elif len(sys.argv) == 3 and sys.argv[1] == "apk-badging":
            check_badging(sys.stdin.read(), sys.argv[2])
            print("B8_RELEASE_APK_IDENTITY_OK package=" + PACKAGE + " versionCode=" + sys.argv[2])
        elif len(sys.argv) == 3 and sys.argv[1] == "apk-permissions":
            actual = check_permissions(Path(sys.argv[2]).read_text())
            print("B8_RELEASE_APK_PERMISSION_INVENTORY_OK count=" + str(len(actual)))
            for name in actual:
                print("  " + name)
        else:
            print("Usage: b8-release-gate.py source | apk-badging <version-code> (stdin) | apk-permissions <aapt2-dump-file>", file=sys.stderr)
            return 2
    except (ValueError, OSError, ET.ParseError) as error:
        print("B8_RELEASE_BLOCKED: " + str(error), file=sys.stderr)
        return 1
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
