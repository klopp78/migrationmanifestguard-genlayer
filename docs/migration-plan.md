# MigrationReadiness Desk v2 plan

1. Preserve the previous contract address, source commitment, and state-export inventory.
2. Update the contract runner to the official GenVM v0.4 runner.
3. Replace legacy `salt_nonce` child-address code with `gl.contract.Salted(...)`.
4. Replace `__receive__` with a named payable entrypoint and document its authorization rule.
5. Move client reads and writes to `genlayer-js` 2.0 with Studio Next chain ID 61997.
6. Estimate transaction fees before every deploy and write; expose failures to the caller.
7. Deploy to Studio Next, wait for consensus finality, and re-read the generated receipt from final state.
8. Retain the old deployment, source evidence, and migration receipt for audit.

Frontend readback correction: decode the receipt ID from the successful FINALIZED assessment transaction, read that exact ID from LATEST_FINAL, compare the complete expected manifest and verify its SHA-256 plus assessment and receipt commitments. Never use a global latest ID to choose the assessment's record. Rebuild and reconnect the adapter when the contract selection changes; estimates, writes and reads must target the same selected address. Suppress any old selection's in-flight result. Production adapter/controller behavior is exercised by repository regression tests and public CI.

This plan is intentionally explicit about fee estimation, state retention, and consensus finality so validators can assess a concrete migration rather than a self-reported checklist.
