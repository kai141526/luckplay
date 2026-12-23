import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  formatMicroUSDPrice,
  formatRawQuotePrice,
  jobOpsApi,
  validateHistoryDateRange,
  type SKUHistoryDailyPoint,
  type SKUPriceHistoryDTO,
} from './jobOpsApi';

interface Props {
  skuId: string;
  skuCode: string;
  skuName: string;
  onClose: () => void;
}

const SOURCE_PALETTE = [
  '#10b981', // emerald
  '#8b5cf6', // violet
  '#f97316', // orange
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#6366f1', // indigo
  '#84cc16', // lime
  '#14b8a6', // teal
];

function statusBadge(st: string): string {
  switch (st) {
    case 'SELECTED':
      return 'l-badge green';
    case 'IGNORED_MANUAL':
      return 'l-badge amber';
    case 'REJECTED':
      return 'l-badge red';
    default:
      return 'l-badge gray';
  }
}

function statusLabel(st: string): string {
  switch (st) {
    case 'SELECTED':
      return '已采纳';
    case 'IGNORED_MANUAL':
      return '人工锁价旁路';
    case 'REJECTED':
      return '已驳回';
    default:
      return st || '—';
  }
}

export function SKUPriceHistoryModal({ skuId, skuCode, skuName, onClose }: Props) {
  const [rangeMode, setRangeMode] = useState<'7d' | '14d' | 'custom'>('7d');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [rangeErr, setRangeErr] = useState<string | null>(null);

  const [logSourceFilter, setLogSourceFilter] = useState('ALL');
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<SKUPriceHistoryDTO | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [hiddenSources, setHiddenSources] = useState<Record<string, boolean>>({});
  const [selectedDay, setSelectedDay] = useState<string | null>(null);

  const fetchHistory = useCallback(
    async (opts: {
      mode: '7d' | '14d' | 'custom';
      from?: string;
      to?: string;
      source?: string;
      nextPage?: number;
    }) => {
      setLoading(true);
      setErrMsg(null);
      try {
        const res = await jobOpsApi.getSKUPriceHistory(skuId, {
          days: opts.mode === '14d' ? 14 : 7,
          from: opts.mode === 'custom' ? opts.from : undefined,
          to: opts.mode === 'custom' ? opts.to : undefined,
          source_code: opts.source && opts.source !== 'ALL' ? opts.source : undefined,
          page: opts.nextPage ?? 1,
          page_size: pageSize,
        });
        setData(res);
        setFromDate(res.from_date);
        setToDate(res.to_date);
        if (res.daily_series.length > 0) {
          setSelectedDay((prev) =>
            prev && res.daily_series.some((d) => d.day === prev)
              ? prev
              : res.daily_series[res.daily_series.length - 1].day,
          );
        } else {
          setSelectedDay(null);
        }
      } catch (e) {
        setErrMsg(e instanceof Error ? e.message : String(e));
      } finally {
        setLoading(false);
      }
    },
    [skuId],
  );

  useEffect(() => {
    void fetchHistory({ mode: '7d', source: 'ALL', nextPage: 1 });
  }, [fetchHistory]);

  function handlePresetRange(preset: '7d' | '14d') {
    setRangeMode(preset);
    setRangeErr(null);
    setPage(1);
    void fetchHistory({ mode: preset, source: logSourceFilter, nextPage: 1 });
  }

  function handleApplyCustomRange() {
    const err = validateHistoryDateRange(fromDate, toDate);
    if (err) {
      setRangeErr(err);
      return;
    }
    setRangeErr(null);
    setRangeMode('custom');
    setPage(1);
    void fetchHistory({ mode: 'custom', from: fromDate, to: toDate, source: logSourceFilter, nextPage: 1 });
  }

  function handleSourceFilterChange(nextSrc: string) {
    setLogSourceFilter(nextSrc);
    setPage(1);
    void fetchHistory({
      mode: rangeMode,
      from: fromDate,
      to: toDate,
      source: nextSrc,
      nextPage: 1,
    });
  }

  function handlePageChange(nextPage: number) {
    setPage(nextPage);
    void fetchHistory({
      mode: rangeMode,
      from: fromDate,
      to: toDate,
      source: logSourceFilter,
      nextPage,
    });
  }

  const sourceColorMap = useMemo(() => {
    const map: Record<string, string> = {};
    (data?.sources ?? []).forEach((src, i) => {
      map[src] = SOURCE_PALETTE[i % SOURCE_PALETTE.length];
    });
    return map;
  }, [data?.sources]);

  // Compute SVG chart geometry purely from visible series + current FMV baseline
  const chartGeom = useMemo(() => {
    const series = data?.daily_series ?? [];
    if (series.length === 0) return null;

    const values: number[] = [];
    if (data?.sku.base_fmv_micro_usd && data.sku.base_fmv_micro_usd > 0) {
      values.push(data.sku.base_fmv_micro_usd);
    }
    for (const pt of series) {
      if (pt.resolved_micro_usd && pt.resolved_micro_usd > 0) values.push(pt.resolved_micro_usd);
      for (const [src, v] of Object.entries(pt.by_source ?? {})) {
        if (!hiddenSources[src] && v > 0) values.push(v);
      }
    }
    if (values.length === 0) return null;

    let minV = Math.min(...values);
    let maxV = Math.max(...values);
    if (minV === maxV) {
      minV = Math.max(0, Math.floor(minV * 0.9));
      maxV = Math.ceil(maxV * 1.1) + 1_000_000;
    } else {
      const pad = Math.floor((maxV - minV) * 0.12);
      minV = Math.max(0, minV - pad);
      maxV = maxV + pad;
    }

    const width = 760;
    const height = 250;
    const padL = 68;
    const padR = 24;
    const padT = 18;
    const padB = 34;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;

    const xAt = (idx: number) =>
      series.length === 1 ? padL + plotW / 2 : padL + (idx / (series.length - 1)) * plotW;
    const yAt = (v: number) => padT + plotH - ((v - minV) / (maxV - minV)) * plotH;

    const yTicks = [0, 1, 2, 3, 4].map((i) => {
      const v = minV + Math.round(((maxV - minV) * i) / 4);
      return { v, y: yAt(v) };
    });

    return { width, height, padL, padR, padT, padB, plotW, plotH, minV, maxV, xAt, yAt, yTicks, series };
  }, [data, hiddenSources]);

  const activeDayPoint: SKUHistoryDailyPoint | null = useMemo(() => {
    if (!data || !selectedDay) return null;
    return data.daily_series.find((d) => d.day === selectedDay) ?? null;
  }, [data, selectedDay]);

  const totalPages = Math.max(1, Math.ceil((data?.logs.total ?? 0) / pageSize));

  return (
    <div className="luka-modal-backdrop" onClick={onClose}>
      <div
        className="luka-modal"
        style={{ maxWidth: 960, width: '95vw', maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="luka-modal-head">
          <div>
            <h3 style={{ margin: 0 }}>
              历史行情曲线与抓价记录 · {skuCode}
            </h3>
            <div style={{ fontSize: 12, color: '#64748b', marginTop: 4 }}>
              {skuName}
              {data && (
                <>
                  {' · '}当前在售 FMV：<strong>{formatMicroUSDPrice(data.sku.base_fmv_micro_usd)}</strong>
                  {' · '}
                  <span className={`l-badge ${data.sku.pricing_mode === 'MANUAL_APPROVED' ? 'amber' : 'blue'}`}>
                    {data.sku.pricing_mode === 'MANUAL_APPROVED' ? '人工锁价' : '自动同步'}
                  </span>
                </>
              )}
            </div>
          </div>
          <button type="button" className="l-btn" onClick={onClose}>
            关闭
          </button>
        </div>

        <div className="luka-modal-body" style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Time Range Bar */}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`l-btn ${rangeMode === '7d' ? 'primary' : ''}`}
                onClick={() => handlePresetRange('7d')}
              >
                最近 7 天
              </button>
              <button
                type="button"
                className={`l-btn ${rangeMode === '14d' ? 'primary' : ''}`}
                onClick={() => handlePresetRange('14d')}
              >
                最近 14 天
              </button>
              <span style={{ fontSize: 12, color: '#94a3b8', marginLeft: 4 }}>自定义范围（≤90天）：</span>
              <input
                type="date"
                className="l-input"
                style={{ width: 142 }}
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
              />
              <span>~</span>
              <input
                type="date"
                className="l-input"
                style={{ width: 142 }}
                value={toDate}
                onChange={(e) => setToDate(e.target.value)}
              />
              <button type="button" className="l-btn" onClick={handleApplyCustomRange}>
                查询
              </button>
            </div>
            <span className="luka-field-hint" style={{ margin: 0 }}>
              按天聚合 · 单次查询上限 90 天
            </span>
          </div>

          {rangeErr && <div className="luka-alert err">{rangeErr}</div>}
          {errMsg && <div className="luka-alert err">{errMsg}</div>}

          {/* Multi-Source Line Chart */}
          <div style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 14, background: '#ffffff' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              <strong style={{ fontSize: 13 }}>按天价格走势（点击渠道图例可显隐对比，点击日期点查看当日明细）</strong>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 12 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ width: 14, height: 3, background: '#2563eb', display: 'inline-block' }} />
                  平台采纳参考价
                </span>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span style={{ width: 14, height: 0, borderTop: '2px dashed #d97706', display: 'inline-block' }} />
                  当前在售 FMV
                </span>
                {(data?.sources ?? []).map((src) => {
                  const isHidden = !!hiddenSources[src];
                  const color = sourceColorMap[src];
                  return (
                    <button
                      key={src}
                      type="button"
                      onClick={() => setHiddenSources((prev) => ({ ...prev, [src]: !prev[src] }))}
                      style={{
                        border: `1px solid ${isHidden ? '#cbd5e1' : color}`,
                        background: isHidden ? '#f8fafc' : '#ffffff',
                        color: isHidden ? '#94a3b8' : '#1e293b',
                        borderRadius: 999,
                        padding: '2px 10px',
                        fontSize: 11,
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 5,
                        textDecoration: isHidden ? 'line-through' : 'none',
                      }}
                    >
                      <span style={{ width: 8, height: 8, borderRadius: '50%', background: isHidden ? '#cbd5e1' : color }} />
                      {src}
                    </button>
                  );
                })}
              </div>
            </div>

            {loading ? (
              <div style={{ padding: '48px 0', textAlign: 'center', color: '#64748b', fontSize: 13 }}>
                正在加载历史行情曲线...
              </div>
            ) : !chartGeom ? (
              <div style={{ padding: '48px 0', textAlign: 'center', color: '#64748b', fontSize: 13 }}>
                所选时间范围内暂无抓价记录。
              </div>
            ) : (
              <div style={{ width: '100%', overflowX: 'auto' }}>
                <svg
                  viewBox={`0 0 ${chartGeom.width} ${chartGeom.height}`}
                  style={{ width: '100%', minWidth: 560, height: 'auto', display: 'block' }}
                >
                  {/* Horizontal grid & Y axis ticks */}
                  {chartGeom.yTicks.map((tk, idx) => (
                    <g key={idx}>
                      <line
                        x1={chartGeom.padL}
                        y1={tk.y}
                        x2={chartGeom.width - chartGeom.padR}
                        y2={tk.y}
                        stroke="#e2e8f0"
                        strokeDasharray="3 3"
                      />
                      <text x={chartGeom.padL - 8} y={tk.y + 4} textAnchor="end" fontSize="11" fill="#64748b">
                        {formatMicroUSDPrice(tk.v)}
                      </text>
                    </g>
                  ))}

                  {/* Current FMV horizontal reference line */}
                  {data && data.sku.base_fmv_micro_usd > 0 && (
                    <line
                      x1={chartGeom.padL}
                      y1={chartGeom.yAt(data.sku.base_fmv_micro_usd)}
                      x2={chartGeom.width - chartGeom.padR}
                      y2={chartGeom.yAt(data.sku.base_fmv_micro_usd)}
                      stroke="#d97706"
                      strokeWidth="1.5"
                      strokeDasharray="6 4"
                    />
                  )}

                  {/* Per-source dynamic dashed curves */}
                  {(data?.sources ?? []).map((src) => {
                    if (hiddenSources[src]) return null;
                    const pts = chartGeom.series
                      .map((d, i) => {
                        const v = d.by_source?.[src];
                        return v && v > 0 ? `${chartGeom.xAt(i)},${chartGeom.yAt(v)}` : null;
                      })
                      .filter(Boolean) as string[];
                    if (pts.length === 0) return null;
                    const color = sourceColorMap[src];
                    return (
                      <g key={src}>
                        {pts.length >= 2 && (
                          <polyline
                            fill="none"
                            stroke={color}
                            strokeWidth="1.75"
                            strokeDasharray="4 3"
                            points={pts.join(' ')}
                          />
                        )}
                        {chartGeom.series.map((d, i) => {
                          const v = d.by_source?.[src];
                          if (!v || v <= 0) return null;
                          return (
                            <circle
                              key={`${src}-${d.day}`}
                              cx={chartGeom.xAt(i)}
                              cy={chartGeom.yAt(v)}
                              r={3}
                              fill={color}
                            />
                          );
                        })}
                      </g>
                    );
                  })}

                  {/* Primary Resolved Reference Price solid bold curve */}
                  {(() => {
                    const resolvedPts = chartGeom.series
                      .map((d, i) =>
                        d.resolved_micro_usd && d.resolved_micro_usd > 0
                          ? `${chartGeom.xAt(i)},${chartGeom.yAt(d.resolved_micro_usd)}`
                          : null,
                      )
                      .filter(Boolean) as string[];
                    return (
                      <>
                        {resolvedPts.length >= 2 && (
                          <polyline
                            fill="none"
                            stroke="#2563eb"
                            strokeWidth="2.8"
                            points={resolvedPts.join(' ')}
                          />
                        )}
                        {chartGeom.series.map((d, i) => {
                          const x = chartGeom.xAt(i);
                          const isSelected = d.day === selectedDay;
                          const y =
                            d.resolved_micro_usd && d.resolved_micro_usd > 0
                              ? chartGeom.yAt(d.resolved_micro_usd)
                              : null;
                          return (
                            <g key={d.day} style={{ cursor: 'pointer' }} onClick={() => setSelectedDay(d.day)}>
                              {isSelected && (
                                <line
                                  x1={x}
                                  y1={chartGeom.padT}
                                  x2={x}
                                  y2={chartGeom.height - chartGeom.padB}
                                  stroke="#93c5fd"
                                  strokeWidth="1.5"
                                />
                              )}
                              {y !== null && (
                                <circle
                                  cx={x}
                                  cy={y}
                                  r={isSelected ? 6 : 4}
                                  fill={isSelected ? '#1d4ed8' : '#2563eb'}
                                  stroke="#ffffff"
                                  strokeWidth="2"
                                />
                              )}
                              {(chartGeom.series.length <= 14 || i % Math.ceil(chartGeom.series.length / 10) === 0 || i === chartGeom.series.length - 1) && (
                                <text
                                  x={x}
                                  y={chartGeom.height - 10}
                                  textAnchor="middle"
                                  fontSize="11"
                                  fill={isSelected ? '#1d4ed8' : '#64748b'}
                                  fontWeight={isSelected ? 700 : 400}
                                >
                                  {d.day.slice(5)}
                                </text>
                              )}
                            </g>
                          );
                        })}
                      </>
                    );
                  })()}
                </svg>
              </div>
            )}

            {/* Selected Day Breakdown */}
            {activeDayPoint && (
              <div
                style={{
                  marginTop: 10,
                  padding: '10px 12px',
                  borderRadius: 8,
                  background: '#f8fafc',
                  display: 'flex',
                  gap: 14,
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  fontSize: 12,
                }}
              >
                <strong>{activeDayPoint.day} 当日行情快照：</strong>
                <span>
                  采纳参考价：
                  <strong style={{ color: '#1d4ed8' }}>
                    {activeDayPoint.resolved_micro_usd ? formatMicroUSDPrice(activeDayPoint.resolved_micro_usd) : '—'}
                  </strong>
                  {activeDayPoint.resolved_source ? `（${activeDayPoint.resolved_source}）` : ''}
                </span>
                {Object.entries(activeDayPoint.by_source ?? {}).map(([src, val]) => (
                  <span key={src} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: sourceColorMap[src] || '#64748b' }} />
                    {src}: <strong>{formatMicroUSDPrice(val)}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Reverse-Chronological Paged Capture Logs */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, flexWrap: 'wrap', gap: 8 }}>
              <strong style={{ fontSize: 13 }}>
                抓价明细流水（按时间倒序 · 共 {data?.logs.total ?? 0} 条）
              </strong>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ fontSize: 12, color: '#64748b' }}>按平台筛选：</span>
                <select
                  className="l-select"
                  style={{ width: 160 }}
                  value={logSourceFilter}
                  onChange={(e) => handleSourceFilterChange(e.target.value)}
                >
                  <option value="ALL">全部平台</option>
                  {(data?.sources ?? []).map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>抓价时间</th>
                    <th>数据平台</th>
                    <th>原始报价</th>
                    <th>折合美元</th>
                    <th>品相 / 在售</th>
                    <th>比价结论</th>
                    <th>批次号</th>
                  </tr>
                </thead>
                <tbody>
                  {!data || data.logs.items.length === 0 ? (
                    <tr>
                      <td colSpan={7} style={{ textAlign: 'center', color: '#94a3b8', padding: 24 }}>
                        暂无抓价流水记录
                      </td>
                    </tr>
                  ) : (
                    data.logs.items.map((row) => (
                      <tr key={row.id}>
                        <td style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                          {new Date(row.observed_at).toLocaleString()}
                        </td>
                        <td>
                          <span className="l-badge gray">{row.source_code}</span>
                        </td>
                        <td style={{ fontFamily: 'monospace', fontSize: 12 }}>
                          {formatRawQuotePrice(row.quote_currency, row.raw_price_minor)}
                        </td>
                        <td style={{ fontFamily: 'monospace', fontWeight: 600 }}>
                          {formatMicroUSDPrice(row.normalized_micro_usd)}
                        </td>
                        <td style={{ fontSize: 12, color: '#475569' }}>
                          {row.grade_entity
                            ? `${row.grade_entity} ${row.grade_score || ''} ${row.grade_label || ''}`.trim()
                            : row.condition_grade
                              ? `品相 ${row.condition_grade}`
                              : '标准'}
                          {' · '}
                          {row.in_stock ? `在售(${row.listing_count})` : '无货'}
                        </td>
                        <td>
                          <span className={statusBadge(row.adjudication_status)}>
                            {statusLabel(row.adjudication_status)}
                          </span>
                          {row.reject_reason && (
                            <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 2 }}>{row.reject_reason}</div>
                          )}
                        </td>
                        <td style={{ fontFamily: 'monospace', fontSize: 11, color: '#64748b' }}>{row.batch_no}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {data && data.logs.total > pageSize && (
              <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 10, marginTop: 10, fontSize: 12 }}>
                <span style={{ color: '#64748b' }}>
                  第 {page} / {totalPages} 页
                </span>
                <button
                  type="button"
                  className="l-btn"
                  disabled={page <= 1}
                  onClick={() => handlePageChange(page - 1)}
                >
                  上一页
                </button>
                <button
                  type="button"
                  className="l-btn"
                  disabled={page >= totalPages}
                  onClick={() => handlePageChange(page + 1)}
                >
                  下一页
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
