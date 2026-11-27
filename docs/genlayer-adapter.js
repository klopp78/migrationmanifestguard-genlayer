import { createClient, abi } from 'https://esm.sh/genlayer-js@2.0.0?bundle';
import { studioDevnet } from 'https://esm.sh/genlayer-js@2.0.0/chains?bundle';
import { TransactionHashVariant } from 'https://esm.sh/genlayer-js@2.0.0/types?bundle';
import { BoundMigrationAdapter } from './receipt-binding.js';

export class MigrationDeskAdapter extends BoundMigrationAdapter {
  constructor(address, provider) {
    super(address, provider, {
      createClient, chain: studioDevnet, finalVariant: TransactionHashVariant.LATEST_FINAL,
      decodeCalldata: bytes => abi.calldata.decode(bytes),
    });
  }
}
