# MigrationReadiness Desk v2

MigrationReadiness Desk is a GenLayer-native review tool for moving a contract or application to GenVM v0.4. It is designed for the Studio v0.123 transition, where deployments and writes become fee-aware and old GenVM runners are retired.

## What is assessed

The owner submits a canonical evidence bundle containing a legacy address, source URL, migration-plan URL, public app URL, Studio Next target (chain ID `61997`), a named payable entrypoint, and a one-time nonce commitment.

The Intelligent Contract does not trust a caller-provided readiness result. Inside `genlayer.vm.run_nondet_unsafe`, the leader and validators independently:

1. render the submitted source, plan, and app;
2. use `genlayer.nondet.exec_prompt` to assess the evidence;
3. compare the decision, reason, v0.4 runner confirmation, payable-method confirmation, fee-path confirmation, and all snapshot commitments; and
4. persist a canonical receipt only when the consensus execution finalizes.

Incomplete or inaccessible evidence becomes `inconclusive`; a `ready` receipt requires every consequential safety flag.

## Live application

The static interface is in `docs/`. It uses pinned official `genlayer-js` 2.0.0 on Studio Next and estimates fees before the write.

The adapter requests a **full FINALIZED transaction receipt**, checks successful execution plus transaction hash, destination and sender, and decodes the `mrd_*` ID returned by that exact assessment using the official calldata codec. It then reads only `get_receipt(returned_id)` from `LATEST_FINAL`. It never selects the result through global `get_latest_receipt_id`, which can change when another wallet submits.

Before displaying a record, the adapter compares its entire manifest to a locally reconstructed expected manifest, including wallet owner, project, legacy address, three evidence URLs, target network/chain, runner, payable method and nonce. It recomputes the canonical SHA-256 manifest, assessment and receipt commitments. Missing transaction outputs or a different receipt fail closed instead of guessing or resending the write.

Changing the contract input invalidates the adapter and clears the previous result. `Use contract` records the selection and requires a new connection on the next assessment. The next fee estimate, write and finalized read all use the new address. Results from an old in-flight selection cannot appear under a new selection, and failed connections can be retried.

Live site: https://klopp78.github.io/migrationmanifestguard-genlayer/

## Run checks

```bash
npm test
```

The executable regression suite imports the production adapter core and the production page controller (mounted on the actual HTML using jsdom), with mocked wallet/RPC boundaries. It covers concurrent submissions, exact return-ID binding, every expected manifest field, finality and identity failures, commitment tampering, address switching with and without `Use contract`, and stale in-flight results. It uses the real GenLayer calldata codec. These are frontend behavioral tests, not claims of new on-chain execution or contract behavioral coverage; the older contract-marker checks remain separately labeled.

## Steward correction source map

- Transaction-specific finalized readback and expected-manifest verification: [`docs/receipt-binding.js`](docs/receipt-binding.js), `BoundMigrationAdapter.assess`, `receiptIdFromTransaction`, `verifyReceipt`.
- Selected-address adapter rebuilding and stale-result suppression: [`docs/desk-controller.js`](docs/desk-controller.js), `mountDesk`.
- Browser SDK wiring: [`docs/genlayer-adapter.js`](docs/genlayer-adapter.js), [`docs/app.js`](docs/app.js).
- Executable regression coverage: [`tests/receipt-binding.test.mjs`](tests/receipt-binding.test.mjs).
- Public CI: `.github/workflows/frontend-tests.yml`.

## Deployment

Deploy `contracts/migration_manifest_guard.py` to Studio Next. Set that address in the app, then use publicly reachable source, plan, and app URLs. The contract source, app source, and migration plan are all versioned in this repository.

The steward correction is frontend-only. It keeps the submitted contract address `0x5bA81556aE25758C0b6d81d438B980e666f0b446` and contract source unchanged; no new deployment is claimed or required for these two paths.
