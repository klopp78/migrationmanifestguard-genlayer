import { normalizeAddress } from './receipt-binding.js';

export function mountDesk({ document, storage, provider, createAdapter }) {
  const $ = id => document.getElementById(id);
  let adapter;
  let generation = 0;
  const selected = () => normalizeAddress($('contract').value);
  const clearSelection = () => {
    generation += 1;
    adapter = undefined;
    $('receipt').textContent = 'No finalized receipt for this selection.';
    $('details').textContent = 'Awaiting wallet connection.';
    $('status').textContent = '';
  };
  let saved;
  try { saved = storage.getItem('migrationDeskContract'); } catch { /* Storage may be disabled. */ }
  if (saved) {
    try { $('contract').value = normalizeAddress(saved); } catch { /* Keep deployed default. */ }
  }
  $('contract').addEventListener('input', clearSelection);
  $('useContract').onclick = () => {
    try {
      const value = selected();
      clearSelection();
      try { storage.setItem('migrationDeskContract', value); } catch { /* Optional preference. */ }
      $('network').textContent = 'Selected ' + value + '. Reconnect on the next assessment.';
    } catch (error) { $('network').textContent = error.message; }
  };
  $('nonce').value = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
  $('assess').onclick = async () => {
    const button = $('assess');
    if (button.disabled) return;
    button.disabled = true;
    const token = generation;
    let target;
    const current = () => token === generation && target === selected();
    try {
      target = selected();
      if (!adapter || adapter.address !== target || !adapter.account) {
        adapter = createAdapter(target, provider());
        const account = await adapter.connect();
        if (!current()) throw Error('Contract changed during connection. Assess the selected contract again.');
        $('network').textContent = 'Wallet ' + account + ' connected to Studio Next.';
      }
      const operation = adapter;
      const args = [$('project').value.trim(), $('legacy').value.trim(), $('source').value.trim(),
        $('plan').value.trim(), $('app').value.trim(), $('networkName').value,
        BigInt($('chain').value), $('payable').value.trim(), $('nonce').value.trim()];
      $('receipt').textContent = 'Awaiting finalized assessment for ' + target + '.';
      $('status').textContent = 'Estimating fees and verifying consensus finality...';
      const result = await operation.assess(args);
      if (!current()) return; // Never display an old selection's result under a new address.
      $('receipt').textContent = JSON.stringify(result, (_, v) => typeof v === 'bigint' ? v.toString() : v, 2);
      $('status').textContent = 'Finalized and verified ' + result.receipt_id;
    } catch (error) {
      if (token === generation) {
        adapter = undefined;
        $('receipt').textContent = 'No verified finalized receipt for this assessment.';
        $('status').textContent = error.message || 'Assessment failed.';
      }
    } finally { button.disabled = false; }
  };
}
