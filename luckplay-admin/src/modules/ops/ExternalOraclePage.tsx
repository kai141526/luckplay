import { useCallback, useEffect, useState } from 'react';
import { hasPerm, type Operator } from '../../app/api';
import { ConfirmActionModal, type PendingConfirmAction } from '../marketing/MarketingModals';
import { CutoverModeBanner } from './CutoverModeBanner';
import { SKUPriceHistoryModal } from './SKUPriceHistoryModal';
import {
  CUTOVER_MODE_META,
  formatDeltaBps,
  formatMicroUSDPrice,
  formatRawQuotePrice,
  jobOpsApi,
  ORACLE_SOURCE_CODES,
  type CutoverPolicyDTO,
  type OracleBatchDTO,
  type OracleObservationDTO,
  type OracleSourceStatusDTO,
  type SKUOracleOverviewItem,
} from './jobOpsApi';

interface Props {
  operator: Operator;
  perms: string[];
}

function fmtTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString();
}

function sourceModeBadge(mode: string): { cls: string; label: string } {
  switch (mode) {
    case 'LIVE':
      return { cls: 'l-badge green', label: '已授权实时' };
    case 'MOCK_REPLAY':
      return { cls: 'l-badge amber', label: '沙盒回放' };
    case 'UNREACHABLE':
      return { cls: 'l-badge red', label: '采集端离线' };
    default:
      return { cls: 'l-badge gray', label: '待接入凭证' };
  }
}

function adjBadge(st?: string): { cls: string; label: string } {
  switch (st) {
    case 'SELECTED':
      return { cls: 'l-badge green', label: '已采纳' };
    case 'IGNORED_MANUAL':
      return { cls: 'l-badge amber', label: '人工锁价' };
    case 'REJECTED':
      return { cls: 'l-badge red', label: '已驳回' };
    default:
      return { cls: 'l-badge gray', label: '待采集' };
  }
}

