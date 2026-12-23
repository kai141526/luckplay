import assert from 'node:assert/strict';
import test from 'node:test';
import {
  filterEligibleChangeDestAccounts,
  formatMicroUSD,
  formatWireAmount,
  isCashoutEnabledForSite,
  validatePayoutAccountForm,
} from '../src/modules/cashout/cashoutUtils';
import type { PayoutAccountDTO, SiteBootstrap } from '../src/app/api';

test('formatWireAmount handles FIAT minor vs CRYPTO_USDT micro_usd cleanly without float drift', () => {
  assert.equal(formatWireAmount('CRYPTO_USDT', 'USD', 123_456_789, 2, '฿'), '123.45 USDT');
  assert.equal(formatWireAmount('FIAT', 'THB', 47500, 2, '฿'), '฿475.00');
  assert.equal(formatMicroUSD(25_500_000), '$25.50');
});

test('validatePayoutAccountForm enforces bank/TRC20/BEP20 boundaries', () => {
  const fiatCh = { channel_code: 'TH_BANK', rail: 'FIAT' as const, min_payout_minor: 10000, max_payout_minor: 0 };
  const trcCh = { channel_code: 'USDT_TRC20', rail: 'CRYPTO_USDT' as const, network: 'TRC20', min_payout_minor: 10000, max_payout_minor: 0 };
  const bepCh = { channel_code: 'USDT_BEP20', rail: 'CRYPTO_USDT' as const, network: 'BEP20', min_payout_minor: 10000, max_payout_minor: 0 };

  assert.equal(validatePayoutAccountForm(fiatCh, 'KBANK', '123-456-7890'), null);
  assert.notEqual(validatePayoutAccountForm(fiatCh, 'A', '1234567890'), null);
  assert.equal(validatePayoutAccountForm(trcCh, '', 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE'), null);
  assert.notEqual(validatePayoutAccountForm(trcCh, '', '0x1234567890abcdef1234567890abcdef12345678'), null);
  assert.equal(validatePayoutAccountForm(bepCh, '', '0x1234567890abcdef1234567890abcdef12345678'), null);
});

test('filterEligibleChangeDestAccounts restricts principal leg to same rail while allowing overflow cross-rail', () => {
  const accounts: PayoutAccountDTO[] = [
    { id: '1', site_code: 'TH', user_id: 'u', rail: 'FIAT', channel_code: 'TH_BANK', masked_label: 'KBANK ****1111', dest_hmac: 'h1', is_default: true, status: 'ACTIVE', created_at: '' },
    { id: '2', site_code: 'TH', user_id: 'u', rail: 'FIAT', channel_code: 'TH_PROMPTPAY', masked_label: 'PP ****2222', dest_hmac: 'h2', is_default: false, status: 'ACTIVE', created_at: '' },
    { id: '3', site_code: 'TH', user_id: 'u', rail: 'CRYPTO_USDT', channel_code: 'USDT_TRC20', network: 'TRC20', masked_label: 'TRC20 T***1', dest_hmac: 'h3', is_default: true, status: 'ACTIVE', created_at: '' },
  ];

  // Principal FIAT leg cannot switch to CRYPTO_USDT and excludes current account '1'
  const principalChoices = filterEligibleChangeDestAccounts(
    { rail: 'FIAT', principal_rail: 'FIAT', payout_account_id: '1' },
    accounts,
  );
  assert.deepEqual(principalChoices.map((a) => a.id), ['2']);

  // Overflow leg can switch to any active other account
  const overflowChoices = filterEligibleChangeDestAccounts(
    { rail: 'CRYPTO_USDT', principal_rail: 'OVERFLOW', payout_account_id: '3' },
    accounts,
  );
  assert.deepEqual(overflowChoices.map((a) => a.id), ['1', '2']);
});

test('isCashoutEnabledForSite enforces T0-6 unconfigured = closed', () => {
  const closed = { purposes_open: { CASHOUT: false }, cashout_channels: [] } as unknown as SiteBootstrap;
  assert.equal(isCashoutEnabledForSite(closed), false);
  const open = {
    purposes_open: { CASHOUT: true },
    cashout_channels: [{ channel_code: 'TH_BANK', rail: 'FIAT', min_payout_minor: 10000, max_payout_minor: 0 }],
  } as unknown as SiteBootstrap;
  assert.equal(isCashoutEnabledForSite(open), true);
});
