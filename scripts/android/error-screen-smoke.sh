#!/usr/bin/env bash
# Run inside the same emulator session as launch-smoke.sh (the debug APK is already installed).
# Forces a launch failure with airplane mode, then drives the native error screen: the technical
# details toggle must reveal the connection report. Evidence is preserved as screenshots and text.
set -Eeuo pipefail
pkg="com.bababuilds.menuminute"
activity="com.bababuilds.menuminute.MainActivity"
out="android-launch-smoke/error-screen"
tool="$(dirname "$0")/ui-node.py"
mkdir -p "$out"

restore_network() {
  adb shell cmd connectivity airplane-mode disable > /dev/null 2>&1 || true
  adb shell svc wifi enable > /dev/null 2>&1 || true
  adb shell svc data enable > /dev/null 2>&1 || true
}
trap restore_network EXIT

dump_ui() { # $1 = output prefix
  adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 || true
  rm -f "$out/$1.xml"
  adb pull /sdcard/ui.xml "$out/$1.xml" > /dev/null 2>&1 || true
  adb exec-out screencap -p > "$out/$1.png" 2> /dev/null || true
}

echo "Cutting network and launching so the first page cannot load..."
adb shell cmd connectivity airplane-mode enable || true
adb shell svc wifi disable || true
adb shell svc data disable || true
adb shell am force-stop "$pkg"
adb logcat -c
adb shell am start -W -n "$pkg/$activity" > "$out/launch-result.txt" 2>&1

# Startup retries (3s + 6s) and the 40s deadline bound how long the error screen can take.
found=""
for attempt in $(seq 1 24); do
  dump_ui "before-toggle"
  if python3 -I "$tool" center "$out/before-toggle.xml" "Show technical details" > "$out/toggle-xy.txt" 2>/dev/null; then
    found="yes"; break
  fi
  sleep 5
done
if [ -z "$found" ]; then
  echo "::error::Native error screen with a technical-details toggle never appeared."
  python3 -I "$tool" dump "$out/before-toggle.xml" | head -40 || true
  adb logcat -d -v threadtime MenuMinuteWebView:I '*:S' > "$out/native-webview-diagnostics.txt" 2>&1 || true
  exit 1
fi

read -r x y < "$out/toggle-xy.txt"
adb shell input tap "$x" "$y"
sleep 2
dump_ui "after-toggle"
python3 -I "$tool" dump "$out/after-toggle.xml" > "$out/after-toggle-text.txt"
cat "$out/after-toggle-text.txt"

for needle in "MenuMinute connection report" "Failure:" "Phase:" "Copy details" "Share details"; do
  if ! python3 -I "$tool" text "$out/after-toggle.xml" "$needle"; then
    echo "::error::Error-screen details are missing '$needle'. See $out/after-toggle.png."
    exit 1
  fi
done
# The report must never carry credentials, queries or cookies.
if grep -Eiq "set-cookie|authorization|bearer " "$out/after-toggle-text.txt"; then
  echo "::error::Error-screen details exposed a credential-like header."
  exit 1
fi
adb logcat -d -v threadtime -b crash > "$out/crash-buffer.txt" 2>&1 || true
# Only the app's own process counts: uiautomator itself can log "FATAL EXCEPTION: UiAutomation"
# (a test-tool binder error) while the app is healthy.
if grep -Eq "(Process: $pkg|Process $pkg .* has died)" "$out/crash-buffer.txt"; then
  echo "::error::App crashed while showing the error details."
  sed -n '1,60p' "$out/crash-buffer.txt"
  exit 1
fi
echo "Error screen verified: technical details toggle, report, Copy and Share are present."