export function ExternalOraclePage({ operator, perms }: Props) {
  const canWriteOracle = hasPerm(operator, perms, 'oracle:config:write');
  const canWriteJobs = hasPerm(operator, perms, 'ops:jobs:write');

  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [policy, setPolicy] = useState<CutoverPolicyDTO | null>(null);
  const [sources, setSources] = useState<OracleSourceStatusDTO[]>([]);
  const [overview, setOverview] = useState<SKUOracleOverviewItem[]>([]);

  const [filterSource, setFilterSource] = useState('ALL');
  const [query, setQuery] = useState('');

  // History modal
  const [historyTarget, setHistoryTarget] = useState<{ skuId: string; skuCode: string; skuName: string } | null>(null);

  // Batch evidence modal
  const [evidenceOpen, setEvidenceOpen] = useState(false);
  const [batches, setBatches] = useState<OracleBatchDTO[]>([]);
  const [selectedBatchId, setSelectedBatchId] = useState('');
  const [observations, setObservations] = useState<OracleObservationDTO[]>([]);

  // Mapping add/edit modal (strictly modal-only + secondary confirm)
  const [mapModalOpen, setMapModalOpen] = useState(false);
  const [mapSkuId, setMapSkuId] = useState('');
  const [mapSource, setMapSource] = useState<string>('YUYUTEI');
  const [mapExtKey, setMapExtKey] = useState('');
  const [mapEnabled, setMapEnabled] = useState(true);
  const [mapErr, setMapErr] = useState<string | null>(null);

  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirmAction | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [polRes, srcRes, ovRes] = await Promise.all([
        jobOpsApi.getCutoverPolicy(),
        jobOpsApi.listOracleSources(),
        jobOpsApi.listOracleOverview(filterSource, query, 80),
      ]);
      setPolicy(polRes);
      setSources(srcRes.sources ?? []);
      setOverview(ovRes.items ?? []);
    } catch (e) {
      setNotice({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setLoading(false);
    }
  }, [filterSource, query]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function openEvidenceModal() {
    setEvidenceOpen(true);
    try {
      const bRes = await jobOpsApi.listOracleBatches(20);
      const list = bRes.items ?? [];
      setBatches(list);
      const firstId = list[0]?.id ?? '';
      setSelectedBatchId(firstId);
      if (firstId) {
        const oRes = await jobOpsApi.listOracleObservations({ batch_id: firstId, limit: 100 });
        setObservations(oRes.items ?? []);
      } else {
        setObservations([]);
      }
    } catch (e) {
      setNotice({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    }
  }

  async function handleSelectBatch(batchId: string) {
    setSelectedBatchId(batchId);
    try {
      const oRes = await jobOpsApi.listOracleObservations({ batch_id: batchId, limit: 100 });
      setObservations(oRes.items ?? []);
    } catch {
      setObservations([]);
    }
  }

  function openMappingModal(prefill?: { skuId: string; sourceCode?: string; externalKey?: string; enabled?: boolean }) {
    setMapSkuId(prefill?.skuId ?? '');
    setMapSource(prefill?.sourceCode ?? 'YUYUTEI');
    setMapExtKey(prefill?.externalKey ?? '');
    setMapEnabled(prefill?.enabled ?? true);
    setMapErr(null);
    setMapModalOpen(true);
  }

  function submitMappingDraft() {
    if (!mapSkuId.trim() || !mapExtKey.trim()) {
      setMapErr('请填写有效的 SKU ID 与外部平台商品编号');
      return;
    }
    setPendingConfirm({
      title: '二次确认：保存外部行情源映射',
      description: '仅单卡与评级卡参与外部行情抓取；封盒与标准周边自动豁免。保存后立即写入审计日志。',
      summary: [
        { label: 'SKU ID', value: mapSkuId.trim() },
        { label: '行情数据平台', value: mapSource },
        { label: '外部商品编号', value: mapExtKey.trim() },
        { label: '抓取状态', value: mapEnabled ? '启用' : '停用' },
      ],
      confirmLabel: '确认保存映射',
      onConfirm: async () => {
        await jobOpsApi.upsertOracleMapping({
          sku_id: mapSkuId.trim(),
          source_code: mapSource,
          external_key: mapExtKey.trim(),
          is_enabled: mapEnabled,
        });
        setMapModalOpen(false);
        setNotice({ kind: 'ok', text: `已保存 SKU ${mapSkuId.trim()} 的 ${mapSource} 行情映射` });
        await loadAll();
      },
    });
  }

  function requestDeleteMapping(skuCode: string, mapId: string, sourceCode: string, extKey: string) {
    setPendingConfirm({
      title: '二次确认：移除外部行情源映射',
      description: '移除后该商品不再从该渠道抓价，但历史抓价流水与行情曲线将永久保留供审计回溯。',
      summary: [
        { label: '商品编码', value: skuCode },
        { label: '数据平台', value: sourceCode },
        { label: '外部商品编号', value: extKey },
      ],
      confirmLabel: '确认移除',
      danger: true,
      onConfirm: async () => {
        await jobOpsApi.deleteOracleMapping(mapId);
        setNotice({ kind: 'ok', text: `已移除 ${skuCode} 的 ${sourceCode} 映射` });
        await loadAll();
      },
    });
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>外部行情与比价</h1>
          <p>统一管理多平台卡牌行情映射、比价裁决结论、历史价格走势与夜间自动调价安全档位。</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" className="l-btn" onClick={openEvidenceModal}>
            批次比价明细
          </button>
          {canWriteOracle && (
            <button type="button" className="l-btn primary" onClick={() => openMappingModal()}>
              + 新增行情映射
            </button>
          )}
        </div>
      </div>

      {notice && (
        <div className={`luka-alert ${notice.kind === 'ok' ? 'ok' : 'err'}`} style={{ marginBottom: 14 }}>
          <span>{notice.text}</span>
          <button type="button" className="l-btn" style={{ marginLeft: 'auto' }} onClick={() => setNotice(null)}>
            关闭
          </button>
        </div>
      )}

      {/* Prominent 3-Tier Cutover Safety Banner */}
      <CutoverModeBanner
        policy={policy}
        canEdit={canWriteJobs}
        onUpdated={(next) => {
          setPolicy(next);
          setNotice({ kind: 'ok', text: `已切换夜间策略 A 安全档位为「${CUTOVER_MODE_META[next.mode].title}」` });
        }}
        onError={(msg) => setNotice({ kind: 'err', text: msg })}
      />

      {/* Dynamic External Source Health Strip */}
      <div className="luka-card" style={{ marginBottom: 16, padding: '14px 18px' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
          <strong style={{ fontSize: 13 }}>已接入外部行情通道（独立隔离消息队列 · 单源故障不影响其它渠道）</strong>
          <span style={{ fontSize: 12, color: '#64748b' }}>共 {sources.length} 个通道，支持按需平滑扩展</span>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {sources.map((src) => {
            const st = sourceModeBadge(src.mode);
            return (
              <div
                key={src.source_code}
                style={{
                  border: '1px solid #e2e8f0',
                  borderRadius: 8,
                  padding: '8px 12px',
                  background: '#f8fafc',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  fontSize: 12,
                }}
              >
                <strong>{src.source_code}</strong>
                <span className={st.cls}>{st.label}</span>
              </div>
            );
          })}
        </div>
      </div>

      {/* Unified Read-Only SKU Mapping + Pricing & Adjudication Table */}
      <div className="luka-card" style={{ padding: 18 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14, flexWrap: 'wrap' }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <select
              className="l-select"
              style={{ width: 170 }}
              value={filterSource}
              onChange={(e) => setFilterSource(e.target.value)}
            >
              <option value="ALL">全部行情平台</option>
              {ORACLE_SOURCE_CODES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <input
              type="text"
              className="l-input"
              style={{ width: 240 }}
              placeholder="搜索 SKU 编码 / 卡名 / 外部编号..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <button type="button" className="l-btn" onClick={() => void loadAll()} disabled={loading}>
              {loading ? '刷新中...' : '刷新列表'}
            </button>
          </div>
          <span className="luka-field-hint" style={{ margin: 0 }}>
            默认只读展示；点击「历史行情」查看 7/14 天及自定义走势与倒序流水
          </span>
        </div>

        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>商品（SKU）</th>
                <th>定价模式</th>
                <th>已绑定外部平台</th>
                <th>当前在售 FMV</th>
                <th>最新外部参考价 / 涨跌</th>
                <th>比价结论</th>
                <th style={{ width: 210 }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {overview.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ textAlign: 'center', color: '#94a3b8', padding: 32 }}>
                    {loading ? '加载中...' : '暂无已配置的行情映射商品，可点击右上角「新增行情映射」绑定单卡或评级卡。'}
                  </td>
                </tr>
              ) : (
                overview.map((item) => {
                  const ab = adjBadge(item.latest_adjudication_status);
                  const deltaIsDanger = item.has_delta && (item.delta_bps <= -3000 || item.delta_bps >= 3000);
                  return (
                    <tr key={item.sku_id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{item.sku_code}</div>
                        <div style={{ fontSize: 12, color: '#64748b' }}>
                          {item.sku_name} · {item.ip_code}/{item.print_lang}
                        </div>
                        {item.disabled_for_gacha && (
                          <span className="l-badge red" style={{ marginTop: 4 }}>
                            已触发风控禁抽
                          </span>
                        )}
                      </td>
                      <td>
                        <span className={`l-badge ${item.pricing_mode === 'MANUAL_APPROVED' ? 'amber' : 'blue'}`}>
                          {item.pricing_mode === 'MANUAL_APPROVED' ? '人工锁价' : '自动同步'}
                        </span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          {item.mappings.map((m) => (
                            <div
                              key={m.id}
                              style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, flexWrap: 'wrap' }}
                            >
                              <span className={`l-badge ${m.is_enabled ? 'gray' : 'red'}`}>{m.source_code}</span>
                              <code style={{ fontSize: 11, color: '#475569' }}>{m.external_key}</code>
                              {canWriteOracle && (
                                <>
                                  <button
                                    type="button"
                                    className="l-btn"
                                    style={{ padding: '1px 6px', fontSize: 11 }}
                                    onClick={() =>
                                      openMappingModal({
                                        skuId: item.sku_id,
                                        sourceCode: m.source_code,
                                        externalKey: m.external_key,
                                        enabled: m.is_enabled,
                                      })
                                    }
                                  >
                                    编辑
                                  </button>
                                  <button
                                    type="button"
                                    className="l-btn"
                                    style={{ padding: '1px 6px', fontSize: 11, color: '#dc2626' }}
                                    onClick={() =>
                                      requestDeleteMapping(item.sku_code, m.id, m.source_code, m.external_key)
                                    }
                                  >
                                    移除
                                  </button>
                                </>
                              )}
                            </div>
                          ))}
                        </div>
                      </td>
                      <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                        {formatMicroUSDPrice(item.base_fmv_micro_usd)}
                      </td>
                      <td>
                        {item.latest_ref_micro_usd > 0 ? (
                          <div>
                            <span style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                              {formatMicroUSDPrice(item.latest_ref_micro_usd)}
                            </span>
                            {item.has_delta && (
                              <span
                                className={`l-badge ${deltaIsDanger ? 'red' : item.delta_bps > 0 ? 'amber' : 'green'}`}
                                style={{ marginLeft: 6 }}
                              >
                                {formatDeltaBps(item.delta_bps)}
                              </span>
                            )}
                            <div style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                              {item.latest_source_code} · {fmtTime(item.latest_observed_at)}
                            </div>
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8', fontSize: 12 }}>尚无抓取报价</span>
                        )}
                      </td>
                      <td>
                        <span className={ab.cls}>{ab.label}</span>
                        {item.latest_reject_reason && (
                          <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{item.latest_reject_reason}</div>
                        )}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="l-btn primary"
                            onClick={() =>
                              setHistoryTarget({
                                skuId: item.sku_id,
                                skuCode: item.sku_code,
                                skuName: item.sku_name,
                              })
                            }
                          >
                            历史行情
                          </button>
                          {canWriteOracle && (
                            <button
                              type="button"
                              className="l-btn"
                              onClick={() => openMappingModal({ skuId: item.sku_id })}
                            >
                              + 加源
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SKU Historical Price Chart & Reverse-Chronological Logs Modal */}
      {historyTarget && (
        <SKUPriceHistoryModal
          skuId={historyTarget.skuId}
          skuCode={historyTarget.skuCode}
          skuName={historyTarget.skuName}
          onClose={() => setHistoryTarget(null)}
        />
      )}

      {/* Mapping Add / Edit Modal */}
      {mapModalOpen && (
        <div className="luka-modal-backdrop" onClick={() => setMapModalOpen(false)}>
          <div className="luka-modal" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>新增 / 编辑外部行情源映射</h3>
              <button type="button" className="l-btn" onClick={() => setMapModalOpen(false)}>
                关闭
              </button>
            </div>
            <div className="luka-modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {mapErr && <div className="luka-alert err">{mapErr}</div>}
              <div>
                <label className="luka-field-label">商品 SKU ID<span className="luka-req">*</span></label>
                <input
                  type="text"
                  className="l-input"
                  placeholder="输入单卡或评级卡的 SKU ID"
                  value={mapSkuId}
                  onChange={(e) => setMapSkuId(e.target.value)}
                />
              </div>
              <div>
                <label className="luka-field-label">外部行情数据平台<span className="luka-req">*</span></label>
                <select className="l-select" value={mapSource} onChange={(e) => setMapSource(e.target.value)}>
                  {ORACLE_SOURCE_CODES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="luka-field-label">外部平台商品编号 / 索引键<span className="luka-req">*</span></label>
                <input
                  type="text"
                  className="l-input"
                  placeholder="例如 pkm-sv2a-165-psa10"
                  value={mapExtKey}
                  onChange={(e) => setMapExtKey(e.target.value)}
                />
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <input
                  type="checkbox"
                  checked={mapEnabled}
                  onChange={(e) => setMapEnabled(e.target.checked)}
                />
                启用该通道自动抓取
              </label>
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="l-btn" onClick={() => setMapModalOpen(false)}>
                取消
              </button>
              <button type="button" className="l-btn primary" onClick={submitMappingDraft}>
                下一步：二次确认
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Batch Evidence Modal */}
      {evidenceOpen && (
        <div className="luka-modal-backdrop" onClick={() => setEvidenceOpen(false)}>
          <div className="luka-modal" style={{ maxWidth: 920, width: '94vw', maxHeight: '88vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>最近抓价批次与裁决证据</h3>
              <button type="button" className="l-btn" onClick={() => setEvidenceOpen(false)}>
                关闭
              </button>
            </div>
            <div className="luka-modal-body" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>选择抓价批次：</span>
                <select
                  className="l-select"
                  style={{ minWidth: 320 }}
                  value={selectedBatchId}
                  onChange={(e) => void handleSelectBatch(e.target.value)}
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batch_no} · {b.source_scope} · {b.status}（采集 {b.observed_count} / 采纳 {b.resolved_count}）
                    </option>
                  ))}
                </select>
              </div>
              <div className="luka-table-wrap">
                <table className="luka-table">
                  <thead>
                    <tr>
                      <th>时间</th>
                      <th>商品</th>
                      <th>平台</th>
                      <th>原始价</th>
                      <th>折合美元</th>
                      <th>裁决状态</th>
                    </tr>
                  </thead>
                  <tbody>
                    {observations.length === 0 ? (
                      <tr>
                        <td colSpan={6} style={{ textAlign: 'center', color: '#94a3b8', padding: 20 }}>
                          暂无该批次观测证据
                        </td>
                      </tr>
                    ) : (
                      observations.map((o) => {
                        const ab = adjBadge(o.adjudication_status);
                        return (
                          <tr key={o.id}>
                            <td style={{ fontSize: 12 }}>{fmtTime(o.observed_at)}</td>
                            <td>
                              <div style={{ fontWeight: 600 }}>{o.sku_code}</div>
                              <div style={{ fontSize: 11, color: '#64748b' }}>{o.sku_name}</div>
                            </td>
                            <td>
                              <span className="l-badge gray">{o.source_code}</span>
                            </td>
                            <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                              {formatRawQuotePrice(o.quote_currency, o.raw_price_minor)}
                            </td>
                            <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                              {formatMicroUSDPrice(o.normalized_micro_usd)}
                            </td>
                            <td>
                              <span className={ab.cls}>{ab.label}</span>
                              {o.reject_reason && (
                                <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{o.reject_reason}</div>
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
          </div>
        </div>
      )}

      {pendingConfirm && (
        <ConfirmActionModal action={pendingConfirm} onClose={() => setPendingConfirm(null)} />
      )}
    </div>
  );
}
