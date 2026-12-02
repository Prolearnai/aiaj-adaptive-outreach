# Isolated PostgreSQL regression evidence — 2026-12-01 PT

Run: https://github.com/Prolearnai/aiaj-adaptive-outreach/actions/runs/46781787585
Job: 143121569351. Completed successfully. Job step 4 (Run isolated fixture regressions) succeeded. Logs inspected: 2026-12-02 00:47:16 UTC.

Seven psql invocations with ON_ERROR_STOP=1 under set -eu: queue-baseline-fixture.sql; dispatch-fence-candidate.sql; staging-queue-recovery-v2.sql; queue-recovery-regression.sql; queue-privilege-regression.sql; queue-worker-role-regression.sql; queue-missing-reference-regression.sql.

Explicit PASS notices: recovery, duplicate dispatch, expired and stale leases, revoked credentials, unknown dispatch quarantine; queue function privilege checks; populated worker claim, recovery, dispatch fencing and foreign credential quarantine; missing project and credential references.

Scope: disposable PostgreSQL fixture only. No production migration, provider inference, MCP runtime, live failover, or seven-day reliability established. Railway deployment 8c6f32bd-2a29-4663-88d1-35598dd82fbe remains SUCCESS using mutable latest image. Next gate: isolated endpoint deployment and authenticated synthetic tests, subject to free resource availability.
