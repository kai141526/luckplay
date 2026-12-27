import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { webApi, type PayoutAccountDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { isAuthRequiredError, notifyFriendlyError, toFriendlyErrorMessage } from '../../shared/errorHandler';
import { appMessage } from '../../shared/message';
import { validatePayoutAccountForm } from './cashoutUtils';

interface PayoutAccountsModalProps {
  open: boolean;
  onClose: () => void;
  onChanged?: (accounts: PayoutAccountDTO[]) => void;
}

export function PayoutAccountsModal({ open, onClose, onChanged }: PayoutAccountsModalProps) {
  const { bootstrap, locale } = useApp();
  const channels = bootstrap?.cashout_channels ?? [];

  const [accounts, setAccounts] = useState<PayoutAccountDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [channelCode, setChannelCode] = useState('');
  const [bankCode, setBankCode] = useState('KBANK');
  const [accountTarget, setAccountTarget] = useState('');
  const [setDefault, setSetDefault] = useState(true);

  const selectedChannel = channels.find((c) => c.channel_code === channelCode) ?? channels[0];

  const loadAccounts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await webApi.listPayoutAccounts();
      const list = res.items ?? [];
      setAccounts(list);
      onChanged?.(list);
    } catch (err) {
      if (!isAuthRequiredError(err)) {
        setError(toFriendlyErrorMessage(err, locale));
      }
    } finally {
      setLoading(false);
    }
  }, [locale, onChanged]);

  useEffect(() => {
    if (open) {
      if (!channelCode && channels.length > 0) {
        setChannelCode(channels[0].channel_code);
      }
      void loadAccounts();
    }
  }, [open, channels, channelCode, loadAccounts]);

  if (!open) return null;

  const handleBind = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const vErr = validatePayoutAccountForm(selectedChannel, bankCode, accountTarget);
    if (vErr) {
      setError(vErr);
      return;
    }
    if (!selectedChannel) return;
    setSubmitting(true);
    try {
      await webApi.bindPayoutAccount({
        rail: selectedChannel.rail,
        channel_code: selectedChannel.channel_code,
        bank_code: selectedChannel.rail === 'FIAT' ? bankCode.trim().toUpperCase() : undefined,
        network: selectedChannel.rail === 'CRYPTO_USDT' ? selectedChannel.network : undefined,
        account_target: accountTarget.trim(),
        set_default: setDefault,
      });
      setAccountTarget('');
      const okMsg = t(locale, 'cashout.accountBoundOk');
      setNotice(okMsg);
      appMessage.success(okMsg);
      await loadAccounts();
    } catch (err) {
      const msg = notifyFriendlyError(err, locale);
      if (msg) setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSetDefault = async (id: string) => {
    setError(null);
    try {
      await webApi.setDefaultPayoutAccount(id);
      await loadAccounts();
    } catch (err) {
      const msg = notifyFriendlyError(err, locale);
      if (msg) setError(msg);
    }
  };

  const handleDisable = async (id: string) => {
    setError(null);
    try {
      await webApi.disablePayoutAccount(id);
      const okMsg = t(locale, 'cashout.accountDisabledOk');
      setNotice(okMsg);
      appMessage.success(okMsg);
      await loadAccounts();
    } catch (err) {
      const msg = notifyFriendlyError(err, locale);
      if (msg) setError(msg);
    }
  };

  return (
    <div
      className="lp-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, 'cashout.accountsTitle')}
      onClick={() => !submitting && onClose()}
    >
      <div
        className="lp-modal-card"
        style={{ maxWidth: 640, width: '95%' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lp-modal-head">
          <div>
            <h3>{t(locale, 'cashout.accountsTitle')}</h3>
            <p className="lp-muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
              {t(locale, 'cashout.accountsSubtitle')}
            </p>
          </div>
          <button type="button" className="lp-btn lp-btn-secondary lp-btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>

        {notice && <div className="lp-banner is-ok">{notice}</div>}
        {error && <div className="lp-banner is-err">{error}</div>}

        <div style={{ marginTop: 12 }}>
          <strong style={{ fontSize: 13 }}>{t(locale, 'cashout.boundAccountsLabel')}</strong>
          {loading ? (
            <p className="lp-muted">Loading...</p>
          ) : accounts.length === 0 ? (
            <p className="lp-muted" style={{ fontSize: 13, marginTop: 6 }}>
              {t(locale, 'cashout.noAccountsYet')}
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="lp-card"
                  style={{
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <strong>{acc.masked_label}</strong>
                      <span className="lp-micro-tag">{acc.channel_code}</span>
                      <span className="lp-micro-tag">{acc.rail}</span>
                      {acc.is_default && <span className="lp-pill-ok">{t(locale, 'cashout.defaultBadge')}</span>}
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {!acc.is_default && (
                      <button
                        type="button"
                        className="lp-btn lp-btn-secondary lp-btn-sm"
                        onClick={() => void handleSetDefault(acc.id)}
                      >
                        {t(locale, 'cashout.setDefaultBtn')}
                      </button>
                    )}
                    <button
                      type="button"
                      className="lp-btn lp-btn-secondary lp-btn-sm"
                      onClick={() => void handleDisable(acc.id)}
                    >
                      {t(locale, 'cashout.unbindBtn')}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <form onSubmit={(e) => void handleBind(e)} style={{ marginTop: 16, borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
          <strong style={{ fontSize: 13 }}>{t(locale, 'cashout.addAccountTitle')}</strong>
          {channels.length === 0 ? (
            <p className="lp-muted" style={{ marginTop: 8 }}>
              {t(locale, 'cashout.siteClosedHint')}
            </p>
          ) : (
            <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
              <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                <span>
                  {t(locale, 'cashout.channelLabel')}
                  <span className="lp-req">*</span>
                </span>
                <select
                  className="lp-select"
                  value={selectedChannel?.channel_code ?? ''}
                  onChange={(e) => setChannelCode(e.target.value)}
                  required
                >
                  {channels.map((c) => (
                    <option key={c.channel_code} value={c.channel_code}>
                      {c.channel_code} ({c.rail}{c.network ? ` · ${c.network}` : ''})
                    </option>
                  ))}
                </select>
              </label>

              {selectedChannel?.rail === 'FIAT' && (
                <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                  <span>{t(locale, 'cashout.bankCodeLabel')}</span>
                  <input
                    className="lp-input"
                    value={bankCode}
                    onChange={(e) => setBankCode(e.target.value)}
                    placeholder="KBANK / SCB / PROMPTPAY"
                    required
                  />
                </label>
              )}

              <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
                <span>
                  {selectedChannel?.rail === 'CRYPTO_USDT'
                    ? t(locale, 'cashout.usdtAddressLabel')
                    : t(locale, 'cashout.bankAccountLabel')}
                </span>
                <input
                  className="lp-input mono"
                  value={accountTarget}
                  onChange={(e) => setAccountTarget(e.target.value)}
                  placeholder={
                    selectedChannel?.network === 'TRC20'
                      ? 'T...'
                      : selectedChannel?.network === 'BEP20'
                        ? '0x...'
                        : '1234567890'
                  }
                  required
                />
              </label>

              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input type="checkbox" checked={setDefault} onChange={(e) => setSetDefault(e.target.checked)} />
                <span>{t(locale, 'cashout.setDefaultCheck')}</span>
              </label>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="lp-btn lp-btn-secondary" onClick={onClose}>
                  {t(locale, 'vault.cancelBtn')}
                </button>
                <button type="submit" className="lp-btn lp-btn-primary" disabled={submitting}>
                  {submitting ? '...' : t(locale, 'cashout.bindSubmitBtn')}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
