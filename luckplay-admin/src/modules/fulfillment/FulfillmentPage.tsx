import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminFetch, ApiError, hasPerm, type Operator, type Site } from '../../app/api';
import { formatAdminMoney } from '../shipping-zones/shippingZonesUtils';

interface AdminParcelItemDTO {
  id: string;
  vault_item_id: string;
  item_active: boolean;
  supply_source: string;
  supply_status: string;
  allocated_insurance_minor: number;
  sku_code: string;
  sku_name: string;
  sku_type: string;
  frozen_fmv_minor: number;
}

interface AdminParcelDTO {
  id: string;
  parcel_ref: string;
  site_code: string;
  user_id: string;
  user_public_uid: string;
  warehouse_id: string;
  postal_code: string;
  zone_code: string;
  item_count: number;
  slot_units_total: number;
  box_count: number;
  piece_count: number;
  currency: string;
  payable_fee_minor: number;
  refunded_freight_minor: number;
  refunded_insurance_minor: number;
  payment_kind: string;
  claim_token_hint: string;
  claim_status: string;
  tracking_no?: string;
  carrier_code?: string;
  actual_carrier_cost_minor?: number;
  carrier_cost_currency?: string;
  shipped_at?: string;
  status: string;
  all_active_items_ready: boolean;
  pending_procurement_count: number;
  awaiting_shortage_choice: number;
  items: AdminParcelItemDTO[];
}

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
  onNavigateProcurement?: () => void;
}

