import copy
import datetime as dt
import importlib.util
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("b8_evidence", ROOT / "scripts/android/b8-evidence.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def synthetic_fixture():
    # In-memory unit fixture ONLY, never actual QA evidence or a signed release.
    now = dt.datetime(2026, 12, 1, tzinfo=dt.timezone.utc).isoformat()
    gates = {
        key: {"status": "passed", "type": kind, "evidence_sha256": "b" * 64,
              "operator_role": "test_operator", "reviewed_at_utc": now,
              **({"observed_seconds": 28800} if "eight_hour" in key else {})}
        for key, kind in module.REQUIRED.items()
    }
    return {
        "source_sha": "a" * 40, "web_sha": "a" * 40,
        "signed_aab_sha256": "c" * 64, "signed_run_id": 1234,
        "version_code": 99, "gates": gates,
    }

class B8EvidenceTests(unittest.TestCase):
    def test_synthetic_fixture_validates_bookkeeping_only(self):
        self.assertEqual(module.validate(synthetic_fixture()), len(module.REQUIRED))

    def test_unmeasured_gates_fail_closed(self):
        x = synthetic_fixture()
        x["gates"]["b4_license_test_purchase"]["status"] = "pending"
        with self.assertRaisesRegex(ValueError, "Unverified B8"):
            module.validate(x)

    def test_rejects_cross_sha_and_8h_shortcuts(self):
        x = synthetic_fixture()
        x["web_sha"] = "d" * 40
        with self.assertRaisesRegex(ValueError, "differ"):
            module.validate(x)
        x = synthetic_fixture()
        x["gates"]["kitchen_eight_hour_soak"]["observed_seconds"] = 3600
        with self.assertRaisesRegex(ValueError, "at least 8h"):
            module.validate(x)

    def test_rejects_mislabeled_sources_and_unverifiable_artifacts(self):
        x = synthetic_fixture()
        x["gates"]["usb_printer_58_80mm"]["type"] = "ci"
        with self.assertRaisesRegex(ValueError, "wrong evidence"):
            module.validate(x)
        x = synthetic_fixture()
        x["gates"]["b4_license_test_purchase"]["evidence_sha256"] = ""
        with self.assertRaisesRegex(ValueError, "missing independent evidence"):
            module.validate(x)

    def test_rejects_missing_status_or_extra_approved_gates(self):
        x = synthetic_fixture()
        del x["gates"]["play_signed_install"]
        with self.assertRaisesRegex(ValueError, "gate list"):
            module.validate(x)
        x = synthetic_fixture()
        x["gates"]["imaginary_feature"] = {"status": "passed"}
        with self.assertRaisesRegex(ValueError, "gate list"):
            module.validate(x)

if __name__ == "__main__":
    unittest.main()
