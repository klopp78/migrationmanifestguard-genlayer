import { createClient, isSuccessful } from 'https://esm.sh/genlayer-js@2.0.0-rc.3?bundle';
import { studioDevnet } from 'https://esm.sh/genlayer-js@2.0.0-rc.3/chains?bundle';
import { TransactionHashVariant } from 'https://esm.sh/genlayer-js@2.0.0-rc.3/types?bundle';

export class MigrationDeskAdapter {
  constructor(address, provider) {
    this.address = address;
    this.provider = provider;
    this.reader = createClient({ chain: studioDevnet });
  }

  async connect() {
    if (!this.provider) throw Error('A GenLayer-compatible wallet is required.');
    const accounts = await this.provider.request({ method: 'eth_requestAccounts' });
    this.account = accounts?.[0];
    if (!this.account) throw Error('No wallet account was selected.');
    this.writer = createClient({ chain: studioDevnet, account: this.account, provider: this.provider });
    await this.writer.connect('studioDevnet');
    return this.account;
  }

  async read(functionName, args = []) {
    return this.reader.readContract({
      address: this.address, functionName, args,
      transactionHashVariant: TransactionHashVariant.LATEST_FINAL,
    });
  }

  async assess(args) {
    if (!this.writer) throw Error('Connect a wallet first.');
    const call = { address: this.address, functionName: 'assess_migration', args };
    const quote = await this.writer.estimateTransactionFeesForWrite(call);
    const hash = await this.writer.writeContract({
      ...call, fees: { distribution: quote.distribution, feeValue: quote.feeValue },
    });
    const final = await this.writer.waitForFinalization({ hash });
    if (!isSuccessful(final)) throw Error('Consensus did not finalize successfully.');
    return { hash, quote: { feeValue: String(quote.feeValue), distribution: quote.distribution } };
  }
}
