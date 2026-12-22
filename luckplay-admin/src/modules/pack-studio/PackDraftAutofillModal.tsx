import { useEffect, useState } from 'react';
import { adminFetch, type Site } from '../../app/api';
import {
  formatMinor,
  type AutofillDraftItem,
  type AutofillDraftResult,
  type AutofillFormFilter,
  type AutofillMode,
  type DraftTier,
  type WarehouseItem,
} from './types';

interface TierRuleFormRow {
  tier_code: string;
  label: string;
  minMajor: string;
  maxMajor: string;
  maxCount: number;
}

interface PackDraftAutofillModalProps {
  open: boolean;
  packId: string;
  site: Site | null;
  warehouses: WarehouseItem[];
  defaultWarehouseId: string;
  ipCode: string;
  ipDisplayName: string;
  tiers: DraftTier[];
  onClose: () => void;
  onApply: (items: AutofillDraftItem[], mode: AutofillMode, warehouseId: string) => void;
}

function buildDefaultRules(tiers: DraftTier[]): TierRuleFormRow[] {
  const presets: Array<{ min: string; max: string; cap: number }> = [
    { min: '1000', max: '', cap: 3 },
    { min: '300', max: '999.99', cap: 6 },
    { min: '80', max: '299.99', cap: 10 },
    { min: '1', max: '79.99', cap: 15 },
    { min: '1', max: '49.99', cap: 15 },
    { min: '1', max: '29.99', cap: 15 },
  ];
  return tiers.map((t, idx) => {
    const p = presets[idx] ?? { min: '1', max: '', cap: 10 };
    return {
      tier_code: t.tier_code,
      label: t.label || t.tier_code,
      minMajor: p.min,
      maxMajor: p.max,
      maxCount: p.cap,
    };
  });
}

