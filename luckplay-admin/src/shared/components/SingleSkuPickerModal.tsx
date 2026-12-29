import { useEffect, useMemo, useState } from 'react';
import { adminFetch, type Site } from '../../app/api';
import { buildSkuPickerQueryParams } from '../../modules/pack-studio/helpers';
import { formatMinor, type PickerSKU, type SKUPagedResponse } from '../../modules/pack-studio/types';
import { nextSingleSelection } from './singleSkuPick';

interface SingleSkuPickerModalProps {
  open: boolean;
  site: Site | null;
  /** 传入后按仓库过滤并展示该仓可抽库存（如入库表单按当前选中主仓过滤）。 */
  warehouseId?: string;
  /** 打开时已选中的 SKU id（回填展示）。 */
  selectedId?: string;
  title?: string;
  onClose: () => void;
  onApply: (picked: PickerSKU) => void;
}

const GRADE_ENTITIES = ['PSA', 'BGS', 'CGC', 'SGC', 'TAG', 'ARS'] as const;

/**
 * 单选 SKU 选择弹窗（通用组件）：替代一切「选择 SKU」下拉框。
 * 与 PackSkuPickerModal（多选入池）共用 /api/v1/admin/skus/picker 分页接口与筛选参数；
 * 差异：radio 单选、不因 gacha_eligible 禁用任何行（入库/采购场景允许选未入池 SKU）、
 * 翻页与改筛选不丢失已选（单选语义由 nextSingleSelection 保证）。
 */
export function SingleSkuPickerModal({
  open,
  site,
  warehouseId,
  selectedId,
  title,
  onClose,
  onApply,
}: SingleSkuPickerModalProps) {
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
  const [pickedId, setPickedId] = useState('');

  const decimals = site?.display_decimals ?? 2;
  const currency = site?.currency ?? 'THB';
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  // 必须在任何提前 return 之前调用（React Hooks 顺序铁律）
  const pickedRow = useMemo(
    () => rows.find((r) => r.id === pickedId) ?? null,
    [rows, pickedId],
  );

  // 打开时回填外部已选值
  useEffect(() => {
    if (!open) return;
    setPickedId(selectedId ?? '');
    setPage(1);
  }, [open, selectedId]);

  useEffect(() => {
    if (!open || !site?.site_code) return;
    let cancelled = false;
    setLoading(true);
    setError('');
    const params = buildSkuPickerQueryParams({
      siteCode: site.site_code,
      warehouseId,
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
  }, [open, site?.site_code, warehouseId, keyword, fmvMin, fmvMax, isGraded, gradeEntity, page, pageSize, decimals]);

  if (!open) return null;

  // 单选语义：翻页 / 改筛选 / 改每页条数均保留当前已选（与多选入池的「翻页清空」相反）。
  function updateFilter(fn: () => void) {
    fn();
    setPage(1);
  }

  function goToPage(nextPage: number) {
    setPage(Math.min(Math.max(1, nextPage), totalPages));
  }

  function changePageSize(nextSize: 10 | 20 | 50) {
    setPageSize(nextSize);
    setPage(1);
  }

  function resetFilters() {
    setKeyword('');
    setFmvMin('');
    setFmvMax('');
    setIsGraded('ALL');
    setGradeEntity('');
    setPage(1);
  }

  function handleApply() {
    if (!pickedId) return;
    // 优先用当前页行数据；已选行被筛选隐藏时，用最小 DTO 透传，由调用方按 id 解析。
    onApply(
      pickedRow ?? {
        id: pickedId,
        sku_code: '',
        public_id: '',
        owner_site_code: site?.site_code ?? '',
        ip_code: '',
        sku_type: '',
        display_name: pickedId,
        front_image_url: '',
        grade_entity: null,
        grade_score: null,
        grade_label: null,
      },
    );
  }

  function renderSupplyLabel(r: PickerSKU) {
    const src = r.selected_supply_source === 'PREORDER_QUOTA' ? '先挂配额' : r.selected_supply_source === 'IN_VAULT' ? '现货可用' : '未选源';
    return (
      <span className={r.selected_supply_source ? 'l-badge green' : 'l-badge gray'}>
        {src}
        {r.supply_available_qty != null ? ` ${r.supply_available_qty}` : ''}
      </span>
    );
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
      aria-labelledby="single-sku-picker-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="luka-dialog luka-sku-picker-dialog">
        <div className="luka-sku-picker-head">
          <div className="luka-actions-row">
            <h2 id="single-sku-picker-title" style={{ margin: 0, fontSize: '1rem', fontWeight: 700 }}>
              {title ?? '选择 SKU（单选 · 分页筛选）'}
            </h2>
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

        <div className="luka-sku-picker-body">
          <div className={`luka-sku-picker-selbar${pickedId ? ' has-selection' : ''}`}>
            <div className="luka-actions-row">
              {pickedRow ? (
                <>
                  <img src={pickedRow.front_image_url} alt="" className="luka-sku-picker-thumb" />
                  <span>
                    当前选择：<strong>{pickedRow.display_name}</strong>{' '}
                    <span className="luka-mono" style={{ fontSize: 12, color: '#525252' }}>
                      {pickedRow.sku_code}
                    </span>
                  </span>
                </>
              ) : (
                <span style={{ fontSize: 12, color: '#525252' }}>
                  （点击列表左侧单选框选择一张 SKU，翻页与改筛选不影响已选，点击已选行可取消）
                </span>
              )}
            </div>
            <span style={{ fontSize: 12, color: '#525252' }}>
              共匹配 <strong>{total}</strong> 张
            </span>
          </div>

          {error && <div className="luka-toast is-err">{error}</div>}

          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th style={{ width: 38, textAlign: 'center' }}>选</th>
                  <th>SKU 编码</th>
                  <th>卡牌名称</th>
                  <th>归属 IP</th>
                  <th>评级状态 / 公司</th>
                  <th style={{ textAlign: 'right' }}>核准 FMV ({currency})</th>
                  <th>供给信息</th>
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
                      当前筛选条件下暂无 SKU
                    </td>
                  </tr>
                ) : (
                  rows.map((r) => {
                    const checked = pickedId === r.id;
                    return (
                      <tr key={r.id} className={checked ? 'is-row-selected' : ''}>
                        <td style={{ textAlign: 'center' }}>
                          <input
                            type="radio"
                            name="single-sku-pick-row"
                            checked={checked}
                            onChange={() => setPickedId(nextSingleSelection(pickedId, r.id))}
                          />
                        </td>
                        <td className="luka-mono" style={{ whiteSpace: 'nowrap' }}>
                          {r.sku_code}
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 180 }}>
                            {r.front_image_url ? (
                              <img src={r.front_image_url} alt="" loading="lazy" className="luka-sku-picker-thumb" />
                            ) : (
                              <div className="luka-sku-picker-thumb" />
                            )}
                            <div>
                              <div style={{ fontWeight: 700 }}>{r.display_name}</div>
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
                              {r.grade_entity}{' '}
                              {r.grade_score != null ? (r.grade_score === 105 ? '10+' : r.grade_score / 10) : ''}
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
                        <td>{renderSupplyLabel(r)}</td>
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
              取消
            </button>
            <button type="button" className="luka-btn sm primary" disabled={!pickedId} onClick={handleApply}>
              确认选择
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
