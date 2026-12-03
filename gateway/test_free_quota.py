import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from free_quota import reserve

class QuotaTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.db = str(Path(self.tmp.name) / "quota.sqlite")

    def test_concurrent_exhaustion(self):
        with ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: reserve(self.db, "synthetic", 0, 7), range(32)))
        self.assertEqual(sum(results), 7)
        self.assertFalse(reserve(self.db, "synthetic", 0, 7))

    def test_windows_and_providers(self):
        self.assertTrue(reserve(self.db, "a", 0, 1))
        self.assertFalse(reserve(self.db, "a", 0, 1))
        self.assertTrue(reserve(self.db, "b", 0, 1))
        self.assertTrue(reserve(self.db, "a", 60, 1))

    def test_invalid_limits(self):
        for limit in (None, True, 0, -1, 1.5):
            self.assertFalse(reserve(self.db, "a", 0, limit))
        self.assertFalse(reserve(self.db, "", 0, 1))
        self.assertFalse(reserve(self.db, "a", -1, 1))
        self.assertFalse(Path(self.db).exists())

if __name__ == "__main__":
    unittest.main()
