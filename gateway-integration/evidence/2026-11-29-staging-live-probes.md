# Live staging probes — 2026-11-29 15:42 UTC

Fresh public GET probes (no credentials, no inference):

- Staging /health: successful response, version 0.4.0, liveness ok, inference_ready false, readiness not independently verified.
- Staging /v1/models: HTTP 401.
- Staging /mcp: HTTP 401 (GET only; authenticated JSON-RPC not tested).
- Railway /api/ping: status ok, origin timestamp 2026-11-29T15:42:52.962Z.
- Supabase management listing: staging deployment 9b00fbf4-0e18-4ce3-986d-1c2be68ba595 ACTIVE, production function remains version 5 (hosting revision).
- Railway management listing: deployment 8c6f32bd-2a29-4663-88d1-35598dd82fbe SUCCESS, image latest, rollback available.

No production changes or provider requests. These are point-in-time observations, not seven-day reliability evidence. Next: isolated credential provisioning and authenticated MCP discovery, then provider account eligibility and inference tests. No project migration yet.
