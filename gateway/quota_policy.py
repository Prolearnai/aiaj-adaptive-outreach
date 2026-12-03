"""Server-owned quota policy adapter; no providers enabled by default."""
from types import MappingProxyType
import time
from free_quota import reserve

class QuotaPolicy:
    def __init__(self, db, reviewed_limits=None, clock=time.time):
        self.db = db
        self.clock = clock
        self.limits = MappingProxyType(dict(reviewed_limits or {}))

    def permit(self, provider):
        """Only trusted startup configuration may supply limits or window lengths."""
        if not isinstance(provider, str):
            return False
        policy = self.limits.get(provider)
        if not isinstance(policy, tuple) or len(policy) != 2:
            return False
        seconds, limit = policy
        if type(seconds) is not int or seconds <= 0 or type(limit) is not int or limit <= 0:
            return False
        try:
            now = int(self.clock())
            if now < 0:
                return False
            return reserve(self.db, provider, now - now % seconds, limit)
        except Exception:
            return False