export function FulfillmentPage({ operator, perms, sites, activeSite, onNavigateProcurement }: Props) {
  const canWrite = hasPerm(operator, perms, 'fulfillment:parcel:write');
  const siteMeta = useMemo(() => sites.find((s) => s.site_code === activeSite), [sites, activeSite]);
  const symbol = siteMeta?.display_symbol ?? '฿';
  const decimals = siteMeta?.display_decimals ?? 2;
  const currency = siteMeta?.currency ?? 'THB';

  const [tab, setTab] = useState<'pending' | 'dispatched'>('pending');
  const [parcels, setParcels] = useState<AdminParcelDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Ship confirmation modal
  const [shipParcel, setShipParcel] = useState<AdminParcelDTO | null>(null);
  const [carrierCode, setCarrierCode] = useState('TH_FLASH');
  const [trackingNo, setTrackingNo] = useState('');
  const [actualCostMajor, setActualCostMajor] = useState('');

  const loadParcels = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    try {
      const res = await adminFetch<{ parcels: AdminParcelDTO[] }>(
        `/api/v1/admin/fulfillment/parcels?site_code=${encodeURIComponent(activeSite)}&tab=${tab}`,
      );
      setParcels(res.parcels ?? []);
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  }, [activeSite, tab]);

  useEffect(() => {
    void loadParcels();
  }, [loadParcels]);

  const handleBlindRedeem = async (p: AdminParcelDTO) => {
    setBusy(true);
    setToast(null);
    try {
      const res = await adminFetch<{ label_print_id: string; already_redeemed: boolean }>(
        `/api/v1/admin/fulfillment/parcels/${p.id}/redeem?site_code=${encodeURIComponent(activeSite)}`,
        { method: 'POST' },
      );
      setToast({
        type: 'ok',
        text: `包裹 ${p.parcel_ref} 已向 Zone 4 (:8444) 完成盲发核销打印（面单号 ${res.label_print_id}，Admin 全程零明文 PII）。`,
      });
      await loadParcels();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmShip = async () => {
    if (!shipParcel) return;
    if (!trackingNo.trim() || !carrierCode.trim()) {
      setToast({ type: 'err', text: '请填写承运商编码与物流运单号' });
      return;
    }
    const costMinor = Math.max(0, Math.round((Number(actualCostMajor) || 0) * 10 ** decimals));
    setBusy(true);
    setToast(null);
    try {
      await adminFetch(
        `/api/v1/admin/fulfillment/parcels/${shipParcel.id}/ship?site_code=${encodeURIComponent(activeSite)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            carrier_code: carrierCode.trim().toUpperCase(),
            tracking_no: trackingNo.trim(),
            actual_carrier_cost_minor: costMinor,
            carrier_cost_currency: currency,
          }),
        },
      );
      setShipParcel(null);
      setToast({ type: 'ok', text: `包裹 ${shipParcel.parcel_ref} 已确认发运（运单 ${trackingNo.trim()}），库存与 Outbox 已同步核销。` });
      await loadParcels();
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>发货工作台（Zone 4 盲发履约）</h1>
          <p>齐货包裹先派发至 `:8444` 盲发核销端解密打单，再回录运单号与承运实付运费确认发出。</p>
        </div>
        <span className="l-badge green">收件信息已加密隐藏（零 PII）</span>
      </div>

      {toast && <div className={`luka-toast ${toast.type === 'err' ? 'is-err' : ''}`}>{toast.text}</div>}

      <div className="luka-card" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', padding: '10px 14px', marginBottom: 14, fontSize: 12 }}>
        <strong>履约状态说明：</strong>
        <span className="l-badge green">齐货可盲发</span>
        <span style={{ color: '#525252' }}>全件在仓/到仓验级完成，可派发 :8444 盲发核销</span>
        <span className="l-badge blue">已盲发待录单</span>
        <span style={{ color: '#525252' }}>Zone 4 已打印面单，待录运单号核减实物发出</span>
        <span className="l-badge amber">待采购 / 待玩家选择</span>
        <span style={{ color: '#525252' }}>未齐货严禁提前发运</span>
      </div>

      <div className="luka-tab-bar" role="tablist">
        <button type="button" className={`luka-tab-btn ${tab === 'pending' ? 'active' : ''}`} onClick={() => setTab('pending')}>
          待发货包裹
        </button>
        <button type="button" className={`luka-tab-btn ${tab === 'dispatched' ? 'active' : ''}`} onClick={() => setTab('dispatched')}>
          已发货 / 已退单
        </button>
      </div>

      <div className="luka-card" style={{ padding: 0 }}>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>包裹号 / 脱敏凭证</th>
                <th>用户编号</th>
                <th>运区与箱/件数</th>
                <th>内含商品</th>
                <th style={{ textAlign: 'right' }}>玩家实付</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 20, color: '#737373' }}>
                    正在加载发货包裹...
                  </td>
                </tr>
              ) : parcels.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', padding: 20, color: '#737373' }}>
                    当前标签暂无包裹。
                  </td>
                </tr>
              ) : (
                parcels.map((p) => {
                  const refundedTotal = (p.refunded_freight_minor || 0) + (p.refunded_insurance_minor || 0);
                  return (
                    <tr key={p.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <div className="mono"><strong>{p.parcel_ref}</strong></div>
                        <div className="mono" style={{ fontSize: 12, color: '#525252' }}>{p.claim_token_hint}</div>
                      </td>
                      <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                        {p.user_public_uid}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <strong>{p.zone_code}</strong> <span className="mono">({p.postal_code})</span>
                        <div style={{ fontSize: 12, color: '#525252' }}>
                          {p.box_count} 箱 ({p.slot_units_total} 格) · {p.piece_count} 大件
                        </div>
                      </td>
                      <td>
                        {p.items.map((it) => (
                          <div
                            key={it.id}
                            style={{
                              fontSize: 12,
                              color: !it.item_active ? '#991b1b' : '#171717',
                              textDecoration: !it.item_active ? 'line-through' : 'none',
                              marginBottom: 2,
                            }}
                          >
                            {!it.item_active ? '已取消 · ' : it.supply_status === 'READY_IN_VAULT' || it.supply_status === 'ARRIVED_VERIFIED' || it.supply_status === 'SHORTAGE_REPLACED' ? '✓ ' : '⏳ '}
                            {it.sku_name} ({it.sku_code})
                          </div>
                        ))}
                      </td>
                      <td className="num" style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        <strong>{formatAdminMoney(p.payable_fee_minor, symbol, decimals)}</strong>
                        {refundedTotal > 0 && (
                          <div style={{ fontSize: 11, color: '#b45309' }}>
                            已退差 -{formatAdminMoney(refundedTotal, symbol, decimals)}
                          </div>
                        )}
                      </td>
                      <td>
                        {p.status === 'PENDING_PAYMENT' && <span className="l-badge gray">待付运费</span>}
                        {p.status === 'AWAITING_PROCUREMENT' && (
                          <span className="l-badge amber">
                            {p.awaiting_shortage_choice > 0 ? '缺货待玩家选择' : `待采购齐货 (${p.pending_procurement_count})`}
                          </span>
                        )}
                        {p.status === 'UNREDEEMED' && <span className="l-badge green">齐货可盲发</span>}
                        {p.status === 'REDEEMED' && <span className="l-badge blue">已盲发待录单</span>}
                        {p.status === 'SHIPPED' && (
                          <div>
                            <span className="l-badge green">已发运 · {p.tracking_no}</span>
                            <div style={{ fontSize: 11, color: '#525252', marginTop: 2 }}>
                              {p.carrier_code} · 实付 {formatAdminMoney(p.actual_carrier_cost_minor || 0, symbol, decimals)}
                            </div>
                          </div>
                        )}
                        {p.status === 'CANCELLED_UNPAID' && <span className="l-badge red">未付已关闭</span>}
                        {p.status === 'CANCELLED_SHORTAGE' && <span className="l-badge red">全缺货已取消</span>}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {p.status === 'AWAITING_PROCUREMENT' && onNavigateProcurement && (
                          <button type="button" className="luka-btn sm" onClick={onNavigateProcurement}>
                            前往采购清单 →
                          </button>
                        )}
                        {p.status === 'UNREDEEMED' && p.all_active_items_ready && canWrite && (
                          <button
                            type="button"
                            className="luka-btn sm primary"
                            disabled={busy}
                            onClick={() => void handleBlindRedeem(p)}
                          >
                            ① 盲发核销打单 (:8444)
                          </button>
                        )}
                        {p.status === 'REDEEMED' && canWrite && (
                          <button
                            type="button"
                            className="luka-btn sm primary"
                            disabled={busy}
                            onClick={() => {
                              setShipParcel(p);
                              setCarrierCode('TH_FLASH');
                              setTrackingNo(`TH${Date.now().toString().slice(-10)}`);
                              setActualCostMajor(((p.payable_fee_minor || 4500) / 10 ** decimals).toFixed(decimals));
                            }}
                          >
                            ② 录运单确认发出
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Confirm Ship Modal */}
      {shipParcel && (
        <div className="luka-modal-backdrop" onClick={() => !busy && setShipParcel(null)}>
          <div className="luka-modal" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>录运单号确认发出 · {shipParcel.parcel_ref}</h3>
            </div>
            <div style={{ padding: 16, display: 'grid', gap: 12 }}>
              <label style={{ fontSize: 13 }}>
                <div>承运商编码</div>
                <select className="luka-input" style={{ width: '100%', marginTop: 4 }} value={carrierCode} onChange={(e) => setCarrierCode(e.target.value)}>
                  <option value="TH_FLASH">TH_FLASH (Flash Express)</option>
                  <option value="TH_KERRY">TH_KERRY (Kerry Express)</option>
                  <option value="TH_POST">TH_POST (Thailand Post EMS)</option>
                  <option value="DHL">DHL Express</option>
                </select>
              </label>
              <label style={{ fontSize: 13 }}>
                <div>承运运单号 (Tracking No)</div>
                <input
                  className="luka-input mono"
                  style={{ width: '100%', marginTop: 4 }}
                  value={trackingNo}
                  onChange={(e) => setTrackingNo(e.target.value)}
                />
              </label>
              <label style={{ fontSize: 13 }}>
                <div>承运商实付原币运费 ({currency})</div>
                <input
                  className="luka-input num"
                  style={{ width: '100%', marginTop: 4 }}
                  value={actualCostMajor}
                  onChange={(e) => setActualCostMajor(e.target.value)}
                />
              </label>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="luka-btn" onClick={() => setShipParcel(null)} disabled={busy}>
                  取消
                </button>
                <button type="button" className="luka-btn primary" onClick={() => void handleConfirmShip()} disabled={busy}>
                  {busy ? '提交中...' : '确认发出并核减实物'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
