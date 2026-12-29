import { useEffect, useMemo, useState } from 'react';
import { adminFetch, type Site } from '../../app/api';
import { buildSkuPickerQueryParams, type PickerEligibility } from './helpers';
import { formatMinor, type PickerSKU, type SKUPagedResponse } from './types';

interface PackSkuPickerModalProps {
  open: boolean;
  site: Site | null;
  warehouseId: string;
  ipCode: string;
  ipDisplayName: string;
  inPackSkuIds: string[];
  onClose: () => void;
  onApply: (picked: PickerSKU[]) => void;
}

const GRADE_ENTITIES = ['PSA', 'BGS', 'CGC', 'SGC', 'TAG', 'ARS'] as const;

export function PackSkuPickerModal({
  open,
  site,
  warehouseId,
  ipCode,
  ipDisplayName,
  inPackSkuIds,
  onClose,
  onApply,
}: PackSkuPickerModalProps) {
  const [eligibility, setEligibility] = useState<PickerEligibility>('eligible');
  const [keyword, setKeyword] = useState('');
  const [fmvMin, setFmvMin] = useState('');
  const [fmvMax, setFmvMax] = useState('');
  const [isGraded, setIsGraded] = useState<'ALL' | 'true' | 'false'>('ALL');
  const [gradeEntity, setGradeEntity] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<10 | 20 | 50>(10);

  const [rows, setRows] = useState<PickerSKU[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const decimals = site?.display_decimals ?? 2;
  const currency = site?.currency ?? 'THB';
  const inPackSet = useMemo(() => new Set(inPackSkuIds), [inPackSkuIds]);
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  // Reset filters & selection when modal opens or IP changes
  useEffect(() => {
    if (!open) return;
    setEligibility('eligible');
    setSelectedIds([]);
    setPage(1);
  }, [open, ipCode, site?.site_code, warehouseId]);

  useEffect(() => {
    if (!open || !site?.site_code) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    const params = buildSkuPickerQueryParams({
      siteCode: site.site_code,
      warehouseId,
      eligibility,
      ipCode,
      keyword,
      fmvMin,
      fmvMax,
      isGraded,
      gradeEntity,
      page,
      pageSize,
      decimals,
    });

    adminFetch<SKUPagedResponse>(`/api/v1/admin/skus/picker?${params.toString()}`)
      .then((res) => {
        if (cancelled) return;
        setRows(res.items ?? []);
        setTotal(res.total ?? 0);
      })
      .catch((err) => {
        if (cancelled) return;
        setRows([]);
        setTotal(0);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, site?.site_code, warehouseId, ipCode, eligibility, keyword, fmvMin, fmvMax, isGraded, gradeEntity, page, pageSize, decimals]);

  if (!open) return null;

  // S2.5 iron rule: changing page / pageSize / any filter immediately clears selection!
  function updateFilter(fn: () => void) {
    fn();
    setPage(1);
    setSelectedIds([]);
  }

  function goToPage(nextPage: number) {
    const clamped = Math.min(Math.max(1, nextPage), totalPages);
    setPage(clamped);
    setSelectedIds([]);
  }

  function changePageSize(nextSize: 10 | 20 | 50) {
    setPageSize(nextSize);
    setPage(1);
    setSelectedIds([]);
  }

  function resetFilters() {
    setEligibility('eligible');
    setKeyword('');
    setFmvMin('');
    setFmvMax('');
    setIsGraded('ALL');
    setGradeEntity('');
    setPage(1);
    setSelectedIds([]);
  }

  const eligibleOnPage = rows.filter((r) => r.gacha_eligible !== false);
  const allPageSelected =
    eligibleOnPage.length > 0 && eligibleOnPage.every((r) => selectedSet.has(r.id));

  function toggleOne(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  function toggleAllOnPage() {
    if (allPageSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(eligibleOnPage.map((r) => r.id));
    }
  }

  function handleApply() {
    const picked = rows.filter((r) => selectedSet.has(r.id));
    if (picked.length === 0) return;
    onApply(picked);
    setSelectedIds([]);
  }

  function renderIneligibleLabel(r: PickerSKU) {
    if (r.gacha_eligible !== false) {
      const src = r.selected_supply_source === 'PREORDER_QUOTA' ? '先挂配额' : '现货可用';
      return (
        <span className="l-badge green">
          {src} {r.supply_available_qty != null ? r.supply_available_qty : ''}
        </span>
      );
    }
    const map: Record<string, string> = {
      DISABLED_FOR_GACHA: '禁入抽卡池',
      MISSING_FRONT_IMAGE: '缺少正面图',
      PRICE_UNRESOLVED_OR_EXPIRED: '缺核准价/已过期',
      SUPPLY_SOURCE_NOT_SELECTED: '未显式选源',
      INSUFFICIENT_POOL_ALLOCATED_STOCK: '可抽现货不足（≤5）',
      QUOTA_EXHAUSTED: '先挂配额耗尽',
      NO_ACTIVE_QUOTA_REVISION: '未启用先挂配额',
      QUOTA_REVISION_NOT_FOUND: '找不到当前配额版本',
      SINGLETON_FORBIDDEN_IN_VENDING: '先挂配额仅剩 1 件',
      INVALID_SUPPLY_SOURCE: '供给来源无效',
      QUOTA_REVISION_CLOSED: '配额修订已关闭',
    };
    const label = map[r.ineligible_reason ?? ''] ?? (r.ineligible_reason || '不可入池');
    return <span className="l-badge amber">{label}</span>;
  }

  const pageNumbers: number[] = [];
  const startP = Math.max(1, page - 2);
  const endP = Math.min(totalPages, startP + 4);
  for (let p = startP; p <= endP; p++) pageNumbers.push(p);

  return (
    <div
      className="luka-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ps-picker-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="luka-dialog luka-sku-picker-dialog">
        <div className="luka-sku-picker-head">
          <div className="luka-actions-row">
            <h2 id="ps-picker-title" style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>
              配置卡包奖池 SKU（分页筛选）
            </h2>
            <span className="l-badge blue">
              自动锁定卡包 IP：{ipDisplayName || ipCode || '未选'}
            </span>
          </div>
          <button type="button" className="luka-btn sm" onClick={onClose} aria-label="关闭弹窗">
            ✕
          </button>
        </div>

        <div className="luka-sku-picker-filters">
          <label>
            <span>卡名 / SKU / 系列编号</span>
            <input
              type="search"
              className="luka-input"
              value={keyword}
              onChange={(e) => updateFilter(() => setKeyword(e.target.value))}
              placeholder="输入卡名、SKU、SetCode..."
            />
          </label>
          <label>
            <span>FMV 范围（{currency}）</span>
            <div className="luka-sku-picker-range">
              <input
                type="number"
                min={0}
                step="any"
                className="luka-input"
                value={fmvMin}
                onChange={(e) => updateFilter(() => setFmvMin(e.target.value))}
                placeholder="最低"
              />
              <span style={{ color: '#737373' }}>~</span>
              <input
                type="number"
                min={0}
                step="any"
                className="luka-input"
                value={fmvMax}
                onChange={(e) => updateFilter(() => setFmvMax(e.target.value))}
                placeholder="最高"
              />
            </div>
          </label>
          <label>
            <span>是否评级</span>
            <select
              className="luka-select"
              value={isGraded}
              onChange={(e) => {
                const next = e.target.value as 'ALL' | 'true' | 'false';
                updateFilter(() => {
                  setIsGraded(next);
                  if (next === 'false') setGradeEntity('');
                });
              }}
            >
              <option value="ALL">全部形态</option>
              <option value="true">仅已评级（评级卡）</option>
              <option value="false">仅未评级（裸卡/标品）</option>
            </select>
          </label>
          <label>
            <span>评级公司</span>
            <select
              className="luka-select"
              value={isGraded === 'false' ? '' : gradeEntity}
              disabled={isGraded === 'false'}
              onChange={(e) => updateFilter(() => setGradeEntity(e.target.value))}
            >
              <option value="">全部评级公司</option>
              {GRADE_ENTITIES.map((ge) => (
                <option key={ge} value={ge}>
                  {ge}
                </option>
              ))}
            </select>
          </label>
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <button type="button" className="luka-btn" onClick={resetFilters}>
              重置筛选
            </button>
          </div>
        </div>

        <div className="luka-actions-row" role="group" aria-label="入池状态" style={{ padding: '10px 16px 0' }}>
          <span>入池状态</span>
          {(['eligible', 'ineligible', 'all'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={`luka-btn sm${eligibility === value ? ' primary' : ''}`}
              aria-pressed={eligibility === value}
              onClick={() => updateFilter(() => setEligibility(value))}
            >
              {{ eligible: '可组包', ineligible: '不可组包', all: '全部' }[value]}
            </button>
          ))}
        </div>
        <div className="luka-sku-picker-body">
          <div className={`luka-sku-picker-selbar${selectedIds.length > 0 ? ' has-selection' : ''}`}>
            <div className="luka-actions-row">
              <span>
                已选择了 <strong className="luka-num-nowrap">{selectedIds.length}</strong> 张 SKU
              </span>
              {selectedIds.length > 0 && (
                <button
                  type="button"
                  className="luka-btn sm"
                  onClick={() => setSelectedIds([])}
                >
                  快捷清空
                </button>
              )}
              {selectedIds.length === 0 && (
                <span style={{ fontSize: 12, color: '#525252' }}>
                  （勾选左侧复选框多选，翻页或改筛选自动清空上一页选中）
                </span>
              )}
            </div>
            <span style={{ fontSize: 12, color: '#525252' }}>
              当前卡包奖池已有 <strong>{inPackSet.size}</strong> 张
            </span>
          </div>

          {error && <div className="luka-toast is-err">{error}</div>}

          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th style={{ width: 38, textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      disabled={eligibleOnPage.length === 0 || loading}
                      onChange={toggleAllOnPage}
                      title="全选当前页可入池 SKU"
                    />
                  </th>
                  <th>SKU 编码</th>
                  <th>卡牌名称</th>
                  <th>归属 IP</th>
                  <th>评级状态 / 公司</th>
                  <th style={{ textAlign: 'right' }}>核准 FMV ({currency})</th>
                  <th>供给 / 入池状态</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: 24, color: '#525252' }}>
                      正在加载 SKU 目录...
                    </td>
                  </tr>
                ) : rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} style={{ textAlign: 'center', padding: 24, color: '#525252' }}>
                      当前条件下「{ipDisplayName || ipCode}」暂无{eligibility === 'eligible' ? '可组包' : eligibility === 'ineligible' ? '不可组包' : ''} SKU
                      {!error && eligibility !== 'all' && (
                        <button type="button" className="luka-btn sm" style={{ marginLeft: 10 }}
                          onClick={() => updateFilter(() => setEligibility('all'))}>
                          查看全部状态
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  rows.map((r) => {
                    const eligible = r.gacha_eligible !== false;
                    const checked = selectedSet.has(r.id);
                    const alreadyIn = inPackSet.has(r.id);
                    return (
                      <tr
                        key={r.id}
                        className={`${checked ? 'is-row-selected' : ''} ${!eligible ? 'is-row-disabled' : ''}`}
                      >
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={!eligible}
                            onChange={() => toggleOne(r.id)}
                          />
                        </td>
                        <td className="luka-mono" style={{ whiteSpace: 'nowrap' }}>
                          {r.sku_code}
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 180 }}>
                            {r.front_image_url ? (
                              <img
                                src={r.front_image_url}
                                alt=""
                                loading="lazy"
                                className="luka-sku-picker-thumb"
                              />
                            ) : (
                              <div className="luka-sku-picker-thumb" />
                            )}
                            <div>
                              <div style={{ fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                <span>{r.display_name}</span>
                                {alreadyIn && <span className="l-badge green">已在奖池</span>}
                              </div>
                              <div style={{ fontSize: 12, color: '#525252' }}>{r.sku_type}</div>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span className="l-badge gray">{r.ip_code}</span>
                        </td>
                        <td>
                          {r.grade_entity ? (
                            <span className="l-badge blue">
                              {r.grade_entity} {r.grade_score != null ? (r.grade_score === 105 ? '10+' : r.grade_score / 10) : ''}
                              {r.grade_label ? ` · ${r.grade_label}` : ''}
                            </span>
                          ) : (
                            <span className="l-badge gray">未评级</span>
                          )}
                        </td>
                        <td className="luka-num-nowrap" style={{ textAlign: 'right', fontWeight: 700 }}>
                          {r.pricing_status === 'APPROVED' && r.approved_fmv_minor != null
                            ? `${currency} ${formatMinor(r.approved_fmv_minor, decimals)}`
                            : '未核准'}
                        </td>
                        <td>{renderIneligibleLabel(r)}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="luka-sku-picker-foot">
          <div className="luka-actions-row">
            <span style={{ fontSize: '0.78rem', color: '#525252' }}>
              共 <strong>{total}</strong> 条 · 第 <strong>{page}</strong> / {totalPages} 页
            </span>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.78rem' }}>
              每页
              <select
                className="luka-select"
                style={{ height: 28, padding: '0 6px', fontSize: '0.76rem' }}
                value={pageSize}
                onChange={(e) => changePageSize(Number(e.target.value) as 10 | 20 | 50)}
              >
                <option value={10}>10 条</option>
                <option value={20}>20 条</option>
                <option value={50}>50 条</option>
              </select>
            </label>
            <button type="button" className="luka-btn sm" disabled={page <= 1} onClick={() => goToPage(page - 1)}>
              上一页
            </button>
            {pageNumbers.map((pn) => (
              <button
                key={pn}
                type="button"
                className={`luka-btn sm${pn === page ? ' primary' : ''}`}
                onClick={() => goToPage(pn)}
              >
                {pn}
              </button>
            ))}
            <button
              type="button"
              className="luka-btn sm"
              disabled={page >= totalPages}
              onClick={() => goToPage(page + 1)}
            >
              下一页
            </button>
          </div>

          <div className="luka-actions-row">
            <button type="button" className="luka-btn sm" onClick={onClose}>
              关闭
            </button>
            <button
              type="button"
              className="luka-btn sm primary"
              disabled={selectedIds.length === 0}
              onClick={handleApply}
            >
              将已选加入奖池 ({selectedIds.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
