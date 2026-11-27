import { MigrationDeskAdapter } from './genlayer-adapter.js';
import { mountDesk } from './desk-controller.js';

mountDesk({ document, storage: localStorage, provider: () => window.ethereum,
  createAdapter: (address, provider) => new MigrationDeskAdapter(address, provider) });
