#!/usr/bin/env python3
"""Validate operator-supplied B8 evidence bookkeeping without making Play releases.

This does NOT verify evidence authenticity or publish any artifacts. Every
attestation must be backed by physical/vendor/Play Console evidence reviewed
outside CI; synthetic unit fixtures cannot be used as release evidence.
"""
from __future__ import annotations

import datetime as dt
import json
import re
import sys
from pathlib import Path

HEX40 = re.compile(r"^[a-f0-9]{40}$")
HEX64 = re.compile(r"^[a-f0-9]{64}$")
REQUIRED = {
    "play_signed_install": "play",
    "app_signing_assetlinks": "play",
    "android_10": "device",
    "android_13": "device",
    "android_15": "device",
    "android_16": "device",
    "tablet_rotation_accessibility": "device",
    "login_google_mfa_recovery": "device",
    "session_switch_revocation": "device",
    "camera_gallery_download": "device",
    "pos_lost_response_duplicate_guard": "backend",
    "kitchen_eight_hour_soak": "backend",
    "pos_eight_hour_soak": "backend",
    "backend_sse_anr_reconciliation": "backend",
    "classic_printer_58_80mm": "hardware",
    "usb_printer_58_80mm": "hardware",
    "interrupted_print_no_replay": "hardware",
    "b4_license_test_purchase": "play",
    "b4_pending_purchase_cancel": "play",
    "b4_renewal_and_restore": "play",
    "b4_refund_rtdn_revocation": "play",
    "webview_payment_policy": "policy",
    "privacy_data_safety": "policy",
    "account_deletion_live": "policy",
    "reviewer_access": "policy",
    "store_listing_content": "policy",
}
def validate(report: object) -> int:
    if not isinstance(report, dict):
        raise ValueError("Evidence must be a JSON object")
    for key in ("source_sha", "web_sha"):
        if not isinstance(report.get(key), str) or not HEX40.fullmatch(report[key]):
            raise ValueError("Invalid exact source SHA: " + key)
    if report["source_sha"] != report["web_sha"]:
        raise ValueError("Signed native source and deployed web SHA differ")
    if not isinstance(report.get("signed_aab_sha256"), str) or not HEX64.fullmatch(report["signed_aab_sha256"]):
        raise ValueError("Missing signed artifact SHA256")
    if type(report.get("signed_run_id")) is not int or report["signed_run_id"] <= 0:
        raise ValueError("Missing signed workflow run identity")
    if type(report.get("version_code")) is not int or report["version_code"] <= 0:
        raise ValueError("Missing Play versionCode")
    gates = report.get("gates")
    if not isinstance(gates, dict) or set(gates) != set(REQUIRED):
        raise ValueError("Evidence gate list missing, duplicated or unexpected")
    pending = []
    for name, kind in REQUIRED.items():
        item = gates[name]
        if not isinstance(item, dict):
            raise ValueError(name + " must be a review record")
        if item.get("status") != "passed":
            pending.append(name)
            continue
        if item.get("type") != kind:
            raise ValueError(name + ": wrong evidence type")
        if not isinstance(item.get("evidence_sha256"), str) or not HEX64.fullmatch(item["evidence_sha256"]):
            raise ValueError(name + ": missing independent evidence artifact digest")
        if not isinstance(item.get("operator_role"), str) or not re.fullmatch(r"[a-z][a-z0-9_-]{2,40}", item["operator_role"]):
            raise ValueError(name + ": missing accountable reviewer role")
        stamp = item.get("reviewed_at_utc")
        if not isinstance(stamp, str):
            raise ValueError(name + ": missing UTC review timestamp")
        try:
            parsed = dt.datetime.fromisoformat(stamp.replace("Z", "+00:00"))
        except ValueError as error:
            raise ValueError(name + ": invalid review timestamp") from error
        if parsed.tzinfo != dt.timezone.utc:
            raise ValueError(name + ": review timestamp must be UTC")
        if name in ("kitchen_eight_hour_soak", "pos_eight_hour_soak"):
            if type(item.get("observed_seconds")) is not int or item["observed_seconds"] < 28800:
                raise ValueError(name + ": at least 8h real uninterrupted observations are required")
    if pending:
        raise ValueError("Unverified B8 gate(s): " + ", ".join(pending))
    return len(REQUIRED)

def main() -> int:
    if len(sys.argv) != 3 or sys.argv[1] != "validate":
        print("Usage: b8-evidence.py validate <private-qa-report.json>", file=sys.stderr)
        return 2
    try:
        report = json.loads(Path(sys.argv[2]).read_text(encoding="utf-8"))
        count = validate(report)
    except (OSError, ValueError, TypeError, KeyError, json.JSONDecodeError) as error:
        print("B8_EVIDENCE_INCOMPLETE: " + str(error), file=sys.stderr)
        return 1
    print("B8_EVIDENCE_RECORD_COMPLETE gates=" + str(count) +
          " (human authentication, policy approval, and Play distribution are still required)")
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
