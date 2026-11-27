const RUNNER = 'py-genlayer:kzybg95x1gn21dw72m7hyg0maaap04n4nx55j9yt6fkdqxtz6bz0';

export function normalizeAddress(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-f]{40}$/i.test(value.trim())) {
    throw Error('Enter a valid Studio Next contract address.');
  }
  return value.trim().toLowerCase();
}

export function canonical(value) {
  const sort = v => Array.isArray(v) ? v.map(sort) : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, sort(v[key])])) : v;
  return JSON.stringify(sort(value)).replace(/[\u007f-\uffff]/g, c =>
    `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

export async function sha256(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

export function expectedManifest(args, owner) {
  if (!Array.isArray(args) || args.length !== 9) throw Error('Expected nine migration arguments.');
  const clean = (s, min, max) => {
    if (typeof s !== 'string') throw Error('Manifest fields must be strings.');
    const v = s.trim().split(/\s+/u).join(' ');
    if (v.length < min || v.length > max) throw Error('Invalid manifest field length.');
    return v;
  };
  const url = s => {
    const v = typeof s === 'string' ? s.trim() : '';
    const parsed = new URL(v);
    if (!v.startsWith('https://') || v.length > 500 || /[\n\r\t]/.test(v) ||
        parsed.username || parsed.password || /[@:]/.test(v.slice(8).split('/')[0])) {
      throw Error('Invalid manifest HTTPS URL.');
    }
    // Preserve the contract's exact URL string instead of silently canonicalizing it.
    return v;
  };
  const nonce = typeof args[8] === 'string' ? args[8].trim().toLowerCase() : '';
  const payable = clean(args[7], 8, 80);
  if (!/^[a-z][a-z0-9_]*$/i.test(payable) || !/^[0-9a-f]{64}$/.test(nonce) ||
      args[5] !== 'studio-next' || BigInt(args[6]) !== 61997n) {
    throw Error('Invalid Studio Next target, payable method or nonce.');
  }
  return {
    schema: 'migration-readiness.v2', owner: normalizeAddress(owner),
    project_name: clean(args[0], 3, 100), legacy_contract: normalizeAddress(args[1]),
    source_url: url(args[2]), migration_plan_url: url(args[3]), application_url: url(args[4]),
    target_network: 'studio-next', target_chain_id: 61997, expected_runner: RUNNER,
    payable_entrypoint: payable, nonce_hash: nonce,
  };
}

export function assertFinalTransaction(tx, hash, address, owner) {
  if (tx?.statusName !== 'FINALIZED' || tx?.lifecycle?.state !== 'finalized' ||
      tx?.lifecycle?.outcome !== 'accepted' || tx?.txExecutionResultName !== 'FINISHED_WITH_RETURN') {
    throw Error('Assessment has not finalized with successful execution.');
  }
  if ((tx.hash || tx.txId || '').toLowerCase() !== hash.toLowerCase() ||
      normalizeAddress(tx.to_address || tx.recipient) !== normalizeAddress(address) ||
      normalizeAddress(tx.from_address || tx.sender) !== normalizeAddress(owner)) {
    throw Error('Finalized transaction identity does not match this assessment.');
  }
}

export function receiptIdFromTransaction(tx, decodeCalldata) {
  const leaders = tx.consensus_data?.leader_receipt;
  const result = Array.isArray(leaders) ? leaders.at(-1)?.result : undefined;
  let bytes;
  if (result?.status === 'return' && Array.isArray(result.payload?.raw)) {
    bytes = Uint8Array.from(result.payload.raw);
  } else if (typeof result === 'string') {
    const encoded = Uint8Array.from(atob(result), c => c.charCodeAt(0));
    if (encoded[0] !== 0) throw Error('Assessment did not return a receipt ID.');
    bytes = encoded.slice(1);
  } else {
    throw Error('Final transaction has no verifiable return value. Do not retry the write blindly.');
  }
  const id = decodeCalldata(bytes);
  if (typeof id !== 'string' || !/^mrd_[0-9a-f]{24}$/.test(id)) {
    throw Error('Invalid assessment receipt ID.');
  }
  return id;
}

export async function verifyReceipt(raw, id, expected) {
  const record = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const manifestHash = await sha256(canonical(expected));
  if (!record || record.schema !== 'migration-readiness-desk.v2' || record.receipt_id !== id ||
      canonical(record.manifest) !== canonical(expected) || record.manifest_hash !== manifestHash ||
      record.assessment?.manifest_hash !== manifestHash) {
    throw Error('Final receipt does not match the submitted manifest.');
  }
  const { receipt_hash: supplied, ...committed } = record;
  if (supplied !== await sha256(canonical(committed))) throw Error('Receipt commitment mismatch.');
  const { assessment_hash: assessmentHash, ...assessment } = record.assessment;
  if (assessmentHash !== await sha256(canonical(assessment))) throw Error('Assessment commitment mismatch.');
  return record;
}

export class BoundMigrationAdapter {
  constructor(address, provider, { createClient, chain, finalVariant, decodeCalldata }) {
    this.address = normalizeAddress(address);
    this.provider = provider;
    this.createClient = createClient;
    this.chain = chain;
    this.finalVariant = finalVariant;
    this.decodeCalldata = decodeCalldata;
    this.reader = createClient({ chain });
  }

  async connect() {
    if (!this.provider) throw Error('A GenLayer-compatible wallet is required.');
    const accounts = await this.provider.request({ method: 'eth_requestAccounts' });
    const account = normalizeAddress(accounts?.[0]);
    const writer = this.createClient({ chain: this.chain, account, provider: this.provider });
    await writer.connect('studioDevnet');
    await this.checkWallet(account);
    this.account = account;
    this.writer = writer;
    return account;
  }

  async checkWallet(expectedAccount) {
    const accounts = await this.provider.request({ method: 'eth_accounts' });
    const chain = await this.provider.request({ method: 'eth_chainId' });
    if (normalizeAddress(accounts?.[0]) !== expectedAccount || BigInt(chain) !== 61997n) {
      throw Error('Wallet account or network changed. Reconnect to Studio Next.');
    }
  }

  async read(functionName, args = []) {
    return this.reader.readContract({ address: this.address, functionName, args,
      transactionHashVariant: this.finalVariant });
  }

  async assess(args) {
    if (!this.writer) throw Error('Connect a wallet first.');
    const account = this.account;
    const submittedArgs = [...args];
    const expected = expectedManifest(submittedArgs, account);
    const writer = this.writer;
    const address = this.address;
    await this.checkWallet(account);
    const call = { address, functionName: 'assess_migration', args: submittedArgs };
    const quote = await writer.estimateTransactionFeesForWrite(call);
    await this.checkWallet(account);
    const hash = await writer.writeContract({ ...call,
      fees: { distribution: quote.distribution, feeValue: quote.feeValue } });
    const final = await writer.waitForTransactionReceipt({ hash, waitUntil: 'finalized',
      fullTransaction: true, retries: 180, interval: 3000 });
    assertFinalTransaction(final, hash, address, account);
    const receiptId = receiptIdFromTransaction(final, this.decodeCalldata);
    const raw = await this.read('get_receipt', [receiptId]);
    const record = await verifyReceipt(raw, receiptId, expected);
    return { hash, address, receipt_id: receiptId, record,
      quote: { feeValue: String(quote.feeValue), distribution: quote.distribution } };
  }
}
