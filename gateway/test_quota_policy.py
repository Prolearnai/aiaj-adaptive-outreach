"""Offline regression coverage for trusted quota policy."""
import tempfile
import unittest
from pathlib import Path
from quota_policy import QuotaPolicy

class PolicyTests(unittest.TestCase):
    def test_default_deny(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertFalse(QuotaPolicy(str(Path(d)/"db")).permit("unknown"))

    def test_shared_budget_and_reset(self):
        with tempfile.TemporaryDirectory() as d:
            db = str(Path(d)/"db")
            now = [120]
            config = {"synthetic": (60, 2)}
            a = QuotaPolicy(db, config, lambda: now[0])
            b = QuotaPolicy(db, config, lambda: now[0])
            config["synthetic"] = (60, 999)
            self.assertTrue(a.permit("synthetic"))
            self.assertTrue(b.permit("synthetic"))
            self.assertFalse(a.permit("synthetic"))
            now[0] = 180
            self.assertTrue(b.permit("synthetic"))

    def test_storage_failure_denies(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertFalse(QuotaPolicy(d, {"synthetic": (60, 2)}, lambda: 120).permit("synthetic"))

    def test_invalid_policy_denies(self):
        with tempfile.TemporaryDirectory() as d:
            for value in [(0, 2), (60, True), (60, -1), [60, 2]]:
                self.assertFalse(QuotaPolicy(str(Path(d)/"db"), {"synthetic": value}).permit("synthetic"))

if __name__ == "__main__":
    unittest.main()
