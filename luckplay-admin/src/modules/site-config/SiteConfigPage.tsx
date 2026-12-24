import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { adminFetch, hasPerm, type Operator, type Site, type SitePolicy } from '../../app/api';
import { HelpTip } from '../../shared/HelpTip';
import { PolicyFormEditor } from './PolicyFormEditor';
import {
  buildRecommendedPolicyDraft,
  POLICY_PURPOSE_META,
  POLICY_PURPOSES,
  policyDraftToJson,
  policyJsonToDraft,
  type PolicyFormDraft,
  type PolicyPurpose,
} from './policyFormUtils';

interface PolicyStateResponse {
  site_code: string;
  purpose: string;
  is_open: boolean;
  active: SitePolicy | null;
  history: SitePolicy[];
}

interface SitesPageProps {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
  onSelectSite: (siteCode: string) => void;
  onSitesChanged: () => void;
}

export function SitesPage({
  operator,
  perms,
  sites,
  activeSite,
  onSelectSite,
  onSitesChanged,
}: SitesPageProps) {
  const canWrite = hasPerm(operator, perms, 'site:config:write');
  const current = sites.find((s) => s.site_code === activeSite) ?? null;

  const [isEditing, setIsEditing] = useState(false);
  const [isCreating, setIsCreating] = useState(false);
  const [siteCode, setSiteCode] = useState(current?.site_code ?? 'TH');
  const [nameZhHans, setNameZhHans] = useState(current?.site_name_i18n?.['zh-Hans'] ?? '泰国站');
  const [nameZhHant, setNameZhHant] = useState(current?.site_name_i18n?.['zh-Hant'] ?? '泰國站');
  const [nameEn, setNameEn] = useState(current?.site_name_i18n?.en ?? 'Thailand');
  const [nameTh, setNameTh] = useState(current?.site_name_i18n?.th ?? 'ไทย');
  const [currency, setCurrency] = useState(current?.currency ?? 'THB');
  const [symbol, setSymbol] = useState(current?.display_symbol ?? '฿');
  const [decimals, setDecimals] = useState(current?.display_decimals ?? 2);
  const [ianaTz, setIanaTz] = useState(current?.iana_timezone ?? 'Asia/Bangkok');
  const [langs, setLangs] = useState((current?.languages ?? ['th', 'en', 'zh-Hans', 'zh-Hant']).join(','));
  const [defLang, setDefLang] = useState(current?.default_language ?? 'th');
  const [settlementMode, setSettlementMode] = useState<'LOCAL_CURRENCY' | 'USD_BASE'>(
    current?.settlement_mode ?? 'LOCAL_CURRENCY',
  );
  const [enabled, setEnabled] = useState(current?.is_enabled ?? true);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function syncFromSite(target: Site | null) {
    if (!target) return;
    setSiteCode(target.site_code);
    setNameZhHans(target.site_name_i18n?.['zh-Hans'] ?? '');
    setNameZhHant(target.site_name_i18n?.['zh-Hant'] ?? '');
    setNameEn(target.site_name_i18n?.en ?? '');
    setNameTh(target.site_name_i18n?.th ?? '');
    setCurrency(target.currency);
    setSymbol(target.display_symbol);
    setDecimals(target.display_decimals);
    setIanaTz(target.iana_timezone);
    setLangs(target.languages.join(','));
    setDefLang(target.default_language);
    setSettlementMode(target.settlement_mode);
    setEnabled(target.is_enabled);
  }

  useEffect(() => {
    setToast(null);
    setIsCreating(false);
    setIsEditing(false);
    syncFromSite(current);
  }, [current]);

  function startEditCurrent() {
    if (!canWrite || !current) return;
    syncFromSite(current);
    setIsCreating(false);
    setIsEditing(true);
    setToast(null);
  }

  function startCreateNew() {
    if (!canWrite) return;
    setIsCreating(true);
    setIsEditing(true);
    setToast(null);
    setSiteCode('');
    setNameZhHans('马来西亚站');
    setNameZhHant('馬來西亞站');
    setNameEn('Malaysia');
    setNameTh('');
    setCurrency('MYR');
    setSymbol('RM');
    setDecimals(2);
    setIanaTz('Asia/Kuala_Lumpur');
    setLangs('en,zh-Hans,zh-Hant');
    setDefLang('en');
    setSettlementMode('LOCAL_CURRENCY');
    setEnabled(false);
  }

  function cancelEdit() {
    setIsCreating(false);
    setIsEditing(false);
    setToast(null);
    syncFromSite(current);
  }

  async function saveSite(e: FormEvent) {
    e.preventDefault();
    if (!canWrite || !isEditing || submitting) return;
    setToast(null);

    const normalizedCode = siteCode.trim().toUpperCase();
    const existing = sites.find((s) => s.site_code === normalizedCode) ?? null;
    const actionLabel = existing && !isCreating ? `更新站点 ${normalizedCode} 配置` : `创建新站点 ${normalizedCode}`;
    if (
      !window.confirm(
        `二次确认：确定要${actionLabel}吗？（币种 ${currency.trim().toUpperCase()}，状态：${enabled ? '启用' : '停用'}）`,
      )
    ) {
      return;
    }

    setSubmitting(true);
    try {
      const siteNameI18n: Record<string, string> = {};
      if (nameEn.trim()) siteNameI18n.en = nameEn.trim();
      if (nameZhHans.trim()) siteNameI18n['zh-Hans'] = nameZhHans.trim();
      if (nameZhHant.trim()) siteNameI18n['zh-Hant'] = nameZhHant.trim();
      if (nameTh.trim()) siteNameI18n.th = nameTh.trim();
      if (Object.keys(siteNameI18n).length === 0) {
        siteNameI18n.en = normalizedCode;
      }

      const langList = langs.split(',').map((s) => s.trim()).filter(Boolean);
      const payload = {
        site_code: normalizedCode,
        site_name_i18n: siteNameI18n,
        currency: currency.trim().toUpperCase(),
        display_symbol: symbol.trim(),
        display_decimals: Number(decimals),
        iana_timezone: ianaTz.trim(),
        languages: langList,
        default_language: defLang.trim(),
        settlement_mode: settlementMode,
        is_enabled: enabled,
        expected_version: existing ? existing.version : 0,
      };
      if (existing && !isCreating) {
        await adminFetch<Site>(`/api/v1/admin/sites/${payload.site_code}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setToast({
          kind: 'ok',
          text: `站点 ${payload.site_code} 配置已更新（乐观锁 v${existing.version} → v${existing.version + 1}）`,
        });
      } else {
        await adminFetch<Site>('/api/v1/admin/sites', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setToast({ kind: 'ok', text: `站点 ${payload.site_code} 创建成功` });
        onSelectSite(payload.site_code);
      }
      setIsCreating(false);
      setIsEditing(false);
      onSitesChanged();
    } catch (err) {
      setToast({ kind: 'err', text: `保存失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>多国站点配置</h1>
          <p>
            维护 <code>cnf_sites</code> 多国站点币种、IANA 时区、语言顺序与启停开关；默认只读保护态，点击「编辑」才解锁修改并强校验乐观锁。
          </p>
        </div>
        {canWrite && (
          <button type="button" className="luka-btn primary" onClick={startCreateNew} disabled={submitting}>
            + 新增站点
          </button>
        )}
      </div>

      <div className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">已授权站点列表（{sites.length}）</h2>
        </div>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>站点</th>
                <th>币种 / 符号</th>
                <th>IANA 时区</th>
                <th>语言顺序</th>
                <th>结算模式</th>
                <th>版本</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {sites.length === 0 ? (
                <tr>
                  <td colSpan={8} className="luka-empty">
                    暂无已授权站点，请先新增或联系超级管理员分配站点权限。
                  </td>
                </tr>
              ) : (
                sites.map((s) => (
                  <tr key={s.site_code} className={!isCreating && s.site_code === activeSite ? 'is-selected' : ''}>
                    <td>
                      <strong>{s.site_code}</strong>
                      <div className="luka-field-hint">{s.site_name_i18n['zh-Hans'] ?? s.site_name_i18n.en ?? ''}</div>
                    </td>
                    <td className="luka-num-nowrap">
                      {s.currency} ({s.display_symbol}) · {s.display_decimals}dp
                    </td>
                    <td>{s.iana_timezone}</td>
                    <td>
                      <span className="luka-mono" style={{ fontSize: 12 }}>
                        {s.languages.join(', ')}
                      </span>
                      <div className="luka-field-hint">默认：{s.default_language}</div>
                    </td>
                    <td>
                      <span className="l-badge gray">{s.settlement_mode}</span>
                    </td>
                    <td className="luka-num-nowrap">v{s.version}</td>
                    <td>
                      <span className={`l-badge ${s.is_enabled ? 'green' : 'amber'}`}>
                        {s.is_enabled ? '已启用' : '已停用'}
                      </span>
                    </td>
                    <td>
                      <div className="luka-actions-row">
                        <button
                          type="button"
                          className="luka-btn sm"
                          onClick={() => {
                            setIsCreating(false);
                            setIsEditing(false);
                            onSelectSite(s.site_code);
                          }}
                        >
                          查看
                        </button>
                        {canWrite && (
                          <button
                            type="button"
                            className="luka-btn sm primary"
                            onClick={() => {
                              setIsCreating(false);
                              onSelectSite(s.site_code);
                              syncFromSite(s);
                              setIsEditing(true);
                            }}
                          >
                            编辑
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">
            {isCreating
              ? '新增站点配置'
              : `站点详情：${current?.site_code ?? '未选择'}（当前 v${current?.version ?? 0}）`}
          </h2>
          <div className="luka-actions-row">
            {!canWrite ? (
              <span className="l-badge amber">只读权限（缺少 site:config:write）</span>
            ) : !isEditing ? (
              <>
                <span className="l-badge gray">只读保护态</span>
                {current && (
                  <button type="button" className="luka-btn primary sm" onClick={startEditCurrent}>
                    编辑站点配置
                  </button>
                )}
              </>
            ) : (
              <span className="l-badge amber">编辑中（保存前将弹出二次确认）</span>
            )}
          </div>
        </div>

        {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

        {!isEditing && current ? (
          <div className="luka-readonly-grid">
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">
                站点编码
                <HelpTip text="ISO-3166 国家/站点编码，创建后不可修改。" />
              </div>
              <div className="luka-readonly-cell-val luka-mono">{current.site_code}</div>
            </div>
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">
                币种 / 展示符号 / 小数位
                <HelpTip text="站点记账币种与前端金额展示小数位（如 THB ฿ 保留 2 位小数）。" />
              </div>
              <div className="luka-readonly-cell-val">
                {current.currency}（{current.display_symbol} · {current.display_decimals} 位小数）
              </div>
            </div>
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">
                IANA 官方时区
                <HelpTip text="用于报表默认切日、策略生效时间解析与定时活动排期。" />
              </div>
              <div className="luka-readonly-cell-val luka-mono">{current.iana_timezone}</div>
            </div>
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">
                结算模式
                <HelpTip text="LOCAL_CURRENCY 为本币记账（推荐泰国/马来站）；USD_BASE 为美元基准折算展示。" />
              </div>
              <div className="luka-readonly-cell-val">{current.settlement_mode}</div>
            </div>
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">
                语言顺序 / 默认语言
                <HelpTip text="前台语言切换栏展示顺序及首次访问默认语言。" />
              </div>
              <div className="luka-readonly-cell-val">
                {current.languages.join(', ')}（默认 {current.default_language}）
              </div>
            </div>
            <div className="luka-readonly-cell">
              <div className="luka-readonly-cell-label">站点状态</div>
              <div className="luka-readonly-cell-val">
                <span className={`l-badge ${current.is_enabled ? 'green' : 'amber'}`}>
                  {current.is_enabled ? '已启用（对外开放）' : '已停用（访问拦截）'}
                </span>
              </div>
            </div>
            <div className="luka-readonly-cell" style={{ gridColumn: '1 / -1' }}>
              <div className="luka-readonly-cell-label">多语言站点名称</div>
              <div className="luka-readonly-cell-val" style={{ fontSize: '0.84rem', fontWeight: 500 }}>
                简中：{current.site_name_i18n?.['zh-Hans'] || '—'} ｜ 繁中：{current.site_name_i18n?.['zh-Hant'] || '—'} ｜
                EN：{current.site_name_i18n?.en || '—'} ｜ TH：{current.site_name_i18n?.th || '—'}
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={saveSite} className="luka-form-grid luka-form-grid-3">
            <label>
              <span className="luka-label-row">
                站点编码 (ISO-3166)
                <HelpTip text="两位或多位国家站点大写编码，如 TH、MY、SG；创建后不可更改。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={siteCode}
                onChange={(e) => setSiteCode(e.target.value)}
                disabled={!canWrite || !isEditing || (!isCreating && Boolean(current))}
                placeholder="如 TH / MY / SG"
                required
              />
            </label>
            <label>
              <span className="luka-label-row">
                币种 (ISO-4217)
                <HelpTip text="三位国际货币代码，如 THB、MYR、SGD、USD。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                disabled={!canWrite || !isEditing}
                required
              />
            </label>
            <label>
              <span className="luka-label-row">
                币种符号
                <HelpTip text="前台展示金额时的货币符号，如 ฿、RM、$。" />
              </span>
              <input
                className="luka-input"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                disabled={!canWrite || !isEditing}
                required
              />
            </label>
            <label>
              <span className="luka-label-row">
                展示小数位
                <HelpTip text="本币最小单位换算位数，THB/MYR/USD 均为 2（即 1 元 = 100 分），JPY 填 0。" />
              </span>
              <input
                className="luka-input luka-mono"
                type="number"
                min={0}
                max={6}
                value={decimals}
                onChange={(e) => setDecimals(Number(e.target.value))}
                disabled={!canWrite || !isEditing}
              />
            </label>
            <label>
              <span className="luka-label-row">
                IANA 时区
                <HelpTip text="标准 IANA 时区名，例如 Asia/Bangkok、Asia/Kuala_Lumpur。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={ianaTz}
                onChange={(e) => setIanaTz(e.target.value)}
                disabled={!canWrite || !isEditing}
                placeholder="Asia/Bangkok"
                required
              />
            </label>
            <label>
              <span className="luka-label-row">
                结算模式
                <HelpTip text="LOCAL_CURRENCY 表示玩家钱包直接按本币记账；USD_BASE 表示底层美元记账按汇率展示。" />
              </span>
              <select
                className="luka-select"
                value={settlementMode}
                onChange={(e) => setSettlementMode(e.target.value as 'LOCAL_CURRENCY' | 'USD_BASE')}
                disabled={!canWrite || !isEditing}
              >
                <option value="LOCAL_CURRENCY">LOCAL_CURRENCY（本币记账）</option>
                <option value="USD_BASE">USD_BASE（美元结算展示换算）</option>
              </select>
            </label>
            <label>
              <span className="luka-label-row">
                语言顺序（逗号分隔）
                <HelpTip text="支持的语言代码列表，如 th,en,zh-Hans,zh-Hant；默认语言必须包含在列表中。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={langs}
                onChange={(e) => setLangs(e.target.value)}
                disabled={!canWrite || !isEditing}
                required
              />
            </label>
            <label>
              <span className="luka-label-row">
                默认语言
                <HelpTip text="新访客首次打开该站点时自动展示的默认语言代码（如 th 或 en）。" />
              </span>
              <input
                className="luka-input luka-mono"
                value={defLang}
                onChange={(e) => setDefLang(e.target.value)}
                disabled={!canWrite || !isEditing}
                required
              />
            </label>
            <label className="luka-check-row">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                disabled={!canWrite || !isEditing}
              />
              <span className="luka-label-row">
                启用站点（新站默认关闭）
                <HelpTip text="关闭时，C 端与公共接口将拒绝该站点流量，直到汇率与业务策略全部配齐再开启。" />
              </span>
            </label>
            <label>
              <span>站点名称 · 简体中文</span>
              <input
                className="luka-input"
                value={nameZhHans}
                onChange={(e) => setNameZhHans(e.target.value)}
                disabled={!canWrite || !isEditing}
                placeholder="泰国站"
              />
            </label>
            <label>
              <span>站点名称 · 繁體中文</span>
              <input
                className="luka-input"
                value={nameZhHant}
                onChange={(e) => setNameZhHant(e.target.value)}
                disabled={!canWrite || !isEditing}
                placeholder="泰國站"
              />
            </label>
            <label>
              <span>站点名称 · English / 泰语 (th)</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="luka-input"
                  value={nameEn}
                  onChange={(e) => setNameEn(e.target.value)}
                  disabled={!canWrite || !isEditing}
                  placeholder="Thailand"
                />
                <input
                  className="luka-input"
                  value={nameTh}
                  onChange={(e) => setNameTh(e.target.value)}
                  disabled={!canWrite || !isEditing}
                  placeholder="ไทย"
                />
              </div>
            </label>

            {canWrite && isEditing && (
              <div className="luka-span-full luka-actions-row">
                <button type="submit" className="luka-btn primary" disabled={submitting}>
                  {submitting
                    ? '保存中（已防重）...'
                    : isCreating
                      ? '确认创建新站点'
                      : `保存站点配置（乐观锁 v${current?.version ?? 0}）`}
                </button>
                <button type="button" className="luka-btn" onClick={cancelEdit} disabled={submitting}>
                  取消编辑
                </button>
              </div>
            )}
          </form>
        )}
      </div>
    </div>
  );
}

interface PoliciesPageProps {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function PoliciesPage({ operator, perms, sites, activeSite }: PoliciesPageProps) {
  const canWrite = hasPerm(operator, perms, 'site:policy:write');
  const current = sites.find((s) => s.site_code === activeSite) ?? null;
  const currency = current?.currency ?? 'THB';
  const symbol = current?.display_symbol ?? '฿';
  const decimals = current?.display_decimals ?? 2;

  const [purpose, setPurpose] = useState<PolicyPurpose>('TOPUP');
  const [policyState, setPolicyState] = useState<PolicyStateResponse | null>(null);
  const [draft, setDraft] = useState<PolicyFormDraft>(() =>
    buildRecommendedPolicyDraft('TOPUP', activeSite || 'TH', currency),
  );
  const [isEditing, setIsEditing] = useState(false);
  const [effectiveLocal, setEffectiveLocal] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setPolicyState(null);
    setIsEditing(false);
    setEffectiveLocal('');
    setToast(null);
    if (!activeSite) return;
    setLoading(true);
    adminFetch<PolicyStateResponse>(`/api/v1/admin/sites/${activeSite}/policies/${purpose}`)
      .then((res) => {
        if (cancelled) return;
        setPolicyState(res);
        setDraft(policyJsonToDraft(purpose, res.active?.config_json, activeSite, currency, decimals));
      })
      .catch((err) => {
        if (!cancelled) {
          setPolicyState(null);
          setDraft(buildRecommendedPolicyDraft(purpose, activeSite, currency));
          setToast({ kind: 'err', text: `读取策略失败：${err instanceof Error ? err.message : String(err)}` });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSite, purpose, currency, decimals]);

  const compiledPreview = useMemo(() => policyDraftToJson(draft, decimals), [draft, decimals]);

  function startEdit() {
    if (!canWrite) return;
    setDraft(policyJsonToDraft(purpose, policyState?.active?.config_json, activeSite, currency, decimals));
    setIsEditing(true);
    setToast(null);
  }

  function cancelEdit() {
    setDraft(policyJsonToDraft(purpose, policyState?.active?.config_json, activeSite, currency, decimals));
    setEffectiveLocal('');
    setIsEditing(false);
    setToast(null);
  }

  function fillRecommended() {
    setDraft(buildRecommendedPolicyDraft(purpose, activeSite, currency));
    setIsEditing(true);
    setToast({
      kind: 'ok',
      text: `已一键填入 ${activeSite} 站「${POLICY_PURPOSE_META[purpose].label}」推荐配置，请核对各项数值后发布。`,
    });
  }

  async function publishPolicy(e: FormEvent) {
    e.preventDefault();
    if (!canWrite || !activeSite || !isEditing || submitting) return;
    setToast(null);

    const compiled = policyDraftToJson(draft, decimals);
    if (!compiled.ok) {
      setToast({ kind: 'err', text: `参数校验未通过：${compiled.error}` });
      return;
    }

    const expectedVersion = policyState?.active?.version ?? 0;
    const meta = POLICY_PURPOSE_META[purpose];
    if (
      !window.confirm(
        `二次确认：确定发布 ${activeSite} 站「${meta.label} (${purpose})」新版本 v${expectedVersion + 1} 吗？发布后将立即切流生效。`,
      )
    ) {
      return;
    }

    setSubmitting(true);
    try {
      const created = await adminFetch<SitePolicy>(`/api/v1/admin/sites/${activeSite}/policies/${purpose}`, {
        method: 'POST',
        body: JSON.stringify({
          expected_version: expectedVersion,
          config_json: compiled.config,
          effective_at_local: effectiveLocal.trim() || undefined,
        }),
      });
      setToast({ kind: 'ok', text: `策略 ${activeSite} / ${meta.label} v${created.version} 发布成功（ID: ${created.id}）` });
      const next = await adminFetch<PolicyStateResponse>(`/api/v1/admin/sites/${activeSite}/policies/${purpose}`);
      setPolicyState(next);
      setDraft(policyJsonToDraft(purpose, next.active?.config_json, activeSite, currency, decimals));
      setEffectiveLocal('');
      setIsEditing(false);
    } catch (err) {
      setToast({ kind: 'err', text: `发布失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setSubmitting(false);
    }
  }

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶部选择已授权站点。</div>
      </div>
    );
  }

  const activeMeta = POLICY_PURPOSE_META[purpose];

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>业务策略版本（{activeSite}）</h1>
          <p>
            按用途可视化维护 <code>cnf_site_policies</code> 不可变策略版本；所有金额/比例按正常人类单位录入，后端自动精确转换；默认只读防误触。
          </p>
        </div>
        <span className={`l-badge ${policyState?.is_open ? 'green' : 'amber'}`}>
          {loading
            ? '读取中...'
            : policyState?.is_open
              ? `已启用 · v${policyState.active?.version}`
              : '未配置 · 默认关闭'}
        </span>
      </div>

      <div className="luka-tab-bar" role="tablist" aria-label="Policy Purpose">
        {POLICY_PURPOSES.map((p) => {
          const meta = POLICY_PURPOSE_META[p];
          const isActive = p === purpose;
          return (
            <div key={p} className={`luka-tab-item-wrap${isActive ? ' active' : ''}`}>
              <button
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`luka-tab-btn${isActive ? ' active' : ''}`}
                onClick={() => setPurpose(p)}
              >
                {meta.label}
              </button>
              <HelpTip text={`${meta.code}：${meta.tip}`} />
            </div>
          );
        })}
      </div>

      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">
            {activeSite} · {activeMeta.label}（<code>{purpose}</code>）
            <HelpTip text={activeMeta.tip} />
          </h2>
          <div className="luka-actions-row">
            {!canWrite ? (
              <span className="l-badge amber">只读权限（缺少 site:policy:write）</span>
            ) : !isEditing ? (
              <>
                <span className="l-badge gray">只读保护态</span>
                <button type="button" className="luka-btn primary sm" onClick={startEdit} disabled={loading}>
                  {policyState?.active ? '编辑并发布新版' : '配置并启用该策略'}
                </button>
              </>
            ) : (
              <>
                <span className="l-badge amber">编辑中（发布前二次确认）</span>
                <button type="button" className="luka-btn sm" onClick={fillRecommended} disabled={submitting}>
                  一键填入推荐模板
                </button>
              </>
            )}
          </div>
        </div>

        {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

        {!policyState?.active && !isEditing && !loading ? (
          <div className="luka-empty">
            当前站点尚未配置 <strong>{activeMeta.label}（{purpose}）</strong>，遵循 T0-6 原则默认关闭。点击右上角「配置并启用该策略」即可填写参数并发布 v1。
          </div>
        ) : (
          <form onSubmit={publishPolicy}>
            {isEditing && (
              <div className="luka-form-grid" style={{ marginBottom: 12 }}>
                <label>
                  <span className="luka-label-row">
                    生效时间（按站点时区 {current?.iana_timezone ?? 'UTC'}，留空即刻生效）
                    <HelpTip text="默认留空表示发布后立即生效；不支持填写未来预约时间，避免提前放开未审核配置。" />
                  </span>
                  <input
                    className="luka-input luka-mono"
                    value={effectiveLocal}
                    onChange={(e) => setEffectiveLocal(e.target.value)}
                    placeholder="留空即刻生效，或 YYYY-MM-DD HH:MM:SS"
                    disabled={!canWrite || !isEditing}
                  />
                </label>
              </div>
            )}

            <PolicyFormEditor
              draft={draft}
              editing={isEditing && canWrite}
              currency={currency}
              symbol={symbol}
              onChange={setDraft}
            />

            {canWrite && isEditing && (
              <div className="luka-actions-row" style={{ marginTop: 14 }}>
                <button type="submit" className="luka-btn primary" disabled={loading || submitting}>
                  {submitting
                    ? '发布中（已防重）...'
                    : `发布 ${activeMeta.label} 新版本（v${(policyState?.active?.version ?? 0) + 1}）`}
                </button>
                <button type="button" className="luka-btn" onClick={cancelEdit} disabled={submitting}>
                  取消编辑
                </button>
              </div>
            )}

            <details className="luka-json-details">
              <summary>
                查看底层标准整数 JSON 快照（只读审计视图，系统已自动转换 minor / micro_usd / permille / bps）
              </summary>
              <pre className="luka-json-pre">
                {compiledPreview.ok
                  ? JSON.stringify(compiledPreview.config, null, 2)
                  : `校验提示：${compiledPreview.error}`}
              </pre>
            </details>
          </form>
        )}
      </section>

      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">版本发布历史（{policyState?.history?.length ?? 0}）</h2>
        </div>
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>版本</th>
                <th>状态</th>
                <th>生效时间 (UTC)</th>
                <th>发布人</th>
                <th>创建时间 (UTC)</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {(policyState?.history ?? []).length === 0 ? (
                <tr>
                  <td colSpan={6} className="luka-empty">
                    当前站点 {activeMeta.label} 尚无历史版本（默认关闭）。
                  </td>
                </tr>
              ) : (
                (policyState?.history ?? []).map((item) => (
                  <tr key={item.id}>
                    <td className="luka-num-nowrap">
                      <strong>v{item.version}</strong>
                    </td>
                    <td>
                      <span className={`l-badge ${item.is_active ? 'green' : 'gray'}`}>
                        {item.is_active ? '生效中' : '历史'}
                      </span>
                    </td>
                    <td className="luka-num-nowrap">{item.effective_at}</td>
                    <td>{item.create_by}</td>
                    <td className="luka-num-nowrap">{item.created_at}</td>
                    <td>
                      {canWrite ? (
                        <button
                          type="button"
                          className="luka-btn sm"
                          onClick={() => {
                            setDraft(policyJsonToDraft(purpose, item.config_json ?? {}, activeSite, currency, decimals));
                            setIsEditing(true);
                            setToast({
                              kind: 'ok',
                              text: `已将历史版本 v${item.version} 载入可视化表单（编辑中），核对后点击发布即可回滚/生成新版本。`,
                            });
                          }}
                        >
                          载入编辑
                        </button>
                      ) : (
                        <span className="luka-field-hint">—</span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
