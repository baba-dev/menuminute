#!/usr/bin/env python3
"""Validate anonymous native soak telemetry; NEVER certify operational behavior."""
from __future__ import annotations
import csv
import json
import statistics
import sys
from pathlib import Path


def summarize(folder: Path) -> dict:
    metadata = json.loads((folder / "metadata.json").read_text(encoding="utf-8"))
    status = (folder / "status.txt").read_text(encoding="utf-8").strip()
    with (folder / "samples.csv").open(newline="", encoding="utf-8") as stream:
        rows = list(csv.DictReader(stream))
    required = {"elapsed_seconds", "app_pid", "total_pss_kib", "foreground"}
    if not rows or not required.issubset(rows[0]):
        raise ValueError("No complete telemetry samples")
    hours = int(metadata["required_hours"])
    interval = int(metadata["interval_seconds"])
    if not (1 <= hours <= 12 and 30 <= interval <= 300):
        raise ValueError("Invalid soak duration or interval")
    if metadata["role"] not in ("kitchen", "pos"):
        raise ValueError("Missing isolated role")
    if status != "complete":
        raise ValueError("Sampler ended incomplete")
    elapsed = [int(row["elapsed_seconds"]) for row in rows]
    pss = [int(row["total_pss_kib"]) for row in rows]
    ids = {row["app_pid"] for row in rows}
    if (
        any(n <= 0 for n in pss)
        or len(ids) != 1
        or not all(x < y for x, y in zip(elapsed, elapsed[1:]))
        or elapsed[0] > interval * 2
        or elapsed[-1] < hours * 3600 - interval * 2
        or any(b - a > interval * 3 for a, b in zip(elapsed, elapsed[1:]))
    ):
        raise ValueError("Process, memory or sample continuity violation")
    if hours < 8:
        raise ValueError("Short-run sampler telemetry cannot satisfy B7 endurance acceptance")
    width = max(1, min(20, len(pss) // 4))
    first = statistics.median(pss[:width])
    last = statistics.median(pss[-width:])
    return {
        "source_sha": metadata["source_sha"],
        "role": metadata["role"],
        "version_code": metadata["version_code"],
        "sample_count": len(rows),
        "observed_seconds": elapsed[-1] - elapsed[0],
        "pss_start_median_kib": round(first),
        "pss_end_median_kib": round(last),
        "pss_delta_percent": round((last - first) / max(first, 1) * 100, 1),
        "foreground_samples": sum(row["foreground"] == "true" for row in rows),
        "native_process_continuity": True,
        "telemetry_complete": True,
        "backend_consistency_verified": False,
        "anr_absence_verified": False,
        "financial_consistency_verified": False,
        "overall_b7_approval": False,
        "note": "This report is telemetry only; correlate backend SSE freshness, tickets, ANRs and ledger data manually.",
    }


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: soak-summary.py OUTPUT_DIR", file=sys.stderr)
        return 2
    folder = Path(sys.argv[1])
    try:
        report = summarize(folder)
    except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as error:
        print("Soak telemetry failed validation: " + str(error), file=sys.stderr)
        return 1
    destination = folder / "summary.json"
    destination.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    print("Native telemetry validated; independent operational acceptance remains required.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
