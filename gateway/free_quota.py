"""Offline, fail-closed shared provider request budget. No network calls."""
import sqlite3
from contextlib import closing

def reserve(db, provider, window_start, limit):
    """Reserve one attempt atomically across projects; never refund failures.
    Caller must supply a reviewed provider-wide window and free-tier limit.
    Missing or invalid limits deny execution.
    """
    if not isinstance(provider, str) or not provider or type(window_start) is not int or window_start < 0 or type(limit) is not int or limit <= 0:
        return False
    with closing(sqlite3.connect(db, timeout=5)) as c:
        c.execute("BEGIN IMMEDIATE")
        c.execute("CREATE TABLE IF NOT EXISTS free_quota (provider TEXT, window_start INTEGER, used INTEGER NOT NULL, PRIMARY KEY(provider, window_start))")
        row = c.execute("SELECT used FROM free_quota WHERE provider=? AND window_start=?", (provider, window_start)).fetchone()
        if row and row[0] >= limit:
            c.rollback()
            return False
        c.execute("INSERT INTO free_quota VALUES (?,?,1) ON CONFLICT(provider,window_start) DO UPDATE SET used=used+1", (provider,window_start))
        c.commit()
        return True
