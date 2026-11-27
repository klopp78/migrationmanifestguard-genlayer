import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { abi } from 'genlayer-js';
import { JSDOM } from 'jsdom';
import { BoundMigrationAdapter, canonical, sha256, expectedManifest,
  receiptIdFromTransaction } from '../docs/receipt-binding.js';
import { mountDesk } from '../docs/desk-controller.js';

const OWNER = '0x' + '11'.repeat(20);
const A = '0x' + 'aa'.repeat(20);
const B = '0x' + 'bb'.repeat(20);
const HASH = n => '0x' + n.toString(16).padStart(64, '0');
const ID = n => 'mrd_' + n.toString(16).padStart(24, '0');
const args = (nonce = '1'.repeat(64)) => ['Migration Desk', A, 'https://example.com/source',
  'https://example.com/plan', 'https://example.com/app', 'studio-next', 61997n,
  'receive_migration_fee', nonce];

async function recordFor(id, manifest) {
  const manifest_hash = await sha256(canonical(manifest));
  const assessment = { manifest_hash, decision: 'inconclusive', reason_code: 'evidence_ambiguous' };
  assessment.assessment_hash = await sha256(canonical(assessment));
  const record = { schema: 'migration-readiness-desk.v2', receipt_id: id,
    manifest, manifest_hash, assessment, created_at: 1795790000, sequence: 1 };
  record.receipt_hash = await sha256(canonical(record));
  return record;
}

function harness(options = {}) {
  let count = 0;
  const records = new Map();
  const transactions = new Map();
  const calls = [];
  const provider = { request: async ({ method }) => {
    if (method === 'eth_chainId') return options.chainId || '0xf22d'; // 61997
    if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [options.owner || OWNER];
    throw Error('Unexpected provider method ' + method);
  } };
  const createClient = config => ({
    connect: async network => { assert.equal(network, 'studioDevnet'); },
    estimateTransactionFeesForWrite: async call => {
      calls.push({ type: 'estimate', call });
      return { distribution: { version: 2 }, feeValue: 123n };
    },
    writeContract: async call => {
      const n = ++count;
      calls.push({ type: 'write', call });
      const id = ID(n), hash = HASH(n);
      const manifest = expectedManifest(call.args, config.account);
      const record = await recordFor(id, manifest);
      records.set(id, record);
      const returned = options.returnId || id;
      const encoded = abi.calldata.encode(returned);
      const result = options.rawReturn
        ? Buffer.concat([Buffer.from([0]), Buffer.from(encoded)]).toString('base64')
        : { status: 'return', payload: { raw: Array.from(encoded) } };
      transactions.set(hash, { hash, statusName: 'FINALIZED',
        lifecycle: { state: 'finalized', outcome: 'accepted' },
        txExecutionResultName: 'FINISHED_WITH_RETURN',
        to_address: call.address, from_address: config.account,
        consensus_data: { leader_receipt: [{ result }] } });
      return hash;
    },
    waitForTransactionReceipt: async request => {
      assert.equal(request.waitUntil, 'finalized');
      assert.equal(request.fullTransaction, true);
      calls.push({ type: 'wait', hash: request.hash });
      // Let another submission complete before either final-state read.
      await new Promise(resolve => setTimeout(resolve, 5));
      const tx = structuredClone(transactions.get(request.hash));
      return options.mutateTx ? options.mutateTx(tx) : tx;
    },
    readContract: async call => {
      calls.push({ type: 'read', call });
      assert.equal(call.transactionHashVariant, 'LATEST_FINAL');
      assert.equal(call.functionName, 'get_receipt', 'Global latest read must never be used');
      let record = structuredClone(records.get(call.args[0]));
      if (options.mutateRecord) record = await options.mutateRecord(record, records);
      return JSON.stringify(record);
    },
  });
  const createAdapter = address => new BoundMigrationAdapter(address, provider, {
    createClient, chain: { id: 61997 }, finalVariant: 'LATEST_FINAL',
    decodeCalldata: bytes => abi.calldata.decode(bytes),
  });
  return { provider, records, calls, transactions, createAdapter };
}

test('concurrent submissions read their own transaction return IDs and manifests, never global latest', async () => {
  const h = harness();
  const adapter = h.createAdapter(A);
  await adapter.connect();
  const [one, two] = await Promise.all([adapter.assess(args()), adapter.assess(args('2'.repeat(64)))]);
  assert.notEqual(one.receipt_id, two.receipt_id);
  assert.equal(one.record.manifest.nonce_hash, '1'.repeat(64));
  assert.equal(two.record.manifest.nonce_hash, '2'.repeat(64));
  assert.equal(h.calls.filter(c => c.type === 'read').length, 2);
  assert.deepEqual(h.calls.filter(c => c.type === 'read').map(c => c.call.args[0]).sort(),
    [one.receipt_id, two.receipt_id].sort());
});

test('raw final leader return is decoded using official GenLayer calldata codec', async () => {
  const h = harness({ rawReturn: true });
  const adapter = h.createAdapter(A);
  await adapter.connect();
  assert.equal((await adapter.assess(args())).receipt_id, ID(1));
});

for (const [name, mutateTx] of Object.entries({
  accepted: tx => ({ ...tx, statusName: 'ACCEPTED' }),
  failedExecution: tx => ({ ...tx, txExecutionResultName: 'CONTRACT_ERROR' }),
  wrongTransaction: tx => ({ ...tx, hash: HASH(999) }),
  wrongContract: tx => ({ ...tx, to_address: B }),
  wrongOwner: tx => ({ ...tx, from_address: B }),
  missingReturn: tx => ({ ...tx, consensus_data: {} }),
})) {
  test('rejects ' + name + ' before displaying or reading a receipt', async () => {
    const h = harness({ mutateTx });
    const adapter = h.createAdapter(A);
    await adapter.connect();
    await assert.rejects(adapter.assess(args()));
    assert.equal(h.calls.filter(c => c.type === 'read').length, 0);
  });
}

