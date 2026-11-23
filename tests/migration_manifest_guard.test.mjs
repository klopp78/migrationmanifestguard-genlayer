import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../contracts/migration_manifest_guard.py', import.meta.url), 'utf8');

for (const marker of [
  'class MigrationReadinessDesk(genlayer.contract.Contract):',
  'genlayer.vm.run_nondet_unsafe(leader_fn, validator_fn)',
  'genlayer.nondet.web.render(url, mode="text")',
  'genlayer.nondet.exec_prompt(prompt',
  'source_snapshot_hash', 'plan_snapshot_hash', 'application_snapshot_hash',
  'snapshot_bundle_hash', 'assessment_hash', 'fee_path_verified',
]) assert.ok(source.includes(marker), `Missing ${marker}`);

assert.match(source, /def validator_fn\(leader_result\)[\s\S]+independently_reviewed/);
assert.match(source, /return all\(proposed\[key\] == independently_reviewed\[key\]/);
assert.match(source, /if decision == "ready" and \(not runner_ok or not payable_ok or not fee_ok\)/);
assert.match(source, /target_must_be_studio_next_61997/);

console.log('MigrationReadiness Desk v2 consensus checks passed.');