export function PackDraftAutofillModal({
  open,
  packId,
  site,
  warehouses,
  defaultWarehouseId,
  ipCode,
  ipDisplayName,
  tiers,
  onClose,
  onApply,
}: PackDraftAutofillModalProps) {
  const decimals = site?.display_decimals ?? 2;
  const currency = site?.currency ?? 'THB';
  const scale = 10 ** decimals;

  const [warehouseId, setWarehouseId] = useState(defaultWarehouseId);
  const [formFilter, setFormFilter] = useState<AutofillFormFilter>('ALL');
  const [mode, setMode] = useState<AutofillMode>('REPLACE');
  const [rules, setRules] = useState<TierRuleFormRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [errMsg, setErrMsg] = useState<string | null>(null);
  const [result, setResult] = useState<AutofillDraftResult | null>(null);

  useEffect(() => {
    if (!open) return;
    const initWh = defaultWarehouseId || warehouses[0]?.id || '';
    const initRules = buildDefaultRules(tiers);
    setWarehouseId(initWh);
    setFormFilter('ALL');
    setMode('REPLACE');
    setRules(initRules);
    setErrMsg(null);
    setResult(null);
    if (packId && site && initWh && initRules.length > 0) {
      void runPreview(initWh, 'ALL', 'REPLACE', initRules);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, packId]);

  async function runPreview(
    whId = warehouseId,
    ff = formFilter,
    md = mode,
    ruleRows = rules,
  ) {
    if (!site || !packId || !whId) {
      setErrMsg('请先选择有效的履约主仓。');
      return;
    }
    setLoading(true);
    setErrMsg(null);
    try {
      const payloadRules = ruleRows.map((r) => {
        const minNum = r.minMajor.trim() === '' ? 0 : Number(r.minMajor);
        const maxTrim = r.maxMajor.trim();
        const maxNum = maxTrim === '' ? null : Number(maxTrim);
        if (!Number.isFinite(minNum) || minNum < 0) {
          throw new Error(`档位 ${r.tier_code} 最低 FMV 无效`);
        }
        if (maxNum != null && (!Number.isFinite(maxNum) || maxNum < minNum)) {
          throw new Error(`档位 ${r.tier_code} 最高 FMV 不能低于最低 FMV`);
        }
        return {
          tier_code: r.tier_code,
          fmv_min_minor: Math.round(minNum * scale),
          fmv_max_minor: maxNum == null ? null : Math.round(maxNum * scale),
          max_count: Math.min(30, Math.max(1, Math.floor(Number(r.maxCount) || 1))),
        };
      });

      const res = await adminFetch<AutofillDraftResult>(
        `/api/v1/admin/packs/${packId}/autofill-draft`,
        {
          method: 'POST',
          body: JSON.stringify({
            site_code: site.site_code,
            warehouse_id: whId,
            form_filter: ff,
            mode: md,
            tier_rules: payloadRules,
          }),
        },
      );
      setResult(res);
    } catch (err) {
      setResult(null);
      setErrMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  if (!open) return null;

  const excludedTotal = result
    ? result.excluded_stats.disabled_for_gacha +
      result.excluded_stats.unselected_source +
      result.excluded_stats.low_stock_or_singleton +
      result.excluded_stats.price_expired +
      result.excluded_stats.missing_image
    : 0;
  const hasZeroTier = result
    ? rules.some((r) => (result.tier_counts[r.tier_code] ?? 0) === 0)
    : false;

  return (
    <div
      className="luka-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pack-autofill-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="luka-dialog"
        style={{ maxWidth: 820, maxHeight: '90vh', display: 'flex', flexDirection: 'column' }}
      >
        <div className="luka-sku-picker-head">
          <div className="luka-actions-row">
            <h2 id="pack-autofill-title" style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>
              ✨ 按规则一键填充草稿（S2.6 辅助工具）
            </h2>
            <span className="l-badge blue">
              自动锁定卡包 IP：{ipDisplayName || ipCode} ({ipCode})
            </span>
          </div>
          <button type="button" className="luka-btn sm" onClick={onClose} aria-label="关闭弹窗">
            ✕
          </button>
        </div>

        <div style={{ padding: '12px 16px', overflowY: 'auto', display: 'grid', gap: 12 }}>
          <div
            style={{
              padding: '9px 12px',
              borderRadius: 8,
              background: '#EFF6FF',
              border: '1px solid #BFDBFE',
              fontSize: 12.5,
              color: '#1E3A8A',
              lineHeight: 1.5,
            }}
          >
            <strong>安全红线提示：</strong>本工具<strong>仅只读筛选当前可入池 SKU 并一次性回填到草稿清单</strong>
            供运营逐卡审查与微调，<strong>绝不自动发布</strong>、<strong>绝不动态绑定线上奖池</strong>；未显式选源 /
            现货 &lt;= 5 / 孤品 / 缺正图 / 核准价过期 / 跨 IP SKU 均由服务端自动剔除。
          </div>

          <div className="luka-form-grid" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
            <label>
              <span>履约主仓（已映射至 {site?.site_code}）</span>
              <select
                className="luka-select"
                value={warehouseId}
                onChange={(e) => setWarehouseId(e.target.value)}
              >
                {warehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.warehouse_code} · {w.warehouse_name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span>卡牌形态筛选</span>
              <select
                className="luka-select"
                value={formFilter}
                onChange={(e) => setFormFilter(e.target.value as AutofillFormFilter)}
              >
                <option value="ALL">全部形态（评级卡 + 裸卡）</option>
                <option value="GRADED">仅已评级（评级卡）</option>
                <option value="RAW">仅未评级（裸卡）</option>
              </select>
            </label>
            <label>
              <span>草稿回填方式</span>
              <select
                className="luka-select"
                value={mode}
                onChange={(e) => setMode(e.target.value as AutofillMode)}
              >
                <option value="REPLACE">替换当前草稿 SKU 清单</option>
                <option value="MERGE">合并追加至当前草稿（自动去重）</option>
              </select>
            </label>
          </div>

          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>目标档位（高档优先防重）</th>
                  <th>核准 FMV 区间（{currency}）</th>
                  <th style={{ width: 110 }}>最多拉取（1~30）</th>
                  <th>可入池命中预览</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((r, idx) => {
                  const cnt = result ? (result.tier_counts[r.tier_code] ?? 0) : null;
                  const tone = cnt == null ? 'gray' : cnt === 0 ? 'red' : cnt < r.maxCount ? 'amber' : 'green';
                  return (
                    <tr key={r.tier_code + idx}>
                      <td>
                        <strong>{r.tier_code}</strong>{' '}
                        <span style={{ color: '#525252', fontSize: 12 }}>({r.label})</span>
                      </td>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            className="luka-input luka-num-nowrap"
                            style={{ height: 28, width: 110 }}
                            value={r.minMajor}
                            placeholder="最低"
                            onChange={(e) => {
                              const v = e.target.value;
                              setRules((prev) => prev.map((x, i) => (i === idx ? { ...x, minMajor: v } : x)));
                            }}
                          />
                          <span style={{ color: '#737373' }}>~</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            className="luka-input luka-num-nowrap"
                            style={{ height: 28, width: 110 }}
                            value={r.maxMajor}
                            placeholder="不限"
                            onChange={(e) => {
                              const v = e.target.value;
                              setRules((prev) => prev.map((x, i) => (i === idx ? { ...x, maxMajor: v } : x)));
                            }}
                          />
                        </div>
                      </td>
                      <td>
                        <input
                          type="number"
                          min={1}
                          max={30}
                          className="luka-input luka-num-nowrap"
                          style={{ height: 28, width: 88 }}
                          value={r.maxCount}
                          onChange={(e) => {
                            const cap = Math.min(30, Math.max(1, Number(e.target.value) || 1));
                            setRules((prev) => prev.map((x, i) => (i === idx ? { ...x, maxCount: cap } : x)));
                          }}
                        />
                      </td>
                      <td>
                        <span className={`l-badge ${tone}`}>
                          {cnt == null ? '待试算' : `命中 ${cnt} / ${r.maxCount} 张`}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="luka-actions-row" style={{ justifyContent: 'space-between' }}>
            <button
              type="button"
              className="luka-btn sm primary"
              disabled={loading || !warehouseId}
              onClick={() => void runPreview()}
            >
              {loading ? '正在按规则只读检索...' : '按当前规则刷新命中预览'}
            </button>
            {result && (
              <span style={{ fontSize: 12, color: '#525252' }}>
                扫描 {result.scanned_total} 款 · 自动剔除 {excludedTotal} 款不可入池 SKU（未选源{' '}
                {result.excluded_stats.unselected_source} / 现货&lt;=5或孤品{' '}
                {result.excluded_stats.low_stock_or_singleton} / 价格过期或未核{' '}
                {result.excluded_stats.price_expired} / 缺正图 {result.excluded_stats.missing_image} / 禁入池{' '}
                {result.excluded_stats.disabled_for_gacha}）
              </span>
            )}
          </div>

          {errMsg && <div className="luka-toast is-err">{errMsg}</div>}

          {result && result.tier_warnings.length > 0 && (
            <div
              style={{
                padding: '8px 12px',
                borderRadius: 8,
                background: hasZeroTier ? '#FEF2F2' : '#FFFBEB',
                border: `1px solid ${hasZeroTier ? '#FECACA' : '#FDE68A'}`,
                fontSize: 12.5,
                color: hasZeroTier ? '#991B1B' : '#92400E',
              }}
            >
              <strong>档位缺口提醒（严禁静默折叠概率）：</strong>
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                {result.tier_warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {result && (
            <div>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
                拟回填草稿明细预览（共 {result.items.length} 张，回填后可在主界面逐卡删改与改档）
              </div>
              {result.items.length === 0 ? (
                <div style={{ fontSize: 12.5, color: '#991B1B' }}>
                  当前规则未命中任何可入池 SKU，请放宽 FMV 区间或检查仓库选源与核准价。
                </div>
              ) : (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, maxHeight: 150, overflowY: 'auto' }}>
                  {result.items.map((it) => (
                    <span key={it.sku_id} className="l-badge blue">
                      {it.tier_code} · {it.sku_display_name || it.sku_code} · {it.currency}{' '}
                      {formatMinor(it.approved_fmv_minor, decimals)} (可用 {it.available_qty})
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="luka-sku-picker-foot">
          <span style={{ fontSize: 12, color: '#525252' }}>
            点击右侧按钮仅回填草稿，需人工审查并通过 5.5% 净毛利校验后手动保存与发布。
          </span>
          <div className="luka-actions-row">
            <button type="button" className="luka-btn sm" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="luka-btn sm primary"
              disabled={!result || result.items.length === 0 || loading}
              onClick={() => {
                if (result && result.items.length > 0) {
                  onApply(result.items, mode, warehouseId);
                }
              }}
            >
              回填到草稿供审查（不发布 · {result?.items.length ?? 0} 张）
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
