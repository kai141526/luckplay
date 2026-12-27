import { useCallback, useEffect, useState } from 'react';
import {
  ApiError,
  formatMinorAmount,
  webApi,
  type BuybackOrderDTO,
  type CashoutQuoteDTO,
  type PayoutAccountDTO,
  type VaultListItemDTO,
} from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { isAuthRequiredError, notifyFriendlyError, toFriendlyErrorMessage } from '../../shared/errorHandler';
import { formatMicroUSD, formatWireAmount } from './cashoutUtils';

function newCashoutIdemKey(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `csh-${Date.now()}-${hex}`;
}

interface CashoutModalProps {
  items: VaultListItemDTO[];
  onClose: () => void;
  onManageAccounts: () => void;
  onSuccess: (order: BuybackOrderDTO) => void;
}

export function CashoutModal({ items, onClose, onManageAccounts, onSuccess }: CashoutModalProps) {
  const { bootstrap, locale } = useApp();
  const [accounts, setAccounts] = useState<PayoutAccountDTO[]>([]);
  const [primaryAccId, setPrimaryAccId] = useState('');
  const [overflowAccId, setOverflowAccId] = useState('');
  const [quote, setQuote] = useState<CashoutQuoteDTO | null>(null);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [staleWarning, setStaleWarning] = useState<string | null>(null);

  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';
  const currency = bootstrap?.currency ?? '';

  const loadAccountsAndQuote = useCallback(
    async (explicitPrimary?: string, explicitOverflow?: string) => {
      if (items.length === 0) return;
      setLoadingQuote(true);
      setError(null);
      setStaleWarning(null);
      try {
        const accRes = await webApi.listPayoutAccounts();
        const accList = accRes.items ?? [];
        setAccounts(accList);
        if (accList.length === 0) {
          setQuote(null);
          return;
        }
        const chosenOverflow =
          explicitOverflow ??
          overflowAccId ??
          (accList.find((a) => a.is_default)?.id || accList[0].id);
        const chosenPrimary = explicitPrimary ?? primaryAccId;
        if (!overflowAccId && chosenOverflow) setOverflowAccId(chosenOverflow);

        const q = await webApi.createCashoutQuote({
          vault_item_ids: items.map((it) => it.id),
          primary_account_id: chosenPrimary || undefined,
          overflow_account_id: chosenOverflow || undefined,
        });
        setQuote(q);
      } catch (err) {
        setQuote(null);
        if (!isAuthRequiredError(err)) {
          setError(toFriendlyErrorMessage(err, locale));
        }
      } finally {
        setLoadingQuote(false);
      }
    },
    [items, overflowAccId, primaryAccId],
  );

  useEffect(() => {
    if (items.length > 0) {
      void loadAccountsAndQuote();
    }
  }, [items, loadAccountsAndQuote]);

  if (items.length === 0) return null;

  const handleConfirmSubmit = async () => {
    if (!quote || submitting) return;
    setSubmitting(true);
    setError(null);
    setStaleWarning(null);
    try {
      const order = await webApi.createCashoutOrder(
        {
          quote_id: quote.quote_id,
          quote_digest: quote.quote_digest,
          expected_gross_minor: quote.gross_minor,
          expected_total_fee_minor: quote.total_fee_minor,
          expected_total_net_minor: quote.total_net_minor,
        },
        newCashoutIdemKey(),
      );
      onSuccess(order);
    } catch (err) {
      if (
        err instanceof ApiError &&
        (err.code === 'CASHOUT_QUOTE_STALE' ||
          err.code === 'CASHOUT_AMOUNT_MISMATCH' ||
          err.code === 'CASHOUT_QUOTE_EXPIRED')
      ) {
        setStaleWarning(t(locale, 'cashout.quoteStaleWarning'));
        await loadAccountsAndQuote(primaryAccId, overflowAccId);
      } else {
        const msg = notifyFriendlyError(err, locale);
        if (msg) setError(msg);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const fiatAccounts = accounts.filter((a) => a.rail === 'FIAT');
  const usdtAccounts = accounts.filter((a) => a.rail === 'CRYPTO_USDT');

  return (
    <div
      className="lp-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={t(locale, 'cashout.modalTitle')}
      onClick={() => !submitting && onClose()}
    >
      <div
        className="lp-modal-card"
        style={{ maxWidth: 660, width: '95%' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="lp-modal-head">
          <div>
            <h3>{t(locale, 'cashout.modalTitle')}</h3>
            <p className="lp-muted" style={{ fontSize: 12, margin: '4px 0 0' }}>
              {t(locale, 'cashout.modalSubtitle', { count: String(items.length) })}
            </p>
          </div>
          <button type="button" className="lp-btn lp-btn-secondary lp-btn-sm" onClick={onClose}>
            ✕
          </button>
        </div>

        {staleWarning && <div className="lp-banner is-warn">{staleWarning}</div>}
        {error && <div className="lp-banner is-err">{error}</div>}

        {accounts.length === 0 && !loadingQuote ? (
          <div className="lp-empty-box" style={{ marginTop: 12 }}>
            <p>{t(locale, 'cashout.bindBeforeQuote')}</p>
            <button type="button" className="lp-btn lp-btn-primary" onClick={onManageAccounts}>
              {t(locale, 'cashout.manageAccountsBtn')}
            </button>
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12, marginTop: 12 }}>
            {/* Destination selectors */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
                <span className="lp-muted">
                  {t(locale, 'cashout.overflowDestLabel')}
                  <span className="lp-req">*</span>
                </span>
                <select
                  className="lp-select"
                  value={overflowAccId}
                  required
                  onChange={(e) => {
                    const v = e.target.value;
                    setOverflowAccId(v);
                    void loadAccountsAndQuote(primaryAccId, v);
                  }}
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      [{a.rail}] {a.masked_label} ({a.channel_code})
                    </option>
                  ))}
                </select>
              </label>

              <label style={{ display: 'grid', gap: 4, fontSize: 12 }}>
                <span className="lp-muted">
                  {t(locale, 'cashout.primaryDestLabel')}
                  <span className="lp-req">*</span>
                </span>
                <select
                  className="lp-select"
                  value={primaryAccId}
                  onChange={(e) => {
                    const v = e.target.value;
                    setPrimaryAccId(v);
                    void loadAccountsAndQuote(v, overflowAccId);
                  }}
                >
                  <option value="">{t(locale, 'cashout.autoDefaultPrimary')}</option>
                  {[...fiatAccounts, ...usdtAccounts].map((a) => (
                    <option key={a.id} value={a.id}>
                      [{a.rail}] {a.masked_label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {loadingQuote ? (
              <div className="lp-empty-box">{t(locale, 'cashout.quotingLabel')}</div>
            ) : quote ? (
              <>
                {/* Quote Summary */}
                <div className="lp-vault-kpis" style={{ margin: 0 }}>
                  <div className="lp-kpi-card">
                    <span className="lp-muted">{t(locale, 'cashout.grossLabel')}</span>
                    <strong className="num">
                      {formatMinorAmount(quote.gross_minor, quote.display_decimals, quote.display_symbol, quote.currency)}
                    </strong>
                  </div>
                  <div className="lp-kpi-card">
                    <span className="lp-muted">{t(locale, 'cashout.feeLabel')}</span>
                    <strong className="num">
                      -{formatMinorAmount(quote.total_fee_minor, quote.display_decimals, quote.display_symbol, quote.currency)}
                    </strong>
                  </div>
                  <div className="lp-kpi-card">
                    <span className="lp-muted">{t(locale, 'cashout.netLabel')}</span>
                    <strong className="num is-accent">
                      {formatMinorAmount(quote.total_net_minor, quote.display_decimals, quote.display_symbol, quote.currency)}
                    </strong>
                  </div>
                </div>

                {/* 1~2 Payout Legs Breakdown */}
                <div style={{ display: 'grid', gap: 8 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12 }}>
                    <strong>{t(locale, 'cashout.legsBreakdownTitle', { count: String(quote.legs.length) })}</strong>
                    <span className="lp-muted">
                      {t(locale, 'cashout.approvalEstimate')}: <strong>{quote.estimated_approval_tier}</strong> · 24h:{' '}
                      {formatMicroUSD(quote.user_24h_used_micro_usd)}
                    </span>
                  </div>
                  {quote.legs.map((leg) => (
                    <div key={leg.leg_seq} className="lp-card" style={{ padding: '10px 12px', fontSize: 13 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <strong>
                            Leg #{leg.leg_seq} · {leg.masked_label}
                          </strong>{' '}
                          <span className="lp-micro-tag">{leg.channel_code}</span>{' '}
                          <span className="lp-micro-tag">
                            {leg.principal_rail === 'OVERFLOW'
                              ? t(locale, 'cashout.legOverflowTag')
                              : t(locale, 'cashout.legPrincipalTag')}
                          </span>
                        </div>
                        <strong className="num is-accent">
                          {formatWireAmount(leg.rail, leg.wire_currency, leg.wire_amount_minor, decimals, symbol)}
                        </strong>
                      </div>
                      <div className="lp-muted num" style={{ fontSize: 12, marginTop: 4 }}>
                        {t(locale, 'cashout.grossLabel')}:{' '}
                        {formatMinorAmount(leg.gross_minor, decimals, symbol, currency)} · {t(locale, 'cashout.feeLabel')}: -
                        {formatMinorAmount(leg.fee_minor, decimals, symbol, currency)} · {t(locale, 'cashout.netLabel')}:{' '}
                        {formatMinorAmount(leg.net_minor, decimals, symbol, currency)}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="lp-muted" style={{ fontSize: 11 }}>
                  FX v{quote.fx_rate_version} · {t(locale, 'cashout.quoteExpiryNote')}{' '}
                  {new Date(quote.expires_at).toLocaleTimeString()}
                </div>
              </>
            ) : null}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 }}>
              <button type="button" className="lp-btn lp-btn-secondary lp-btn-sm" onClick={onManageAccounts}>
                {t(locale, 'cashout.manageAccountsBtn')}
              </button>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" className="lp-btn lp-btn-secondary" onClick={onClose}>
                  {t(locale, 'vault.cancelBtn')}
                </button>
                <button
                  type="button"
                  className="lp-btn lp-btn-primary"
                  disabled={!quote || loadingQuote || submitting}
                  onClick={() => void handleConfirmSubmit()}
                >
                  {submitting ? '...' : t(locale, 'cashout.confirmSubmitBtn')}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
