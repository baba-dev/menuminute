#!/usr/bin/env bash
# Run on an explicitly selected isolated QA device/emulator with a synthetic KDS or POS open.
# No login, transaction, network mutation, screenshots, raw logs or customer data.
set -Eeuo pipefail
pkg=com.bababuilds.menuminute
: "${ANDROID_SERIAL:?Set ANDROID_SERIAL to your isolated QA device}"
hours="${SOAK_HOURS:-8}"
interval="${SOAK_INTERVAL_SECONDS:-60}"
out="${SOAK_OUTPUT_DIR:-android-soak-evidence}"
[[ "$hours" =~ ^[0-9]+$ && "$interval" =~ ^[0-9]+$ ]] || exit 2
(( hours >= 1 && hours <= 12 && interval >= 30 && interval <= 300 )) || exit 2
mkdir -p "$out"
adb_cmd() { timeout 25 adb -s "$ANDROID_SERIAL" "$@"; }
adb_cmd get-state | grep -qx device
initial_pid="$(adb_cmd shell pidof "$pkg" | tr -d '\r')"
[[ "$initial_pid" =~ ^[0-9]+$ ]] || { echo "Open the candidate app on the QA device first."; exit 2; }
printf 'elapsed_seconds,app_pid,total_pss_kib,total_rss_kib,foreground\n' > "$out/samples.csv"
start="$(date +%s)"
end=$((start + hours * 3600))
while (( $(date +%s) < end )); do
  pid="$(adb_cmd shell pidof "$pkg" | tr -d '\r')"
  [[ "$pid" == "$initial_pid" ]] || { echo "App process exited or changed"; exit 1; }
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
  sleep "$interval"
done
echo "Sampling complete. Review memory trend, CPU, foreground, actual tickets, ANRs and backend stream leases separately."
