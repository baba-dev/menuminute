import importlib.util
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "scripts/android/b8-release-gate.py"
spec = importlib.util.spec_from_file_location("b8_release_gate", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def files():
    return (
        (ROOT / "android/app/src/main/AndroidManifest.xml").read_text(),
        (ROOT / "android/app/build.gradle.kts").read_text(),
        (ROOT / "android/app/src/main/java/com/bababuilds/menuminute/MainActivity.java").read_text(),
    )

class B8ReleaseGateTests(unittest.TestCase):
    def test_real_source_passes_strict_contract(self):
        module.check_source(*files())

    def test_fails_if_new_permission_or_cleartext_introduced(self):
        manifest, gradle, main = files()
        for mutant in (
            manifest.replace("</manifest>", '<uses-permission android:name="android.permission.READ_SMS" /></manifest>'),
            manifest.replace('android:usesCleartextTraffic="false"', 'android:usesCleartextTraffic="true"'),
            manifest.replace('android:maxSdkVersion="30"', 'android:maxSdkVersion="34"', 1),
            manifest.replace('android:exported="false"', 'android:exported="true"', 1),
        ):
            with self.subTest(mutant=mutant[:90]), self.assertRaises(ValueError):
                module.check_source(mutant, gradle, main)

    def test_rejects_debug_webview_and_target_sdk_downgrade(self):
        manifest, gradle, main = files()
        with self.assertRaises(ValueError):
            module.check_source(manifest, gradle.replace("targetSdk = 36", "targetSdk = 35"), main)
        with self.assertRaises(ValueError):
            module.check_source(manifest, gradle, main.replace("WebView.setWebContentsDebuggingEnabled(false)", "WebView.setWebContentsDebuggingEnabled(true)"))

    def test_apk_inventory_allows_known_library_permissions(self):
        data = "uses-permission: name='android.permission.INTERNET'\nuses-permission: name='com.android.vending.BILLING'\n"
        self.assertEqual(len(module.check_permissions(data)), 2)
        # AndroidX Core's package-scoped receiver permission is not a data grant.
        self.assertEqual(len(module.check_permissions(data +
            "uses-permission: name='com.bababuilds.menuminute.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'\n")), 3)
        for mutant in (
            data + "uses-permission: name='android.permission.READ_SMS'\n",
            "uses-permission: name='com.android.vending.BILLING'\n",
            "no permissions parsed",
        ):
            with self.assertRaises(ValueError):
                module.check_permissions(mutant)

if __name__ == "__main__":
    unittest.main()
