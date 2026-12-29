import { toFriendlyErrorMessage } from '../../shared/errorHandler';
import { LpSelect } from '../../shared/LpSelect';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ApiError,
  formatMinorAmount,
  webApi,
  type CreateParcelResponseDTO,
  type PlayerAddressDTO,
  type ShippingQuoteDTO,
  type UserVoucherDTO,
  type VaultListItemDTO,
} from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { buildVisualBoxPlan, resolveItemSlotUnits } from './shippingUtils';

interface Props {
  items: VaultListItemDTO[];
  onClose: () => void;
  onManageAddresses: () => void;
  onCreated: (res: CreateParcelResponseDTO) => void;
}

function newShipIdemKey(): string {
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  return `shp-${Date.now()}-${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function ShippingCheckoutModal({ items, onClose, onManageAddresses, onCreated }: Props) {
  const { bootstrap, locale } = useApp();
  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '฿';
  const currency = bootstrap?.currency ?? 'THB';
  const externalChannels = useMemo(
    () => (bootstrap?.topup_channels ?? []).filter((c) => c.rail === 'FIAT' || c.rail === 'CRYPTO_USDT'),
    [bootstrap],
  );

  const [addresses, setAddresses] = useState<PlayerAddressDTO[]>([]);
  const [addressId, setAddressId] = useState('');
  const [shippingVouchers, setShippingVouchers] = useState<UserVoucherDTO[]>([]);
  const [voucherId, setVoucherId] = useState('');
  const [channelCode, setChannelCode] = useState('');
  const [quote, setQuote] = useState<ShippingQuoteDTO | null>(null);
  const [quoteErr, setQuoteErr] = useState<string | null>(null);
  const [zoneUnsupported, setZoneUnsupported] = useState(false);
  const [loadingQuote, setLoadingQuote] = useState(false);
  const [zeroConfirmed, setZeroConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitErr, setSubmitErr] = useState<string | null>(null);

  const open = items.length > 0;

  useEffect(() => {
    if (!open) return;
    setSubmitErr(null);
    setZeroConfirmed(false);
    setVoucherId('');
    if (externalChannels.length > 0 && !channelCode) {
      setChannelCode(externalChannels[0].channel_code);
    }
    webApi
      .listMyVouchers({ apply_domain: 'SHIPPING', status: 'AVAILABLE', limit: 30 })
      .then((res) => setShippingVouchers(res.items ?? []))
      .catch(() => setShippingVouchers([]));
    webApi
      .listAddresses()
      .then((res) => {
        const list = res.addresses ?? [];
        setAddresses(list);
        const def = list.find((a) => a.is_default) ?? list[0];
        if (def) setAddressId(def.id);
        else setAddressId('');
      })
      .catch((err) => setQuoteErr(toFriendlyErrorMessage(err, locale)));
  }, [open, externalChannels, channelCode]);

  const fetchQuote = useCallback(async () => {
    if (!open || !addressId || items.length === 0) {
      setQuote(null);
      return;
    }
    setLoadingQuote(true);
    setQuoteErr(null);
    setZoneUnsupported(false);
    try {
      const q = await webApi.quoteShipping({
        vault_item_ids: items.map((it) => it.id),
        address_id: addressId,
        ...(voucherId ? { voucher_id: voucherId } : {}),
      });
      setQuote(q);
      if (q.box_count <= 0 && voucherId) {
        setVoucherId('');
      }
    } catch (err) {
      setQuote(null);
      if (err instanceof ApiError && err.code === 'SHIPPING_ZONE_UNAVAILABLE') {
        setZoneUnsupported(true);
        setQuoteErr(t(locale, 'shipping.zoneUnavailableMsg'));
      } else {
        setQuoteErr(toFriendlyErrorMessage(err, locale));
      }
    } finally {
      setLoadingQuote(false);
    }
  }, [open, addressId, items, locale, voucherId]);

  useEffect(() => {
    void fetchQuote();
  }, [fetchQuote]);

  if (!open) return null;

  const selectedAddr = addresses.find((a) => a.id === addressId);
  const visualPlan = quote ? buildVisualBoxPlan(items, quote.box_count, quote.box_slot_capacity) : null;
  const isZeroPay = quote?.payment_kind === 'NOT_REQUIRED';

  const canSubmit =
    Boolean(quote) &&
    !loadingQuote &&
    !zoneUnsupported &&
    !submitting &&
    (isZeroPay ? zeroConfirmed : Boolean(channelCode));

  const handleSubmit = async () => {
    if (!quote || !addressId || !canSubmit) return;
    setSubmitting(true);
    setSubmitErr(null);
    try {
      const res = await webApi.createShipmentParcel(
        {
          vault_item_ids: items.map((it) => it.id),
          address_id: addressId,
          expected_quote_digest: quote.quote_digest,
          voucher_id: quote.box_count > 0 && voucherId ? voucherId : undefined,
          channel_code: isZeroPay ? undefined : channelCode,
          zero_fee_confirmed: isZeroPay ? true : undefined,
        },
        newShipIdemKey(),
      );
      onCreated(res);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'SHIPPING_QUOTE_STALE') {
        setSubmitErr(t(locale, 'shipping.quoteStaleRefresh'));
        void fetchQuote();
      } else {
        setSubmitErr(toFriendlyErrorMessage(err, locale));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="lp-modal-backdrop" onClick={() => !submitting && onClose()}>
      <div className="lp-fairness-modal" style={{ maxWidth: 580 }} onClick={(e) => e.stopPropagation()}>
        <div className="lp-modal-head">
          <div>
            <h3>{t(locale, 'shipping.confirmTitle')}</h3>
            <p className="lp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              {t(locale, 'shipping.confirmSub', { count: String(items.length) })}
            </p>
          </div>
          <button type="button" className="lp-icon-btn" disabled={submitting} onClick={onClose}>
            ✕
          </button>
        </div>

        {/* Collapsible Parcel Packing Breakdown (Aligned with Luka prototype-vault-shipping.js) */}
        <details className="lp-field-card" open style={{ marginBottom: 12 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, display: 'flex', justifyContent: 'space-between' }}>
            <span>
              {t(locale, 'shipping.parcelSummary', {
                boxes: String(quote?.box_count ?? 0),
                slots: String(quote?.total_slots ?? 0),
                pieces: String(quote?.piece_count ?? 0),
              })}
            </span>
            {quote && quote.preorder_count > 0 && (
              <span className="lp-pill-warn">
                {t(locale, 'shipping.preorderSlaNote', { count: String(quote.preorder_count) })}
              </span>
            )}
          </summary>
          {visualPlan && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
              {visualPlan.boxes.map((used, idx) => (
                <span key={idx} className="lp-micro-tag mono">
                  Box {idx + 1} · {used}/{quote?.box_slot_capacity ?? 15}
                </span>
              ))}
            </div>
          )}
          <ul style={{ margin: '10px 0 0', paddingLeft: 16, fontSize: '0.82rem', maxHeight: 140, overflowY: 'auto' }}>
            {items.map((it) => {
              const slots = resolveItemSlotUnits(it);
              return (
                <li key={it.id} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                  <span>
                    {it.sku_name}{' '}
                    <span className="lp-muted">({slots > 0 ? `${slots} slots` : '1 pc'})</span>
                  </span>
                  <strong className="num">
                    FMV {formatMinorAmount(it.frozen_fmv_minor, decimals, symbol, currency)}
                  </strong>
                </li>
              );
            })}
          </ul>
        </details>

        {/* Delivery Address Selector */}
        <div className="lp-field-card" style={{ marginBottom: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ fontSize: '0.88rem' }}>{t(locale, 'shipping.deliveryAddress')}</strong>
            <button type="button" className="lp-btn lp-btn-secondary lp-btn-sm" onClick={onManageAddresses}>
              {t(locale, 'shipping.manageAddresses')}
            </button>
          </div>
          {addresses.length === 0 ? (
            <p className="lp-muted" style={{ margin: 0, fontSize: '0.84rem' }}>
              {t(locale, 'shipping.noAddressPrompt')}
            </p>
          ) : (
            <>
              <LpSelect
                style={{ width: '100%' }}
                value={addressId}
                onChange={(e) => setAddressId(e.target.value)}
              >
                {addresses.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.payload.recipient_name} · {a.label} ({a.postal_code})
                    {a.is_default ? ` [${t(locale, 'shipping.defaultTag')}]` : ''}
                  </option>
                ))}
              </LpSelect>
              {selectedAddr && (
                <div className="lp-muted" style={{ fontSize: '0.82rem', marginTop: 6 }}>
                  {selectedAddr.payload.address_line1}, {selectedAddr.payload.city},{' '}
                  {selectedAddr.payload.state_province} <strong className="mono">{selectedAddr.postal_code}</strong> ·{' '}
                  <span className="mono">{selectedAddr.payload.phone}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Shipping Voucher Selector (Strictly disabled on 0-box sealed-only parcels) */}
        <div className="lp-field-card" style={{ marginBottom: 12 }}>
          <strong style={{ fontSize: '0.88rem', display: 'block', marginBottom: 6 }}>
            {t(locale, 'shipping.voucherLabel')}
          </strong>
          {quote && quote.box_count <= 0 ? (
            <p className="lp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              {t(locale, 'shipping.voucherSealedDisabled')}
            </p>
          ) : shippingVouchers.length === 0 ? (
            <p className="lp-muted" style={{ margin: 0, fontSize: '0.82rem' }}>
              {t(locale, 'shipping.voucherNoEligible')}
            </p>
          ) : (
            <LpSelect
              style={{ width: '100%' }}
              value={voucherId}
              disabled={loadingQuote || submitting}
              onChange={(e) => setVoucherId(e.target.value)}
            >
              <option value="">{t(locale, 'shipping.voucherNone')}</option>
              {shippingVouchers.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.title} ({v.voucher_no})
                </option>
              ))}
            </LpSelect>
          )}
        </div>

        {quoteErr && <div className="lp-banner is-err">{quoteErr}</div>}
        {submitErr && <div className="lp-banner is-err">{submitErr}</div>}

        {/* Authoritative S5.2 Fee Breakdown */}
        {loadingQuote ? (
          <div className="lp-field-card" style={{ textAlign: 'center', color: 'var(--lp-muted)' }}>
            {t(locale, 'shipping.calculatingFee')}
          </div>
        ) : (
          quote && (
            <div className="lp-field-card" style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
              <div className="lp-field-meta">
                <span>
                  {t(locale, 'shipping.zoneLabel')} · <strong>{quote.zone_name}</strong> ({quote.zone_code})
                </span>
                <span className="mono">{quote.postal_code}</span>
              </div>
              {quote.box_count > 0 && (
                <div className="lp-field-meta">
                  <span>
                    {t(locale, 'shipping.boxFeeLabel')} × {quote.box_count}
                  </span>
                  <strong className="num">
                    {formatMinorAmount(quote.box_fee_minor, decimals, symbol, currency)}
                  </strong>
                </div>
              )}
              {quote.piece_count > 0 && (
                <div className="lp-field-meta">
                  <span>
                    {t(locale, 'shipping.pieceFeeLabel')} × {quote.piece_count}
                  </span>
                  <strong className="num">
                    {formatMinorAmount(quote.piece_fee_minor, decimals, symbol, currency)}
                  </strong>
                </div>
              )}
              <div className="lp-field-meta">
                <span>
                  {t(locale, 'shipping.insuranceLabel')} (
                  {quote.insurance_rate_bps === 0
                    ? t(locale, 'shipping.waived')
                    : `${(quote.insurance_rate_bps / 100).toFixed(2)}%`}
                  )
                </span>
                <strong className="num">
                  {formatMinorAmount(quote.insurance_fee_minor, decimals, symbol, currency)}
                </strong>
              </div>
              {quote.voucher_discount_minor > 0 && (
                <div className="lp-field-meta" style={{ color: 'var(--ok-ink)' }}>
                  <span>{t(locale, 'shipping.voucherDiscountLabel')}</span>
                  <strong className="num">
                    -{formatMinorAmount(quote.voucher_discount_minor, decimals, symbol, currency)}
                  </strong>
                </div>
              )}
              {quote.gateway_fee_minor > 0 && (
                <div className="lp-field-meta">
                  <span>{t(locale, 'shipping.gatewayFeeLabel')}</span>
                  <strong className="num">
                    {formatMinorAmount(quote.gateway_fee_minor, decimals, symbol, currency)}
                  </strong>
                </div>
              )}
              <div className="lp-field-meta" style={{ borderTop: '1px solid var(--lp-border)', paddingTop: 8 }}>
                <strong>{t(locale, 'shipping.totalDueLabel')}</strong>
                <strong className="num is-accent" style={{ fontSize: '1.15rem' }}>
                  {formatMinorAmount(quote.payable_fee_minor, decimals, symbol, currency)}
                </strong>
              </div>
            </div>
          )
        )}

        {/* Payment Method (External Cash Only — NEVER Playable Wallet Balance!) */}
        {quote && !isZeroPay && (
          <div className="lp-field-card" style={{ marginBottom: 12 }}>
            <div style={{ fontWeight: 600, fontSize: '0.88rem', marginBottom: 6 }}>
              {t(locale, 'shipping.paymentMethodLabel')}
            </div>
            <p className="lp-muted" style={{ margin: '0 0 8px', fontSize: '0.78rem' }}>
              {t(locale, 'shipping.externalOnlyNote')}
            </p>
            {externalChannels.length === 0 ? (
              <div className="lp-banner is-warn">{t(locale, 'shipping.noPaymentChannel')}</div>
            ) : (
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {externalChannels.map((ch) => (
                  <button
                    key={ch.channel_code}
                    type="button"
                    className={`lp-filter-chip${channelCode === ch.channel_code ? ' is-active' : ''}`}
                    onClick={() => setChannelCode(ch.channel_code)}
                  >
                    {ch.channel_code} ({ch.wire_currency})
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 0-Fee Confirmation Checkbox */}
        {quote && isZeroPay && (
          <label className="lp-field-card" style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={zeroConfirmed}
              onChange={(e) => setZeroConfirmed(e.target.checked)}
            />
            <span style={{ fontSize: '0.85rem' }}>{t(locale, 'shipping.zeroFeeConfirmLabel')}</span>
          </label>
        )}

        <div className="lp-summary-actions">
          <button type="button" className="lp-btn lp-btn-secondary" disabled={submitting} onClick={onClose}>
            {t(locale, 'vault.cancelBtn')}
          </button>
          <button
            type="button"
            className="lp-btn lp-btn-primary"
            disabled={!canSubmit}
            onClick={() => void handleSubmit()}
          >
            {submitting
              ? '...'
              : isZeroPay
                ? t(locale, 'shipping.confirmZeroPayBtn')
                : t(locale, 'shipping.confirmAndPayBtn')}
          </button>
        </div>
      </div>
    </div>
  );
}
