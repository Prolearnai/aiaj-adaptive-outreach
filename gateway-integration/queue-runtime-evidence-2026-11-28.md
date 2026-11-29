# SQLite queue runtime evidence — 2026-11-28

Node v22.16.0, isolated temporary SQLite database, no network or provider credentials. Source and test retrieved through GitHub connector and manually materialized in local runtime (comments/blank lines omitted; not a byte-identical checkout). Queue source blob 189fefab580173363c2e355a8a5a7638cdd9db1c. Command: `node --test queue-store.test.mjs`.

```text
ok 1 - durable claims, isolation, renewal and recovery across connections
1..1
# tests 1
# suites 0
# pass 1
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 157.415374
```

Assertions covered duplicate requests, conflicting payloads, cross-project reads, exclusive sequential claims across two connections, invalid renewal identity/token, valid renewal, duplicate completion, database reopening, expired lease recovery and rejection of expired completion. This is not a simultaneous multi-process stress test or production-volume test. Node emitted experimental SQLite warning. Direct git checkout failed DNS resolution in isolated runtime. Railway deployment 8c6f32bd-2a29-4663-88d1-35598dd82fbe independently returned SUCCESS and canRollback=true; image remains latest. No production writes. Next: combined inference suite and worker heartbeat/cumulative deadline; repeat tests on exact checkout before deployment.
