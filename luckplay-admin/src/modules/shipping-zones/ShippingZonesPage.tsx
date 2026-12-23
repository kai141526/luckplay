import { useCallback, useEffect, useMemo, useState } from 'react';
import { adminFetch, ApiError, hasPerm, type Operator, type Site } from '../../app/api';
import {
  buildThaiZoneTemplate,
  diffShippingZones,
  formatAdminMoney,
  formatNullableMinorToMajor,
  parseNullableMajorToMinor,
  validateShippingZoneRows,
  type ShippingZoneRow,
  type ZoneDiffEntry,
} from './shippingZonesUtils';

interface ZonesApiResp {
  site_code: string;
  warehouse_id: string;
  currency: string;
  zones: ShippingZoneRow[];
}

interface MatchTestResp {
  matched: boolean;
  reason?: string;
  message?: string;
  zone?: ShippingZoneRow;
  box_count: number;
  piece_count: number;
  box_fee_minor: number;
  piece_fee_minor: number;
  insurance_fee_minor: number;
  gateway_fee_minor: number;
  payable_fee_minor: number;
}

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function ShippingZonesPage({ operator, perms, sites, activeSite }: Props) {
  const canWrite = hasPerm(operator, perms, 'shipping:zone:write');
  const siteMeta = useMemo(() => sites.find((s) => s.site_code === activeSite), [sites, activeSite]);
  const symbol = siteMeta?.display_symbol ?? '฿';
  const decimals = siteMeta?.display_decimals ?? 2;
  const currency = siteMeta?.currency ?? 'THB';

  const [warehouseId, setWarehouseId] = useState('');
  const [savedRows, setSavedRows] = useState<ShippingZoneRow[]>([]);
  const [draftRows, setDraftRows] = useState<ShippingZoneRow[]>([]);
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // i18n sub-modal
  const [i18nIndex, setI18nIndex] = useState<number | null>(null);
  // Save confirmation modal
  const [confirmDiffs, setConfirmDiffs] = useState<ZoneDiffEntry[] | null>(null);

  // Bottom match-test bar
  const [testPostal, setTestPostal] = useState('10110');
  const [testSlots, setTestSlots] = useState('6');
  const [testPieces, setTestPieces] = useState('1');
  const [testFmvMajor, setTestFmvMajor] = useState('2000');
  const [testRes, setTestRes] = useState<MatchTestResp | null>(null);
  const [testBusy, setTestBusy] = useState(false);

  const loadZones = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    setToast(null);
    try {
      const res = await adminFetch<ZonesApiResp>(`/api/v1/admin/sites/${encodeURIComponent(activeSite)}/shipping-zones`);
      setWarehouseId(res.warehouse_id ?? '');
      const list = (res.zones ?? []).map((z, idx) => ({
        ...z,
        zone_name_i18n: z.zone_name_i18n ?? {},
        _localKey: z.id || `row_${idx}`,
      }));
      setSavedRows(list);
      setDraftRows(list.map((x) => ({ ...x, zone_name_i18n: { ...x.zone_name_i18n } })));
      setEditing(false);
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setLoading(false);
    }
  }, [activeSite]);

  useEffect(() => {
    void loadZones();
  }, [loadZones]);

  const enterEdit = () => {
    setDraftRows(savedRows.map((x) => ({ ...x, zone_name_i18n: { ...x.zone_name_i18n } })));
    setEditing(true);
    setToast(null);
  };

  const cancelEdit = () => {
    setDraftRows(savedRows.map((x) => ({ ...x, zone_name_i18n: { ...x.zone_name_i18n } })));
    setEditing(false);
    setConfirmDiffs(null);
  };

  const addEmptyRow = () => {
    setDraftRows((prev) => [
      ...prev,
      {
        _localKey: `new_${Date.now()}_${prev.length}`,
        zone_code: '',
        zone_name: '',
        zone_name_i18n: { en: '', th: '', 'zh-Hans': '', 'zh-Hant': '' },
        postal_start: '',
        postal_end: '',
        box_slot_capacity: 15,
        currency,
        card_box_fee_minor: null,
        sealed_piece_fee_minor: null,
        insurance_rate_bps: 150,
        insurance_min_minor: 0,
        version: 0,
        is_active: true,
      },
    ]);
  };

  const applyRecommendedTemplate = () => {
    if (!editing) enterEdit();
    setDraftRows((prev) => {
      const existingByCode = new Set(prev.filter((r) => !r.delete).map((r) => r.zone_code.toUpperCase()));
      const tpl = buildThaiZoneTemplate(currency).filter((t) => !existingByCode.has(t.zone_code));
      return [...prev, ...tpl];
    });
  };

  const updateRow = (idx: number, patch: Partial<ShippingZoneRow>) => {
    setDraftRows((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const requestSave = () => {
    setToast(null);
    const errs = validateShippingZoneRows(draftRows);
    if (errs.length > 0) {
      setToast({ type: 'err', text: errs.join('；') });
      return;
    }
    const diffs = diffShippingZones(savedRows, draftRows);
    if (diffs.length === 0) {
      setToast({ type: 'ok', text: '当前配置无变更。' });
      setEditing(false);
      return;
    }
    setConfirmDiffs(diffs);
  };

  const confirmAndCommit = async () => {
    if (!activeSite) return;
    setSaving(true);
    setToast(null);
    try {
      await adminFetch(`/api/v1/admin/sites/${encodeURIComponent(activeSite)}/shipping-zones`, {
        method: 'PUT',
        body: JSON.stringify({
          warehouse_id: warehouseId || undefined,
          zones: draftRows.map((r) => ({
            id: r.id || undefined,
            zone_code: r.zone_code.trim().toUpperCase(),
            zone_name: r.zone_name.trim(),
            zone_name_i18n: r.zone_name_i18n,
            postal_start: r.postal_start.trim(),
            postal_end: r.postal_end.trim(),
            box_slot_capacity: Number(r.box_slot_capacity) || 15,
            card_box_fee_minor: r.card_box_fee_minor,
            sealed_piece_fee_minor: r.sealed_piece_fee_minor,
            insurance_rate_bps: Number(r.insurance_rate_bps) || 0,
            insurance_min_minor: Number(r.insurance_min_minor) || 0,
            expected_version: r.version || 0,
            is_active: r.is_active,
            delete: Boolean(r.delete),
          })),
        }),
      });
      setConfirmDiffs(null);
      await loadZones();
      setToast({ type: 'ok', text: '邮编运区费率已保存并即时生效（旧报价摘要将自动要求重新试算）。' });
    } catch (err) {
      setConfirmDiffs(null);
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  const runMatchTest = async () => {
    if (!activeSite) return;
    setTestBusy(true);
    try {
      const fmvMinor = Math.max(100, Math.round((Number(testFmvMajor) || 0) * 10 ** decimals));
      const res = await adminFetch<MatchTestResp>(
        `/api/v1/admin/sites/${encodeURIComponent(activeSite)}/shipping-zones/match-test`,
        {
          method: 'POST',
          body: JSON.stringify({
            warehouse_id: warehouseId || undefined,
            postal_code: testPostal.trim(),
            slot_units: Math.max(0, Number(testSlots) || 0),
            piece_units: Math.max(0, Number(testPieces) || 0),
            fmv_minor: fmvMinor,
          }),
        },
      );
      setTestRes(res);
    } catch (err) {
      setToast({ type: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setTestBusy(false);
    }
  };

  const rowsToDisplay = (editing ? draftRows : savedRows).filter((r) => !r.delete);

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>邮编运区与运费配置</h1>
          <p>
            扁平单表配置 {activeSite || '—'} 主仓邮编区间、15 格每箱运费、原封盒按件费与保价规则；留空费档代表该形态暂不支持配送（绝不按 0 元放行）。
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {!editing ? (
            <>
              <span className="l-badge gray">只读保护态</span>
              {canWrite && (
                <button type="button" className="luka-btn primary" onClick={enterEdit}>
                  编辑配置
                </button>
              )}
            </>
          ) : (
            <>
              {activeSite === 'TH' && (
                <button type="button" className="luka-btn" onClick={applyRecommendedTemplate}>
                  一键填入泰国推荐运区
                </button>
              )}
              <button type="button" className="luka-btn" onClick={addEmptyRow}>
                + 添加一行
              </button>
              <button type="button" className="luka-btn" onClick={cancelEdit} disabled={saving}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={requestSave} disabled={saving}>
                保存配置
              </button>
            </>
          )}
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.type === 'err' ? 'is-err' : ''}`}>{toast.text}</div>}

      <div className="luka-card" style={{ padding: 0, marginBottom: 16 }}>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>运区编码</th>
                <th>区域名称与多语言</th>
                <th>起始邮编 ~ 结束邮编</th>
                <th style={{ textAlign: 'right' }}>每箱格数</th>
                <th style={{ textAlign: 'right' }}>每箱运费 ({currency})</th>
                <th style={{ textAlign: 'right' }}>原封盒按件 ({currency})</th>
                <th style={{ textAlign: 'right' }}>保价费率 (bps)</th>
                <th style={{ textAlign: 'right' }}>最低保价 ({currency})</th>
                <th>启用</th>
                {editing && <th>操作</th>}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={editing ? 10 : 9} style={{ textAlign: 'center', padding: 20, color: '#737373' }}>
                    正在加载运区配置...
                  </td>
                </tr>
              ) : rowsToDisplay.length === 0 ? (
                <tr>
                  <td colSpan={editing ? 10 : 9} style={{ textAlign: 'center', padding: 24, color: '#737373' }}>
                    当前站点主仓尚未配置任何邮编运区（未配置即关闭发货）。点击右上角「编辑配置」新增。
                  </td>
                </tr>
              ) : (
                draftRows.map((row, idx) => {
                  if (row.delete) return null;
                  const readRow = editing ? row : savedRows[idx] ?? row;
                  return (
                    <tr key={readRow._localKey ?? idx}>
                      <td className="mono">
                        {editing ? (
                          <input
                            className="luka-input mono"
                            style={{ width: 112 }}
                            value={row.zone_code}
                            placeholder="TH_BKK"
                            onChange={(e) => updateRow(idx, { zone_code: e.target.value.toUpperCase() })}
                          />
                        ) : (
                          <strong>{readRow.zone_code}</strong>
                        )}
                      </td>
                      <td>
                        {editing ? (
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                            <input
                              className="luka-input"
                              style={{ width: 130 }}
                              value={row.zone_name}
                              placeholder="曼谷都市圈"
                              onChange={(e) => updateRow(idx, { zone_name: e.target.value })}
                            />
                            <button type="button" className="luka-btn sm" onClick={() => setI18nIndex(idx)}>
                              多语言
                            </button>
                          </div>
                        ) : (
                          <div>
                            <strong>{readRow.zone_name}</strong>
                            <div style={{ fontSize: 12, color: '#737373' }}>
                              {readRow.zone_name_i18n?.en || '—'} / {readRow.zone_name_i18n?.th || '—'}
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="mono">
                        {editing ? (
                          <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                            <input
                              className="luka-input mono"
                              style={{ width: 82 }}
                              value={row.postal_start}
                              placeholder="10000"
                              onChange={(e) => updateRow(idx, { postal_start: e.target.value })}
                            />
                            <span>~</span>
                            <input
                              className="luka-input mono"
                              style={{ width: 82 }}
                              value={row.postal_end}
                              placeholder="12999"
                              onChange={(e) => updateRow(idx, { postal_end: e.target.value })}
                            />
                          </div>
                        ) : (
                          <span>
                            {readRow.postal_start} ~ {readRow.postal_end}
                          </span>
                        )}
                      </td>
                      <td className="num" style={{ textAlign: 'right' }}>
                        {editing ? (
                          <input
                            type="number"
                            className="luka-input num"
                            style={{ width: 64, textAlign: 'right' }}
                            value={row.box_slot_capacity}
                            onChange={(e) => updateRow(idx, { box_slot_capacity: Number(e.target.value) || 15 })}
                          />
                        ) : (
                          <span>{readRow.box_slot_capacity} 格</span>
                        )}
                      </td>
                      <td className="num" style={{ textAlign: 'right' }}>
                        {editing ? (
                          <input
                            className="luka-input num"
                            style={{ width: 88, textAlign: 'right' }}
                            placeholder="留空=不支持"
                            defaultValue={formatNullableMinorToMajor(row.card_box_fee_minor, decimals)}
                            onBlur={(e) =>
                              updateRow(idx, { card_box_fee_minor: parseNullableMajorToMinor(e.target.value, decimals) })
                            }
                          />
                        ) : readRow.card_box_fee_minor === null ? (
                          <span className="l-badge gray">未开放</span>
                        ) : (
                          <strong>{formatAdminMoney(readRow.card_box_fee_minor, symbol, decimals)}</strong>
                        )}
                      </td>
                      <td className="num" style={{ textAlign: 'right' }}>
                        {editing ? (
                          <input
                            className="luka-input num"
                            style={{ width: 88, textAlign: 'right' }}
                            placeholder="留空=不支持"
                            defaultValue={formatNullableMinorToMajor(row.sealed_piece_fee_minor, decimals)}
                            onBlur={(e) =>
                              updateRow(idx, {
                                sealed_piece_fee_minor: parseNullableMajorToMinor(e.target.value, decimals),
                              })
                            }
                          />
                        ) : readRow.sealed_piece_fee_minor === null ? (
                          <span className="l-badge gray">未开放</span>
                        ) : (
                          <strong>{formatAdminMoney(readRow.sealed_piece_fee_minor, symbol, decimals)}</strong>
                        )}
                      </td>
                      <td className="num" style={{ textAlign: 'right' }}>
                        {editing ? (
                          <input
                            type="number"
                            className="luka-input num"
                            style={{ width: 76, textAlign: 'right' }}
                            value={row.insurance_rate_bps}
                            onChange={(e) => updateRow(idx, { insurance_rate_bps: Number(e.target.value) || 0 })}
                          />
                        ) : (
                          <span>
                            {(readRow.insurance_rate_bps / 100).toFixed(2)}% ({readRow.insurance_rate_bps} bps)
                          </span>
                        )}
                      </td>
                      <td className="num" style={{ textAlign: 'right' }}>
                        {editing ? (
                          <input
                            className="luka-input num"
                            style={{ width: 82, textAlign: 'right' }}
                            defaultValue={formatNullableMinorToMajor(row.insurance_min_minor, decimals)}
                            onBlur={(e) => {
                              const parsed = parseNullableMajorToMinor(e.target.value, decimals);
                              updateRow(idx, { insurance_min_minor: parsed === null || parsed < 0 ? 0 : parsed });
                            }}
                          />
                        ) : (
                          <span>{formatAdminMoney(readRow.insurance_min_minor, symbol, decimals)}</span>
                        )}
                      </td>
                      <td>
                        {editing ? (
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={row.is_active}
                              onChange={(e) => updateRow(idx, { is_active: e.target.checked })}
                            />
                            <span>{row.is_active ? '启用' : '停用'}</span>
                          </label>
                        ) : readRow.is_active ? (
                          <span className="l-badge green">已启用 · v{readRow.version}</span>
                        ) : (
                          <span className="l-badge gray">已停用</span>
                        )}
                      </td>
                      {editing && (
                        <td>
                          <button
                            type="button"
                            className="luka-btn sm"
                            style={{ color: '#b91c1c' }}
                            onClick={() => {
                              if (row.id) {
                                updateRow(idx, { delete: true });
                              } else {
                                setDraftRows((prev) => prev.filter((_, i) => i !== idx));
                              }
                            }}
                          >
                            删除
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Bottom Match & Fee Simulator Bar */}
      <div className="luka-card" style={{ padding: 16 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
          <div>
            <strong style={{ fontSize: 14 }}>底部运费试算测试</strong>
            <span style={{ fontSize: 12, color: '#737373', marginLeft: 8 }}>
              直接调用后端 S5.2 权威纯整数引擎检验邮编命中与混装运费（仅针对已保存生效配置）
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <label style={{ fontSize: 12 }}>
            <div>收件邮编</div>
            <input className="luka-input mono" style={{ width: 110 }} value={testPostal} onChange={(e) => setTestPostal(e.target.value)} />
          </label>
          <label style={{ fontSize: 12 }}>
            <div>占格总数 (裸卡1/评级5)</div>
            <input type="number" className="luka-input num" style={{ width: 120 }} value={testSlots} onChange={(e) => setTestSlots(e.target.value)} />
          </label>
          <label style={{ fontSize: 12 }}>
            <div>原封盒/整箱件数</div>
            <input type="number" className="luka-input num" style={{ width: 110 }} value={testPieces} onChange={(e) => setTestPieces(e.target.value)} />
          </label>
          <label style={{ fontSize: 12 }}>
            <div>藏品总 FMV ({currency})</div>
            <input className="luka-input num" style={{ width: 120 }} value={testFmvMajor} onChange={(e) => setTestFmvMajor(e.target.value)} />
          </label>
          <button type="button" className="luka-btn primary" onClick={() => void runMatchTest()} disabled={testBusy}>
            {testBusy ? '试算中...' : '试算命中与运费'}
          </button>
        </div>
        {testRes && (
          <div
            style={{
              marginTop: 12,
              padding: 12,
              borderRadius: 8,
              background: testRes.matched ? '#f0fdf4' : '#fef2f2',
              border: `1px solid ${testRes.matched ? '#bbf7d0' : '#fecaca'}`,
              fontSize: 13,
            }}
          >
            {testRes.matched && testRes.zone ? (
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}>
                <span className="l-badge green">命中运区：{testRes.zone.zone_name} ({testRes.zone.zone_code})</span>
                <span>卡箱：{testRes.box_count} 箱 ({formatAdminMoney(testRes.box_fee_minor, symbol, decimals)})</span>
                <span>大件：{testRes.piece_count} 件 ({formatAdminMoney(testRes.piece_fee_minor, symbol, decimals)})</span>
                <span>保价：{formatAdminMoney(testRes.insurance_fee_minor, symbol, decimals)}</span>
                <strong>应付合计：{formatAdminMoney(testRes.payable_fee_minor, symbol, decimals)}</strong>
              </div>
            ) : (
              <div style={{ color: '#991b1b' }}>
                <strong>拦截未命中（{testRes.reason}）：</strong>
                {testRes.message}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Multilingual Name Sub-modal */}
      {i18nIndex !== null && draftRows[i18nIndex] && (
        <div className="luka-modal-backdrop" onClick={() => setI18nIndex(null)}>
          <div className="luka-modal" style={{ maxWidth: 440 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>运区四语显示名称 · {draftRows[i18nIndex].zone_code || '新行'}</h3>
              <button type="button" className="luka-btn sm" onClick={() => setI18nIndex(null)}>
                完成
              </button>
            </div>
            <div style={{ display: 'grid', gap: 10, padding: 16 }}>
              {(['en', 'th', 'zh-Hans', 'zh-Hant'] as const).map((lang) => (
                <label key={lang} style={{ fontSize: 13 }}>
                  <div style={{ marginBottom: 4, fontWeight: 600 }}>{lang}</div>
                  <input
                    className="luka-input"
                    style={{ width: '100%' }}
                    value={draftRows[i18nIndex].zone_name_i18n?.[lang] ?? ''}
                    onChange={(e) =>
                      updateRow(i18nIndex, {
                        zone_name_i18n: {
                          ...draftRows[i18nIndex].zone_name_i18n,
                          [lang]: e.target.value,
                        },
                      })
                    }
                  />
                </label>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Save Confirmation Modal (S5.1 Mandatory Two-Step Guard) */}
      {confirmDiffs && (
        <div className="luka-modal-backdrop" onClick={() => !saving && setConfirmDiffs(null)}>
          <div className="luka-modal" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-modal-head">
              <h3>确认保存邮编运区配置？</h3>
            </div>
            <div style={{ padding: 16 }}>
              <p style={{ fontSize: 13, color: '#525252', marginTop: 0 }}>
                本次保存将立即提升运区版本号，玩家端未下单的旧报价摘要将自动失效并触发重新试算。请核对变更明细：
              </p>
              <ul style={{ margin: '10px 0 16px', paddingLeft: 18, fontSize: 13 }}>
                {confirmDiffs.map((d, i) => (
                  <li key={i} style={{ marginBottom: 6 }}>
                    <span className={`l-badge ${d.kind === 'DELETED' ? 'red' : d.kind === 'ADDED' ? 'green' : 'blue'}`}>
                      {d.kind}
                    </span>{' '}
                    <strong className="mono">{d.zoneCode}</strong> · {d.summary}
                  </li>
                ))}
              </ul>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="luka-btn" onClick={() => setConfirmDiffs(null)} disabled={saving}>
                  返回修改
                </button>
                <button type="button" className="luka-btn primary" onClick={() => void confirmAndCommit()} disabled={saving}>
                  {saving ? '保存中...' : '确认提交生效'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
