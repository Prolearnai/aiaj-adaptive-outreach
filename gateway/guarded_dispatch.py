"""Server-owned provider dispatch boundary. No network implementation here."""
from types import MappingProxyType

class ProviderDenied(RuntimeError):
    pass

class GuardedDispatch:
    def __init__(self, policy, providers):
        self._policy = policy
        self._providers = MappingProxyType(dict(providers))

    def invoke(self, provider, payload):
        if not isinstance(provider, str):
            raise ProviderDenied("provider unavailable")
        callback = self._providers.get(provider)
        if not callable(callback):
            raise ProviderDenied("provider unavailable")
        try:
            permitted = self._policy.permit(provider) is True
        except Exception:
            permitted = False
        if not permitted:
            raise ProviderDenied("provider unavailable")
        return callback(payload)
