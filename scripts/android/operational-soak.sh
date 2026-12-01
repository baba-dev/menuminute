#!/usr/bin/env bash
# Read-only B7 endurance telemetry on a deliberately selected, isolated QA device.
# No automated sign-in, test mutations, screenshots, tokens, raw app logs or customer data.
set -Eeuo pipefail
umask 077
pkg=com.bababuilds.menuminute
: "${ANDROID_SERIAL:?Set ANDROID_SERIAL to your isolated QA device}"
: "${SOAK_BUILD_SHA:?Set the exact 40-character candidate source SHA}"
: "${SOAK_ROLE:?Set SOAK_ROLE to kitchen or pos}"
: "${SOAK_QA_CONFIRM:?Set SOAK_QA_CONFIRM=isolated-qa to confirm safe test data}"
[[ "$SOAK_QA_CONFIRM" == "isolated-qa" && "$SOAK_ROLE" =~ ^(kitchen|pos)$ ]] || exit 2
[[ "$SOAK_BUILD_SHA" =~ ^[a-f0-9]{40}$ ]] || { echo "Invalid source SHA"; exit 2; }
[[ "$ANDROID_SERIAL" =~ ^[A-Za-z0-9_.:-]{1,120}$ ]] || { echo "Invalid device selector"; exit 2; }
hours="${SOAK_HOURS:-8}"
interval="${SOAK_INTERVAL_SECONDS:-60}"
out="${SOAK_OUTPUT_DIR:-android-soak-evidence}"
[[ "$hours" =~ ^[0-9]+$ && "$interval" =~ ^[0-9]+$ ]] || exit 2
(( hours >= 1 && hours <= 12 && interval >= 30 && interval <= 300 )) || exit 2
mkdir -p "$out"
[[ ! -e "$out/samples.csv" && ! -e "$out/metadata.json" ]] || {
  echo "Evidence output already exists; choose a new directory to avoid overwriting it"
  exit 2
}
adb_cmd() { timeout 25 adb -s "$ANDROID_SERIAL" "$@"; }
adb_cmd get-state | grep -qx device
initial_pid="$(adb_cmd shell pidof "$pkg" | tr -d '\r')"
[[ "$initial_pid" =~ ^[0-9]+$ ]] || { echo "Open the candidate app on the QA device first."; exit 2; }
# Record only public package metadata; never a user profile, device serial or credentials.
package_metadata="$(adb_cmd shell dumpsys package "$pkg" | tr -d '\r')"
version_code="$(sed -n 's/.*versionCode=\([0-9][0-9]*\).*/\1/p' <<< "$package_metadata" | head -n 1)"
[[ "$version_code" =~ ^[0-9]+$ ]] || { echo "Cannot verify installed package version"; exit 2; }
printf '{"source_sha":"%s","role":"%s","version_code":%s,"required_hours":%s,"interval_seconds":%s,"started_utc":"%s","scope":"telemetry-only"}\n' \
  "$SOAK_BUILD_SHA" "$SOAK_ROLE" "$version_code" "$hours" "$interval" "$(date -u +%FT%TZ)" > "$out/metadata.json"
printf 'elapsed_seconds,app_pid,total_pss_kib,total_rss_kib,foreground\n' > "$out/samples.csv"
printf 'incomplete\n' > "$out/status.txt"
start="$(date +%s)"
end=$((start + hours * 3600))
while (( $(date +%s) < end )); do
  pid="$(adb_cmd shell pidof "$pkg" | tr -d '\r')"
  [[ "$pid" == "$initial_pid" ]] || { echo "App process exited or changed. Evidence is incomplete."; exit 1; }
  mem="$(adb_cmd shell dumpsys meminfo "$pkg" | tr -d '\r')"
  pss="$(awk '/TOTAL PSS:/ {print $3; exit}' <<< "$mem")"
  rss="$(awk '/TOTAL PSS:/ {for(i=1;i<=NF;i++) if($i=="RSS:"){print $(i+1); exit}}' <<< "$mem")"
  [[ "$pss" =~ ^[0-9]+$ ]] || { echo "Unable to sample process memory"; exit 1; }
  if adb_cmd shell dumpsys activity activities | grep -E '(mResumedActivity|topResumedActivity)' | grep -Fq "$pkg"; then
    foreground=true
  else
    foreground=false
  fi
  elapsed=$(( $(date +%s) - start ))
  printf '%s,%s,%s,%s,%s\n' "$elapsed" "$pid" "$pss" "${rss:-}" "$foreground" >> "$out/samples.csv"
  adb_cmd shell dumpsys cpuinfo | grep -F "$pkg" | awk -v elapsed="$elapsed" '{print elapsed, $1}' >> "$out/cpu-samples.txt" || true
  remaining=$(( end - $(date +%s) ))
  if (( remaining > 0 )); then
    (( remaining < interval )) && sleep "$remaining" || sleep "$interval"
  fi
done
printf 'complete\n' > "$out/status.txt"
python3 "$(dirname "$0")/soak-summary.py" "$out"
echo "Telemetry complete. Review backend ticket freshness, ANRs, crash logs and ledger correctness separately."
