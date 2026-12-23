import { useCallback, useEffect, useState } from 'react';
import { adminFetch, ApiError, type Site } from '../../app/api';
import {
  computeDateRangeForPreset,
  DEFAULT_TZ_PRESETS,
  formatBpsPercent,
  formatMicroUSD,
  formatMinorAmount,
  formatTzOffsetLabel,
  type OverviewResponse,
  type PackRTPResponse,
} from './financialsUtils';

interface FinancialsOverviewPageProps {
  sites: Site[];
  activeSite: string;
}

function defaultOffsetForSite(sites: Site[], siteCode: string): number {
  const s = sites.find((it) => it.site_code === siteCode);
  const tz = s?.iana_timezone ?? '';
  if (tz === 'Asia/Bangkok' || tz === 'Asia/Ho_Chi_Minh' || tz === 'Asia/Jakarta') return 420;
  if (tz === 'Asia/Kuala_Lumpur' || tz === 'Asia/Singapore' || tz === 'Asia/Taipei') return 480;
  if (tz === 'Asia/Tokyo' || tz === 'Asia/Seoul') return 540;
  return 420;
}

export function FinancialsOverviewPage({ sites, activeSite }: FinancialsOverviewPageProps) {
  const [tzOffsetMinutes, setTzOffsetMinutes] = useState<number>(() =>
    defaultOffsetForSite(sites, activeSite),
  );
  const initialRange = computeDateRangeForPreset(7, tzOffsetMinutes);
  const [fromDate, setFromDate] = useState(initialRange.fromDate);
  const [toDate, setToDate] = useState(initialRange.toDate);
  const [activeTab, setActiveTab] = useState<'daily' | 'packs'>('daily');

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [packsRtp, setPacksRtp] = useState<PackRTPResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const nextTz = defaultOffsetForSite(sites, activeSite);
    setTzOffsetMinutes(nextTz);
    const rng = computeDateRangeForPreset(7, nextTz);
    setFromDate(rng.fromDate);
    setToDate(rng.toDate);
  }, [activeSite, sites]);

  const loadReports = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    setErrorMsg('');
    try {
      const qs = new URLSearchParams({
        site_code: activeSite,
        from_date: fromDate,
        to_date: toDate,
        tz_offset_minutes: String(tzOffsetMinutes),
      }).toString();
      const [ov, pr] = await Promise.all([
        adminFetch<OverviewResponse>(`/api/v1/admin/reports/overview?${qs}`),
        adminFetch<PackRTPResponse>(`/api/v1/admin/reports/packs-rtp?${qs}`),
      ]);
      setOverview(ov);
      setPacksRtp(pr);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? `${err.code}: ${err.message}` : String(err));
    } finally {
      setLoading(false);
    }
  }, [activeSite, fromDate, toDate, tzOffsetMinutes]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const sym = overview?.display_symbol ?? '฿';
  const dec = overview?.display_decimals ?? 2;
  const totals = overview?.totals;
  const solv = overview?.solvency_snapshot;

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>资金与经营损益总览</h1>
          <p>
            直读 <code>rpt_site_stats_hourly</code> 与 <code>rpt_pack_stats_hourly</code>（UTC 小时桶 0 JOIN 聚合），支持任意整点时区动态切日零重算
          </p>
        </div>
        <button
          type="button"
          className="l-btn"
          disabled={loading}
          onClick={() => void loadReports()}
        >
          {loading ? '刷新中…' : '刷新数据'}
        </button>
      </div>

      {/* 日期区间与时区口径切换栏 */}
      <div className="luka-card" style={{ padding: 14, marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            gap: 12,
            alignItems: 'flex-end',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
            <div>
              <label className="luka-field-label">开始日期</label>
              <input
                type="date"
                className="l-input"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
            </div>
            <div>
              <label className="luka-field-label">结束日期</label>
              <input
                type="date"
                className="l-input"
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {[
                { label: '今日', days: 1 },
                { label: '近 7 天', days: 7 },
                { label: '近 30 天', days: 30 },
              ].map((p) => (
                <button
                  key={p.days}
                  type="button"
                  className="l-btn"
                  onClick={() => {
                    const rng = computeDateRangeForPreset(p.days, tzOffsetMinutes);
                    setFromDate(rng.fromDate);
                    setToDate(rng.toDate);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
            <span style={{ fontSize: 12, color: '#737373' }}>日切时区口径：</span>
            {DEFAULT_TZ_PRESETS.map((preset) => {
              const active = tzOffsetMinutes === preset.offsetMinutes;
              return (
                <button
                  key={preset.offsetMinutes}
                  type="button"
                  className={active ? 'l-btn primary' : 'l-btn'}
                  onClick={() => setTzOffsetMinutes(preset.offsetMinutes)}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>
        {overview && (
          <div style={{ marginTop: 10, fontSize: 12, color: '#737373' }}>
            站点：{overview.site_code}（{overview.currency} / 官方时区 {overview.site_iana_timezone}） · 当前按{' '}
            <strong>{formatTzOffsetLabel(overview.tz_offset_minutes)}</strong> 切日，对应 UTC 窗口{' '}
            <code>{overview.window_start_utc.slice(0, 19).replace('T', ' ')}Z</code> ～{' '}
            <code>{overview.window_end_utc.slice(0, 19).replace('T', ' ')}Z</code>
          </div>
        )}
      </div>

      {errorMsg && (
        <div className="luka-alert error" style={{ marginBottom: 12 }}>
          {errorMsg}
        </div>
      )}

      {/* 实时偿付能力与双轨 Cash Cover 快照 */}
      {solv && (
        <div className="luka-card" style={{ padding: 16, marginBottom: 16 }}>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              marginBottom: 12,
              flexWrap: 'wrap',
              gap: 8,
            }}
          >
            <div>
              <strong style={{ fontSize: 15 }}>实时偿付能力与双轨 Cash Cover 快照（T0-2 ≥ 110%）</strong>
              <span style={{ fontSize: 12, color: '#737373', marginLeft: 10 }}>
                单点主键直读 br_treasury_solvency + br_rail_cover_buckets
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <span className={solv.healthy ? 'l-badge green' : 'l-badge red'}>
                全站 Cover：{formatBpsPercent(solv.site_cover_bps, solv.infinite)}
              </span>
              {solv.reconcile_only && <span className="l-badge red">对账只读冻结中</span>}
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
              gap: 10,
            }}
          >
            <div style={{ padding: 10, background: '#fafafa', borderRadius: 8, border: '1px solid #f0f0f0' }}>
              <div style={{ fontSize: 12, color: '#737373' }}>无负担现金储备 (USD)</div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{formatMicroUSD(solv.unencumbered_reserve_micro_usd)}</div>
            </div>
            <div style={{ padding: 10, background: '#fafafa', borderRadius: 8, border: '1px solid #f0f0f0' }}>
              <div style={{ fontSize: 12, color: '#737373' }}>总现金负债分母 (USD)</div>
              <div style={{ fontSize: 18, fontWeight: 700 }}>{formatMicroUSD(solv.total_cash_liability_micro_usd)}</div>
              <div style={{ fontSize: 11, color: '#737373' }}>
                藏品 {formatMicroUSD(solv.eligible_kept_ceiling_micro_usd)} · 在途 {formatMicroUSD(solv.inflight_payouts_micro_usd)} · 挂起 {formatMicroUSD(solv.hold_payables_micro_usd)}
              </div>
            </div>
            {solv.rails.map((rail) => (
              <div
                key={rail.rail}
                style={{ padding: 10, background: '#fafafa', borderRadius: 8, border: '1px solid #f0f0f0' }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: '#737373' }}>{rail.rail} 轨 Cover</span>
                  <span className={rail.healthy ? 'l-badge green' : 'l-badge red'}>
                    {formatBpsPercent(rail.cover_bps, rail.infinite)}
                  </span>
                </div>
                <div style={{ fontSize: 14, fontWeight: 600, marginTop: 4 }}>
                  储 {formatMicroUSD(rail.unencumbered_reserve_micro_usd)} / 债 {formatMicroUSD(rail.committed_liability_micro_usd)}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 区间核心 KPI 卡片 */}
      {totals && (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: 12,
            marginBottom: 16,
          }}
        >
          <div className="luka-card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, color: '#737373' }}>实付充值 ({totals.topup_count} 笔)</div>
            <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
              {formatMinorAmount(totals.topup_total_minor, sym, dec)}
            </div>
            <div style={{ fontSize: 11, color: '#737373', marginTop: 4 }}>
              法币 {formatMinorAmount(totals.topup_fiat_minor, sym, dec)} · USDT {formatMinorAmount(totals.topup_crypto_minor, sym, dec)}
            </div>
          </div>

          <div className="luka-card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, color: '#737373' }}>
              开包总流水 ({totals.draw_order_count} 单 / {totals.draw_pack_qty} 抽)
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
              {formatMinorAmount(totals.draw_gross_minor, sym, dec)}
            </div>
            <div style={{ fontSize: 11, color: '#737373', marginTop: 4 }}>
              PAID {formatMinorAmount(totals.draw_paid_minor, sym, dec)} · 赠金 {formatMinorAmount(totals.draw_free_minor + totals.draw_free_locked_minor, sym, dec)}
            </div>
          </div>

          <div className="luka-card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, color: '#737373' }}>
              93% 卖回回流 ({totals.sellback_count} 单)
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
              {formatMinorAmount(
                totals.sellback_paid_minor + totals.sellback_free_minor + totals.sellback_free_locked_minor,
                sym,
                dec,
              )}
            </div>
            <div style={{ fontSize: 11, color: '#737373', marginTop: 4 }}>
              PAID {formatMinorAmount(totals.sellback_paid_minor, sym, dec)} · 抽出 FMV {formatMinorAmount(totals.draw_fmv_out_minor, sym, dec)}
            </div>
          </div>

          <div className="luka-card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, color: '#737373' }}>
              终态折现净出金 ({totals.cashout_count} 单)
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
              {formatMinorAmount(totals.cashout_net_minor, sym, dec)}
            </div>
            <div style={{ fontSize: 11, color: '#737373', marginTop: 4 }}>
              毛额 {formatMinorAmount(totals.cashout_gross_minor, sym, dec)} · 费 {formatMinorAmount(totals.cashout_fee_minor, sym, dec)} · {formatMicroUSD(totals.cashout_net_micro_usd)}
            </div>
          </div>

          <div className="luka-card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, color: '#737373' }}>
              实体已发包裹 ({totals.ship_parcel_count} 单)
            </div>
            <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
              {formatMinorAmount(totals.ship_fee_collected_minor + totals.ship_insurance_reserve_minor, sym, dec)}
            </div>
            <div style={{ fontSize: 11, color: '#737373', marginTop: 4 }}>
              COGS {formatMicroUSD(totals.ship_cogs_micro_usd)} · 3PL {formatMicroUSD(totals.ship_3pl_cost_micro_usd)}
            </div>
          </div>

          <div className="luka-card" style={{ padding: 14 }}>
            <div style={{ fontSize: 12, color: '#737373' }}>先挂缺货赔付成本 (USD)</div>
            <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>
              {formatMicroUSD(totals.shortage_comp_micro_usd)}
            </div>
            <div style={{ fontSize: 11, color: '#737373', marginTop: 4 }}>
              独立核算，不与现金赔付折现单重复计损
            </div>
          </div>
        </div>
      )}

      {/* 页签切换：按日经营明细 vs 单包 Realised RTP */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <button
          type="button"
          className={activeTab === 'daily' ? 'l-btn primary' : 'l-btn'}
          onClick={() => setActiveTab('daily')}
        >
          全站按日资金与经营明细（{formatTzOffsetLabel(tzOffsetMinutes)}）
        </button>
        <button
          type="button"
          className={activeTab === 'packs' ? 'l-btn primary' : 'l-btn'}
          onClick={() => setActiveTab('packs')}
        >
          单包流水与 Realised RTP（{packsRtp?.items.length ?? 0} 个活跃卡包）
        </button>
      </div>

      {activeTab === 'daily' ? (
        <div className="luka-card" style={{ overflowX: 'auto' }}>
          <table className="l-table">
            <thead>
              <tr>
                <th>业务日 ({formatTzOffsetLabel(tzOffsetMinutes)})</th>
                <th>实付充值</th>
                <th>开包流水 (单/抽)</th>
                <th>抽出 FMV</th>
                <th>93% 卖回</th>
                <th>折现净出金 (费)</th>
                <th>发货实收 (单)</th>
                <th>发货 COGS / 3PL (USD)</th>
                <th>缺货赔付 (USD)</th>
              </tr>
            </thead>
            <tbody>
              {!overview || overview.daily_series.length === 0 ? (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', padding: 28, color: '#737373' }}>
                    {loading ? '加载中…' : '暂无日度统计数据'}
                  </td>
                </tr>
              ) : (
                overview.daily_series.map((row) => (
                  <tr key={row.biz_date}>
                    <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>{row.biz_date}</td>
                    <td>
                      {formatMinorAmount(row.stats.topup_total_minor, sym, dec)}
                      <div style={{ fontSize: 11, color: '#737373' }}>{row.stats.topup_count} 笔</div>
                    </td>
                    <td>
                      {formatMinorAmount(row.stats.draw_gross_minor, sym, dec)}
                      <div style={{ fontSize: 11, color: '#737373' }}>
                        {row.stats.draw_order_count} 单 / {row.stats.draw_pack_qty} 抽
                      </div>
                    </td>
                    <td>{formatMinorAmount(row.stats.draw_fmv_out_minor, sym, dec)}</td>
                    <td>
                      {formatMinorAmount(
                        row.stats.sellback_paid_minor +
                          row.stats.sellback_free_minor +
                          row.stats.sellback_free_locked_minor,
                        sym,
                        dec,
                      )}
                    </td>
                    <td>
                      {formatMinorAmount(row.stats.cashout_net_minor, sym, dec)}
                      <div style={{ fontSize: 11, color: '#737373' }}>
                        费 {formatMinorAmount(row.stats.cashout_fee_minor, sym, dec)}
                      </div>
                    </td>
                    <td>
                      {formatMinorAmount(
                        row.stats.ship_fee_collected_minor + row.stats.ship_insurance_reserve_minor,
                        sym,
                        dec,
                      )}
                      <div style={{ fontSize: 11, color: '#737373' }}>{row.stats.ship_parcel_count} 包</div>
                    </td>
                    <td style={{ fontSize: 12 }}>
                      {formatMicroUSD(row.stats.ship_cogs_micro_usd)} / {formatMicroUSD(row.stats.ship_3pl_cost_micro_usd)}
                    </td>
                    <td>{formatMicroUSD(row.stats.shortage_comp_micro_usd)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="luka-card" style={{ overflowX: 'auto' }}>
          <table className="l-table">
            <thead>
              <tr>
                <th>卡包名称 / 编码</th>
                <th>开包单数 / 抽次</th>
                <th>总流水</th>
                <th>实付 PAID</th>
                <th>赠金占比</th>
                <th>抽出 FMV 总值</th>
                <th>Realised RTP</th>
                <th>理论成本上界 (USD)</th>
              </tr>
            </thead>
            <tbody>
              {!packsRtp || packsRtp.items.length === 0 ? (
                <tr>
                  <td colSpan={8} style={{ textAlign: 'center', padding: 28, color: '#737373' }}>
                    {loading ? '加载中…' : '选定时间区间内暂无卡包抽奖记录'}
                  </td>
                </tr>
              ) : (
                packsRtp.items.map((pk) => {
                  const highRtp = pk.realised_rtp_bps > 10000;
                  return (
                    <tr key={pk.pack_id}>
                      <td>
                        <strong>{pk.pack_display_name || pk.pack_code}</strong>
                        <div style={{ fontSize: 11, color: '#737373', fontFamily: 'monospace' }}>
                          {pk.pack_code} · #{pk.pack_id}
                        </div>
                      </td>
                      <td>
                        {pk.draw_order_count} 单 / <strong>{pk.draw_qty}</strong> 抽
                      </td>
                      <td>
                        <strong>{formatMinorAmount(pk.gross_sales_minor, sym, dec)}</strong>
                        <div style={{ fontSize: 11, color: '#737373' }}>
                          {formatMicroUSD(pk.gross_sales_micro_usd)}
                        </div>
                      </td>
                      <td>{formatMinorAmount(pk.paid_sales_minor, sym, dec)}</td>
                      <td>{formatBpsPercent(pk.free_share_bps)}</td>
                      <td>{formatMinorAmount(pk.fmv_granted_minor, sym, dec)}</td>
                      <td>
                        <span className={highRtp ? 'l-badge amber' : 'l-badge green'}>
                          {formatBpsPercent(pk.realised_rtp_bps)}
                        </span>
                      </td>
                      <td>
                        {formatMicroUSD(pk.theo_cost_micro_usd)}
                        <div style={{ fontSize: 11, color: '#737373' }}>
                          理论占比 {formatBpsPercent(pk.theo_rtp_bps)}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
