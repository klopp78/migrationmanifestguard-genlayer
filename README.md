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

The static interface is in `docs/`. It uses the official `genlayer-js` release candidate on Studio Next, estimates fees before the write, waits for finality, then reads `get_latest_receipt_id` and `get_receipt` from `LATEST_FINAL` state. That separates wallet submission from a finalized assessment.

## Run checks

```bash
npm test
```

## Deployment

Deploy `contracts/migration_manifest_guard.py` to Studio Next. Set that address in the app, then use publicly reachable source, plan, and app URLs. The contract source, app source, and migration plan are all versioned in this repository.
