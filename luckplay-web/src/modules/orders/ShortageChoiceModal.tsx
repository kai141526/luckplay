import { toFriendlyErrorMessage } from '../../shared/errorHandler';
import { LpSelect } from '../../shared/LpSelect';
import { useEffect, useState } from 'react';
import {
  formatMinorAmount,
  webApi,
  type CompensationPayableDTO,
  type PayoutAccountDTO,
  type ShortageChoiceResultDTO,
} from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';

interface Props {
  parcelId: string | null;
  onClose: () => void;
  onResolved: (res: ShortageChoiceResultDTO) => void;
}

function newChoiceIdem(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return `cmp-${Date.now()}-${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
}

export function ShortageChoiceModal({ parcelId, onClose, onResolved }: Props) {
  const { bootstrap, locale } = useApp();
  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '฿';
  const currency = bootstrap?.currency ?? 'THB';

  const [payables, setPayables] = useState<CompensationPayableDTO[]>([]);
  const [fiatAccounts, setFiatAccounts] = useState<PayoutAccountDTO[]>([]);
  const [selectedChoice, setSelectedChoice] = useState<'REPLACEMENT' | 'CREDIT' | 'CASH'>('CREDIT');
  const [accountId, setAccountId] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!parcelId) return;
    setLoading(true);
    setError(null);
    Promise.all([webApi.listParcelShortages(parcelId), webApi.listPayoutAccounts()])
      .then(([sRes, aRes]) => {
        setPayables(sRes.payables ?? []);
        const fiats = (aRes.items ?? []).filter((a) => a.rail === 'FIAT' && a.status === 'ACTIVE');
        setFiatAccounts(fiats);
        const def = fiats.find((a) => a.is_default) ?? fiats[0];
        if (def) setAccountId(def.id);
      })
      .catch((err) => setError(toFriendlyErrorMessage(err, locale)))
      .finally(() => setLoading(false));
  }, [parcelId]);

  if (!parcelId) return null;

  const pending = payables.find((p) => p.status === 'AWAITING_CHOICE');

  const handleConfirm = async () => {
    if (!pending || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await webApi.submitShortageChoice(
        parcelId,
        {
          payable_id: pending.id,
          choice: selectedChoice,
          payout_account_id: selectedChoice === 'CASH' ? accountId : undefined,
        },
        newChoiceIdem(),
      );
      onResolved(res);
    } catch (err) {
      setError(toFriendlyErrorMessage(err, locale));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="lp-modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="lp-fairness-modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="lp-modal-head">
          <div>
            <h3>{t(locale, 'shipping.shortageTitle')}</h3>
            <p className="lp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              {t(locale, 'shipping.shortagePolicyNote')}
            </p>
          </div>
          <button type="button" className="lp-icon-btn" disabled={busy} onClick={onClose}>
            ✕
          </button>
        </div>

        {error && <div className="lp-banner is-err">{error}</div>}

        {loading ? (
          <div className="lp-empty-box">Loading...</div>
        ) : !pending ? (
          <div className="lp-field-card">
            {payables.map((p) => (
              <div key={p.id} style={{ display: 'grid', gap: 4, marginBottom: 8 }}>
                <strong>{p.sku_name}</strong>
                <div className="lp-muted" style={{ fontSize: '0.82rem' }}>
                  {p.payable_no} · {p.choice} · {p.status} ·{' '}
                  {formatMinorAmount(p.amount_minor, decimals, symbol, p.currency || currency)}
                  {p.payout_order_no ? ` (${p.payout_order_no})` : ''}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ display: 'grid', gap: 12 }}>
            <div className="lp-field-card" style={{ display: 'grid', gap: 6 }}>
              <strong>{pending.sku_name}</strong>
              <div className="lp-field-meta">
                <span>{t(locale, 'shipping.originalFmv')}</span>
                <span className="num">{formatMinorAmount(pending.frozen_fmv_minor, decimals, symbol, pending.currency || currency)}</span>
              </div>
              <div className="lp-field-meta">
                <span>{t(locale, 'shipping.currentFmv')}</span>
                <span className="num">{formatMinorAmount(pending.live_fmv_minor, decimals, symbol, pending.currency || currency)}</span>
              </div>
              <div className="lp-field-meta">
                <strong>{t(locale, 'shipping.compAmountLabel')}</strong>
                <strong className="num is-accent">
                  {formatMinorAmount(pending.amount_minor, decimals, symbol, pending.currency || currency)}
                </strong>
              </div>
            </div>

            <div style={{ display: 'grid', gap: 8 }}>
              <label className="lp-field-card" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="shortage-choice"
                  checked={selectedChoice === 'REPLACEMENT'}
                  onChange={() => setSelectedChoice('REPLACEMENT')}
                />
                <span>
                  <strong>{t(locale, 'shipping.choiceReplacement')}</strong>
                  <div className="lp-muted" style={{ fontSize: '0.8rem' }}>{t(locale, 'shipping.choiceReplacementSub')}</div>
                </span>
              </label>

              <label className="lp-field-card" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="shortage-choice"
                  checked={selectedChoice === 'CREDIT'}
                  onChange={() => setSelectedChoice('CREDIT')}
                />
                <span>
                  <strong>{t(locale, 'shipping.choiceCredit')}</strong>
                  <div className="lp-muted" style={{ fontSize: '0.8rem' }}>{t(locale, 'shipping.choiceCreditSub')}</div>
                </span>
              </label>

              <label className="lp-field-card" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                <input
                  type="radio"
                  name="shortage-choice"
                  checked={selectedChoice === 'CASH'}
                  onChange={() => setSelectedChoice('CASH')}
                />
                <span>
                  <strong>{t(locale, 'shipping.choiceCash')}</strong>
                  <div className="lp-muted" style={{ fontSize: '0.8rem' }}>{t(locale, 'shipping.choiceCashSub')}</div>
                </span>
              </label>
            </div>

            {selectedChoice === 'CASH' && (
              <div className="lp-field-card">
                <div style={{ fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>
                  {t(locale, 'shipping.selectFiatAccount')}
                </div>
                {fiatAccounts.length === 0 ? (
                  <div className="lp-banner is-warn">{t(locale, 'shipping.noFiatAccountHint')}</div>
                ) : (
                  <LpSelect style={{ width: '100%' }} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                    {fiatAccounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.masked_label} ({a.channel_code})
                      </option>
                    ))}
                  </LpSelect>
                )}
              </div>
            )}

            <div className="lp-summary-actions">
              <button type="button" className="lp-btn lp-btn-secondary" disabled={busy} onClick={onClose}>
                {t(locale, 'vault.cancelBtn')}
              </button>
              <button
                type="button"
                className="lp-btn lp-btn-primary"
                disabled={busy || (selectedChoice === 'CASH' && !accountId)}
                onClick={() => void handleConfirm()}
              >
                {busy ? '...' : t(locale, 'shipping.confirmShortageChoiceBtn')}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
