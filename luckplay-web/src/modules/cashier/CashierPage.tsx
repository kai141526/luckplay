import { LpSelect } from '../../shared/LpSelect';
import { UnlockHint } from '../invite/OfferHints';
import { effectiveStatus } from './effectiveStatus';
import React, { useEffect, useState } from 'react';
import {
  ApiError,
  formatMinorAmount,
  generateNonce,
  parseMajorToMinor,
  webApi,
  type PublicTopupChannel,
  type TopupQuoteResultDTO,
  type UserVoucherDTO,
} from '../../app/api';
import { serverNowMs } from '../../app/serverClock';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { isAuthRequiredError, toFriendlyErrorMessage } from '../../shared/errorHandler';
import { appMessage } from '../../shared/message';

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.floor(msRemaining / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function statusBadgeClass(status: string): string {
  if (status === 'SETTLED') return 'lp-badge lp-badge-ok';
  if (status === 'FAILED' || status === 'AMOUNT_MISMATCH_HOLD') return 'lp-badge lp-badge-err';
  return 'lp-badge lp-badge-warn';
}

export function CashierPage() {
  const {
    bootstrap,
    locale,
    user,
    wallet,
    topups,
    topupNextCursor,
    activeCashierAttempt,
    setActiveCashierAttempt,
    accountEpoch,
    openAuthModal,
    refreshWalletAndTopups,
    loadMoreTopups,
  } = useApp();

  const channels: PublicTopupChannel[] = bootstrap?.topup_channels ?? [];
  const topupOpen = Boolean(bootstrap?.purposes_open?.TOPUP) && channels.length > 0;

  const [selectedCode, setSelectedCode] = useState<string>('');
  const [amountInput, setAmountInput] = useState<string>('');
  const [topupVouchers, setTopupVouchers] = useState<UserVoucherDTO[]>([]);
  const [selectedVoucherId, setSelectedVoucherId] = useState<string>('');
  const [quotePreview, setQuotePreview] = useState<TopupQuoteResultDTO | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => serverNowMs());

  // Wipe cashier draft immediately on account switch / logout (zero residue)
  useEffect(() => {
    setAmountInput('');
    setSelectedVoucherId('');
    setQuotePreview(null);
    setErrorMsg(null);
    setSubmitting(false);
  }, [accountEpoch]);

  useEffect(() => {
    if (!user) {
      setTopupVouchers([]);
      return;
    }
    webApi
      .listMyVouchers({ apply_domain: 'TOPUP', status: 'AVAILABLE', limit: 30 })
      .then((res) => setTopupVouchers(res.items ?? []))
      .catch(() => setTopupVouchers([]));
  }, [user, accountEpoch]);

  // Select first real server-enabled channel whenever channels update
  useEffect(() => {
    if (channels.length === 0) {
      setSelectedCode('');
      return;
    }
    if (!channels.some((c) => c.channel_code === selectedCode)) {
      setSelectedCode(channels[0].channel_code);
    }
  }, [channels, selectedCode]);

  // Server-anchored 15m countdown ticker for Step 2
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(serverNowMs()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const selectedChannel = channels.find((c) => c.channel_code === selectedCode) ?? null;
  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';
  const currency = bootstrap?.currency ?? 'THB';

  // Live Best-Of top-up quote preview (debounced)
  useEffect(() => {
    if (!user || !topupOpen || !selectedChannel) {
      setQuotePreview(null);
      return;
    }
    const minor = parseMajorToMinor(amountInput, decimals);
    if (minor === null || minor < selectedChannel.min_credit_minor || minor > selectedChannel.max_credit_minor) {
      setQuotePreview(null);
      return;
    }
    // An open cashier may outlive a campaign or an operator's switch change.
    setQuotePreview(null);
    let sequence = 0;
    const refresh = async () => {
      if (document.hidden) return;
      const id = ++sequence;
      const quote = await webApi.quoteTopup(selectedChannel.channel_code, minor, selectedVoucherId || undefined).catch(() => null);
      if (id === sequence) setQuotePreview(quote);
    };
    const timer = window.setTimeout(refresh, 250);
    const poll = window.setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    return () => {
      ++sequence;
      window.removeEventListener('focus', refresh);
      window.clearInterval(poll);
      window.clearTimeout(timer);
    };
  }, [user, topupOpen, selectedChannel, amountInput, decimals, selectedVoucherId]);

  const mapError = (err: unknown): string => {
    if (err instanceof ApiError) {
      const key = `err.${err.code}`;
      const localized = t(locale, key);
      if (localized && localized !== key) return localized;
    }
    return toFriendlyErrorMessage(err, locale);
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !topupOpen || !selectedChannel) return;

    const minor = parseMajorToMinor(amountInput, decimals);
    if (minor === null || minor < selectedChannel.min_credit_minor || minor > selectedChannel.max_credit_minor) {
      const msg = t(locale, 'err.invalidAmount');
      appMessage.warning(msg);
      setErrorMsg(msg);
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const att = await webApi.createTopup(
        selectedChannel.channel_code,
        minor,
        `topup-${generateNonce()}`,
        selectedVoucherId || undefined,
      );
      setActiveCashierAttempt(att);
      setNowMs(serverNowMs());
      await refreshWalletAndTopups();
    } catch (err) {
      if (isAuthRequiredError(err)) return;
      const msg = mapError(err);
      appMessage.error(msg);
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setErrorMsg(null);
    try {
      await refreshWalletAndTopups();
    } catch (err) {
      setErrorMsg(mapError(err));
    } finally {
      setRefreshing(false);
    }
  };

  const handleLoadMore = async () => {
    if (loadingMore || !topupNextCursor) return;
    setLoadingMore(true);
    try {
      await loadMoreTopups();
    } catch (err) {
      setErrorMsg(mapError(err));
    } finally {
      setLoadingMore(false);
    }
  };

  if (!user) {
    return (
      <section className="lp-card" style={{ maxWidth: 640, margin: '0 auto', textAlign: 'center' }}>
        <h1 style={{ marginTop: 0 }}>{t(locale, 'cashier.title')}</h1>
        <p style={{ color: 'var(--ink-muted)' }}>{t(locale, 'cashier.signInRequired')}</p>
        <button type="button" className="lp-btn-primary" onClick={openAuthModal}>
          {t(locale, 'auth.signIn')}
        </button>
      </section>
    );
  }

  const activeExpiresMs = activeCashierAttempt ? Date.parse(activeCashierAttempt.pay_expires_at) : 0;
  const activeRemainingMs = activeExpiresMs - nowMs;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
      <section className="lp-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ margin: '0 0 4px', fontSize: 24 }}>{t(locale, 'cashier.title')}</h1>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-muted)' }}>{t(locale, 'cashier.subtitle')}</p>
          </div>
          {wallet && (
            <div style={{ textAlign: 'right' }}>
              <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{t(locale, 'wallet.balance')}</div>
              <div className="num" style={{ fontSize: 22, fontWeight: 700 }}>
                {formatMinorAmount(wallet.playable_balance_minor, wallet.display_decimals, wallet.display_symbol, wallet.currency)}
              </div>
              <div style={{ fontSize: 12, color: wallet.first_deposit_completed ? 'var(--ok-ink)' : 'var(--warn-ink)' }}>
                {wallet.first_deposit_completed ? t(locale, 'wallet.firstDepositDone') : <UnlockHint />}
              </div>
            </div>
          )}
        </div>

        {errorMsg && (
          <div className="lp-banner-err" style={{ marginTop: 16 }}>
            {errorMsg}
          </div>
        )}

        {/* Deep-link & unconfigured=closed hard block (ZERO fake default channels/limits!) */}
        {!topupOpen ? (
          <div className="lp-banner-warn" style={{ marginTop: 18 }}>
            <strong>{t(locale, 'cashier.closedTitle')}</strong>
            <div style={{ marginTop: 4 }}>{t(locale, 'cashier.closedDesc')}</div>
          </div>
        ) : !activeCashierAttempt ? (
          <form onSubmit={handleCreateOrder} style={{ marginTop: 20 }}>
            <div style={{ fontWeight: 700, marginBottom: 12 }}>{t(locale, 'cashier.step1')}</div>

            <div className="lp-channel-grid">
              {channels.map((ch) => {
                const isSelected = ch.channel_code === selectedCode;
                const minText = formatMinorAmount(ch.min_credit_minor, decimals, symbol, currency);
                const maxText = formatMinorAmount(ch.max_credit_minor, decimals, symbol, currency);
                return (
                  <button
                    key={ch.channel_code}
                    type="button"
                    className={`lp-channel-card ${isSelected ? 'selected' : ''}`}
                    onClick={() => setSelectedCode(ch.channel_code)}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong className="mono">{ch.channel_code}</strong>
                      <span className="lp-badge lp-badge-ok">
                        {ch.rail === 'CRYPTO_USDT' ? t(locale, 'cashier.railUsdt') : t(locale, 'cashier.railFiat')}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                      {t(locale, 'cashier.limits', { min: minText, max: maxText })}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="lp-field" style={{ maxWidth: 360 }}>
              <label htmlFor="lp-topup-amount">{t(locale, 'cashier.amountLabel', { currency })}</label>
              <input
                id="lp-topup-amount"
                className="lp-input num"
                type="text"
                inputMode="decimal"
                required
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder={t(locale, 'cashier.amountPlaceholder')}
                disabled={submitting}
              />
            </div>

            {topupVouchers.length > 0 && (
              <div className="lp-field" style={{ maxWidth: 420 }}>
                <label htmlFor="lp-topup-voucher">{t(locale, 'cashier.voucherLabel')}</label>
                <LpSelect
                  id="lp-topup-voucher"
                  className="lp-select"
                  style={{ width: '100%' }}
                  value={selectedVoucherId}
                  onChange={(e) => setSelectedVoucherId(e.target.value)}
                  disabled={submitting}
                >
                  <option value="">{t(locale, 'cashier.voucherNone')}</option>
                  {topupVouchers.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.title} ({v.voucher_no})
                    </option>
                  ))}
                </LpSelect>
              </div>
            )}

            {quotePreview && (quotePreview.benefit.bonus_minor > 0 || quotePreview.benefit.shipping_vouchers > 0) && (
              <div
                style={{
                  marginBottom: 14,
                  padding: '10px 14px',
                  borderRadius: 12,
                  border: '1px solid rgba(212, 175, 55, 0.45)',
                  background: 'rgba(212, 175, 55, 0.08)',
                  fontSize: 13,
                }}
              >
                {quotePreview.benefit.bonus_minor > 0 && (
                  <div style={{ fontWeight: 700, color: 'var(--ok-ink)' }}>
                    {t(locale, 'cashier.bestOfPreview', {
                      source: quotePreview.benefit.winning_source === 'INVITEE_FIRST_DEPOSIT' ? t(locale,'invite.giftTitle') : quotePreview.benefit.winning_label || quotePreview.benefit.winning_source,
                      amount: formatMinorAmount(quotePreview.benefit.bonus_minor, decimals, symbol, currency),
                    })}
                  </div>
                )}
                {quotePreview.benefit.shipping_vouchers > 0 && (
                  <div style={{ fontWeight: 600, marginTop: 2 }}>
                    {t(locale, 'cashier.bestOfShipVouchers', { count: String(quotePreview.benefit.shipping_vouchers) })}
                  </div>
                )}
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 4 }}>
                  {t(locale, 'cashier.bestOfRuleNote')}
                </div>
              </div>
            )}

            <button type="submit" className="lp-btn-primary" disabled={submitting || !selectedChannel}>
              {submitting ? t(locale, 'cashier.creating') : t(locale, 'cashier.createOrder')}
            </button>
          </form>
        ) : (
          <div style={{ marginTop: 20, padding: 18, borderRadius: 14, background: 'var(--bg-tile)', border: '1px solid var(--border-strong)' }}>
            <div style={{ fontWeight: 700, marginBottom: 12 }}>{t(locale, 'cashier.step2')}</div>

            <div className="lp-grid-2" style={{ gap: 12, marginBottom: 14 }}>
              <div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{t(locale, 'cashier.orderNo')}</div>
                <div className="mono" style={{ fontWeight: 700 }}>{activeCashierAttempt.attempt_no}</div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{t(locale, 'cashier.creditAmount')}</div>
                <div className="num" style={{ fontWeight: 700 }}>
                  {formatMinorAmount(activeCashierAttempt.credit_amount_minor, decimals, symbol, activeCashierAttempt.credit_currency)}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{t(locale, 'cashier.payAmount')}</div>
                <div className="num" style={{ fontWeight: 700 }}>
                  {formatMinorAmount(
                    activeCashierAttempt.wire_amount_minor,
                    activeCashierAttempt.wire_currency === 'USD' ? 2 : decimals,
                    activeCashierAttempt.wire_currency === 'USD' ? '$' : symbol,
                    activeCashierAttempt.wire_currency,
                  )}
                </div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{t(locale, 'cashier.colStatus')}</div>
                <div>
                  <span className={statusBadgeClass(effectiveStatus(activeCashierAttempt, nowMs))}>
                    {t(locale, `status.${effectiveStatus(activeCashierAttempt, nowMs)}`) || effectiveStatus(activeCashierAttempt, nowMs)}
                  </span>
                </div>
              </div>
            </div>

            {['INITIATED', 'PENDING_PAY', 'EXPIRED'].includes(activeCashierAttempt.status) && <div className={activeRemainingMs > 0 ? 'lp-banner-ok' : 'lp-banner-warn'} style={{ marginBottom: 14 }}>
              {activeRemainingMs > 0
                ? t(locale, 'cashier.expiresIn', { time: formatCountdown(activeRemainingMs) })
                : t(locale, 'cashier.expired')}
            </div>}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
              {activeRemainingMs > 0 && activeCashierAttempt.status === 'PENDING_PAY' && activeCashierAttempt.cashier_url && (
                <a
                  href={activeCashierAttempt.cashier_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="lp-btn-primary"
                >
                  {t(locale, 'cashier.openMockCashier')}
                </a>
              )}
              <button type="button" className="lp-btn-secondary" onClick={handleRefresh} disabled={refreshing}>
                {t(locale, 'cashier.refreshBalance')}
              </button>
              <button
                type="button"
                className="lp-btn-secondary"
                onClick={() => {
                  setActiveCashierAttempt(null);
                  setAmountInput('');
                }}
              >
                {t(locale, 'cashier.newOrder')}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Cursor-paginated top-up history (0 OFFSET) */}
      <section className="lp-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>{t(locale, 'cashier.historyTitle')}</h2>
          <button type="button" className="lp-btn-secondary" style={{ height: 34, fontSize: 13 }} onClick={handleRefresh} disabled={refreshing}>
            {t(locale, 'cashier.refreshBalance')}
          </button>
        </div>

        {topups.length === 0 ? (
          <p style={{ color: 'var(--ink-muted)', margin: 0 }}>{t(locale, 'cashier.historyEmpty')}</p>
        ) : (
          <div className="lp-table-wrap">
            <table className="lp-table">
              <thead>
                <tr>
                  <th>{t(locale, 'cashier.colOrder')}</th>
                  <th>{t(locale, 'cashier.colChannel')}</th>
                  <th>{t(locale, 'cashier.colCredit')}</th>
                  <th>{t(locale, 'cashier.colWire')}</th>
                  <th>{t(locale, 'cashier.colStatus')}</th>
                  <th>{t(locale, 'cashier.colTime')}</th>
                </tr>
              </thead>
              <tbody>
                {topups.map((item) => (
                  <tr key={item.id}>
                    <td className="mono">{item.attempt_no}</td>
                    <td className="mono">{item.channel_code}</td>
                    <td className="num">
                      {formatMinorAmount(item.credit_amount_minor, decimals, symbol, item.credit_currency)}
                    </td>
                    <td className="num">
                      {formatMinorAmount(
                        item.wire_amount_minor,
                        item.wire_currency === 'USD' ? 2 : decimals,
                        item.wire_currency === 'USD' ? '$' : symbol,
                        item.wire_currency,
                      )}
                    </td>
                    <td>
                      <span className={statusBadgeClass(effectiveStatus(item, nowMs))}>
                        {t(locale, `status.${effectiveStatus(item, nowMs)}`) || effectiveStatus(item, nowMs)}
                      </span>
                    </td>
                    <td className="mono">{item.created_at.replace('T', ' ').slice(0, 19)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {topupNextCursor && (
          <div style={{ marginTop: 14 }}>
            <button type="button" className="lp-btn-secondary" onClick={handleLoadMore} disabled={loadingMore}>
              {t(locale, 'cashier.loadMore')}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