for (const field of ['owner', 'project_name', 'legacy_contract', 'source_url',
  'migration_plan_url', 'application_url', 'target_network', 'target_chain_id',
  'expected_runner', 'payable_entrypoint', 'nonce_hash']) {
  test('rejects an otherwise valid receipt with another expected ' + field, async () => {
    const h = harness({ mutateRecord: async record => {
      const manifest = { ...record.manifest, [field]: field === 'target_chain_id' ? 61999 : 'changed' };
      return recordFor(record.receipt_id, manifest);
    } });
    const adapter = h.createAdapter(A);
    await adapter.connect();
    await assert.rejects(adapter.assess(args()), /submitted manifest/);
  });
}

test('rejects another concurrent receipt even if response arrives from the same contract', async () => {
  const h = harness({ mutateRecord: async (record, records) =>
    [...records.values()].find(r => r.receipt_id !== record.receipt_id) });
  const adapter = h.createAdapter(A);
  await adapter.connect();
  const results = await Promise.allSettled([adapter.assess(args()), adapter.assess(args('2'.repeat(64)))]);
  assert.ok(results.every(r => r.status === 'rejected'));
});

test('rejects tampered receipt and assessment commitments', async () => {
  for (const key of ['receipt_hash', 'assessment_hash']) {
    const h = harness({ mutateRecord: record => {
      if (key === 'receipt_hash') record.receipt_hash = '0'.repeat(64);
      else record.assessment.assessment_hash = '0'.repeat(64);
      return record;
    } });
    const adapter = h.createAdapter(A);
    await adapter.connect();
    await assert.rejects(adapter.assess(args()), /commitment mismatch/);
  }
});

test('wrong wallet network is rejected before writes', async () => {
  const h = harness({ chainId: '0xf22f' });
  await assert.rejects(h.createAdapter(A).connect(), /network changed/);
  assert.equal(h.calls.length, 0);
});

test('malformed result cannot fall back to a global latest ID', () => {
  for (const result of [{ status: 'rollback' }, 'AQ==', { status: 'return', payload: { raw: [0] } }]) {
    assert.throws(() => receiptIdFromTransaction({ consensus_data: { leader_receipt: [{ result }] } },
      bytes => abi.calldata.decode(bytes)));
  }
});

function dom() {
  const page = new JSDOM(readFileSync(new URL('../docs/index.html', import.meta.url), 'utf8'),
    { url: 'https://klopp78.github.io/migrationmanifestguard-genlayer/' });
  const doc = page.window.document;
  doc.getElementById('contract').value = A;
  doc.getElementById('legacy').value = A;
  return { page, doc, $: id => doc.getElementById(id) };
}

test('actual page controller rebuilds adapter after Use contract; next estimate/write/read use B', async () => {
  const { page, doc, $ } = dom();
  const h = harness();
  const instances = [];
  mountDesk({ document: doc, storage: page.window.localStorage, provider: () => h.provider,
    createAdapter: address => { instances.push(address); return h.createAdapter(address); } });
  await $('assess').onclick();
  assert.equal(JSON.parse($('receipt').textContent).address, A);
  $('contract').value = B;
  $('useContract').click();
  assert.match($('receipt').textContent, /No finalized/);
  await $('assess').onclick();
  assert.deepEqual(instances, [A, B]);
  assert.equal(JSON.parse($('receipt').textContent).address, B);
  for (const type of ['estimate', 'write', 'read']) {
    assert.equal(h.calls.filter(c => c.type === type).at(-1).call.address, B);
  }
  page.window.close();
});

test('address edited without Use contract still reconnects on next assessment', async () => {
  const { page, doc, $ } = dom();
  const h = harness();
  mountDesk({ document: doc, storage: page.window.localStorage, provider: () => h.provider,
    createAdapter: address => h.createAdapter(address) });
  await $('assess').onclick();
  $('contract').value = B;
  $('contract').dispatchEvent(new page.window.Event('input'));
  await $('assess').onclick();
  assert.equal(JSON.parse($('receipt').textContent).address, B);
  page.window.close();
});

test('old in-flight assessment cannot paint its result after address selection changes', async () => {
  const { page, doc, $ } = dom();
  let finish, began;
  const started = new Promise(resolve => { began = resolve; });
  mountDesk({ document: doc, storage: page.window.localStorage, provider: () => ({}),
    createAdapter: address => ({ address, connect: async () => OWNER,
      assess: async () => { began(); return new Promise(resolve => { finish = resolve; }); } }) });
  const pending = $('assess').onclick();
  await started;
  $('contract').value = B;
  $('useContract').click();
  finish({ address: A, receipt_id: ID(1), record: { old: true } });
  await pending;
  assert.match($('receipt').textContent, /No finalized/);
  assert.doesNotMatch($('receipt').textContent, /old/);
  page.window.close();
});

test('a rejected wallet connection can be retried on the same address', async () => {
  const { page, doc, $ } = dom();
  let created = 0;
  const h = harness();
  mountDesk({ document: doc, storage: page.window.localStorage, provider: () => h.provider,
    createAdapter: address => {
      if (++created === 1) return { address, connect: async () => { throw Error('User rejected connection'); } };
      return h.createAdapter(address);
    } });
  await $('assess').onclick();
  assert.match($('status').textContent, /rejected/);
  await $('assess').onclick();
  assert.equal(created, 2);
  assert.equal(JSON.parse($('receipt').textContent).address, A);
  page.window.close();
});
