"""Offline tests for the provider authorization boundary."""
import unittest
import tempfile
from pathlib import Path
from guarded_dispatch import GuardedDispatch, ProviderDenied
from quota_policy import QuotaPolicy

class DispatchTests(unittest.TestCase):
    def test_exhaustion_never_invokes_provider(self):
        with tempfile.TemporaryDirectory() as d:
            calls = []
            policy = QuotaPolicy(str(Path(d)/"db"), {"synthetic": (60, 1)}, lambda: 120)
            dispatch = GuardedDispatch(policy, {"synthetic": lambda p: calls.append(p)})
            dispatch.invoke("synthetic", "first")
            with self.assertRaises(ProviderDenied):
                dispatch.invoke("synthetic", "second")
            self.assertEqual(calls, ["first"])

    def test_denial_and_policy_error(self):
        calls = []
        class Policy:
            def permit(self, provider):
                if provider == "error":
                    raise RuntimeError("synthetic")
                return 1
        dispatch = GuardedDispatch(Policy(), {p: calls.append for p in ("error", "truthy")})
        for p in ("error", "truthy", "unknown", None):
            with self.assertRaises(ProviderDenied):
                dispatch.invoke(p, "payload")
        self.assertEqual(calls, [])

    def test_registry_snapshot(self):
        class Policy:
            def permit(self, provider):
                return True
        registry = {"synthetic": lambda p: "original"}
        dispatch = GuardedDispatch(Policy(), registry)
        registry["synthetic"] = lambda p: "replacement"
        self.assertEqual(dispatch.invoke("synthetic", {}), "original")

if __name__ == "__main__":
    unittest.main()
