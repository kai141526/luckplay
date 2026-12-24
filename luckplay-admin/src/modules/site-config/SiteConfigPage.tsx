import { useEffect, useState, type FormEvent } from 'react';
import { adminFetch, hasPerm, type Operator, type Site, type SitePolicy } from '../../app/api';
import { buildRecommendedCashoutTemplate } from '../cashout/cashoutUtils';

const PURPOSES = ['TOPUP', 'FIRST_DEPOSIT', 'CASHOUT', 'SHIPPING', 'PACK_MARGIN', 'WRITEOFF', 'ANTI_ABUSE'] as const;

const PACK_MARGIN_RECOMMENDED_TEMPLATE = {
  max_deposit_fee_permille: 30,
  max_deposit_fee_fixed_minor: 0,
  rebate_envelope_permille: 24,
  min_target_margin_permille: 55,
  cashout_rate_permille: 900,
  sellback_rate_permille: 930,
  ship_deadline_days: 7,
};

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

  const [isCreating, setIsCreating] = useState(false);
  const [siteCode, setSiteCode] = useState(current?.site_code ?? 'TH');
  const [siteNameI18nJSON, setSiteNameI18nJSON] = useState(
    JSON.stringify(current?.site_name_i18n ?? { en: 'Thailand', th: 'ไทย', 'zh-Hans': '泰国站', 'zh-Hant': '泰國站' }),
  );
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

  useEffect(() => {
    setToast(null);
    setIsCreating(false);
    if (current) {
      setSiteCode(current.site_code);
      setSiteNameI18nJSON(JSON.stringify(current.site_name_i18n));
      setCurrency(current.currency);
      setSymbol(current.display_symbol);
      setDecimals(current.display_decimals);
      setIanaTz(current.iana_timezone);
      setLangs(current.languages.join(','));
      setDefLang(current.default_language);
      setSettlementMode(current.settlement_mode);
      setEnabled(current.is_enabled);
    }
  }, [current]);

  function startCreateNew() {
    setIsCreating(true);
    setToast(null);
    setSiteCode('');
    setSiteNameI18nJSON(JSON.stringify({ en: 'Malaysia', 'zh-Hans': '马来西亚站', 'zh-Hant': '馬來西亞站' }));
    setCurrency('MYR');
    setSymbol('RM');
    setDecimals(2);
    setIanaTz('Asia/Kuala_Lumpur');
    setLangs('en,zh-Hans,zh-Hant');
    setDefLang('en');
    setSettlementMode('LOCAL_CURRENCY');
    setEnabled(false);
  }

  async function saveSite(e: FormEvent) {
    e.preventDefault();
    if (!canWrite) return;
    setToast(null);
    setSubmitting(true);
    try {
      const parsedNameI18n = JSON.parse(siteNameI18nJSON);
      const langList = langs.split(',').map((s) => s.trim()).filter(Boolean);
      const normalizedCode = siteCode.trim().toUpperCase();
      const existing = sites.find((s) => s.site_code === normalizedCode) ?? null;
      const payload = {
        site_code: normalizedCode,
        site_name_i18n: parsedNameI18n,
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
        setToast({ kind: 'ok', text: `站点 ${payload.site_code} 配置已更新（乐观锁 v${existing.version} → v${existing.version + 1}）` });
      } else {
        await adminFetch<Site>('/api/v1/admin/sites', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setToast({ kind: 'ok', text: `站点 ${payload.site_code} 创建成功` });
        setIsCreating(false);
        onSelectSite(payload.site_code);
      }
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
          <p>维护 <code>cnf_sites</code> 多国站点币种、IANA 时区、语言顺序与启停开关；写操作强制乐观锁校验。</p>
        </div>
        {canWrite && (
          <button type="button" className="luka-btn primary" onClick={startCreateNew}>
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
                      <button
                        type="button"
                        className="luka-btn sm"
                        onClick={() => {
                          setIsCreating(false);
                          onSelectSite(s.site_code);
                        }}
                      >
                        编辑
                      </button>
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
            {isCreating ? '新增站点配置' : `编辑站点：${current?.site_code ?? '未选择'}（当前 v${current?.version ?? 0}）`}
          </h2>
          {!canWrite && <span className="l-badge amber">只读权限（缺少 site:config:write）</span>}
        </div>

        {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

        <form onSubmit={saveSite} className="luka-form-grid luka-form-grid-3">
          <label>
            <span>站点编码 (ISO-3166)</span>
            <input
              className="luka-input"
              value={siteCode}
              onChange={(e) => setSiteCode(e.target.value)}
              disabled={!canWrite || (!isCreating && Boolean(current))}
              placeholder="如 TH / MY / SG"
              required
            />
          </label>
          <label>
            <span>币种 (ISO-4217)</span>
            <input
              className="luka-input"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              disabled={!canWrite}
              required
            />
          </label>
          <label>
            <span>币种符号</span>
            <input
              className="luka-input"
              value={symbol}
              onChange={(e) => setSymbol(e.target.value)}
              disabled={!canWrite}
              required
            />
          </label>
          <label>
            <span>展示小数位</span>
            <input
              className="luka-input"
              type="number"
              min={0}
              max={6}
              value={decimals}
              onChange={(e) => setDecimals(Number(e.target.value))}
              disabled={!canWrite}
            />
          </label>
          <label>
            <span>IANA 时区</span>
            <input
              className="luka-input"
              value={ianaTz}
              onChange={(e) => setIanaTz(e.target.value)}
              disabled={!canWrite}
              placeholder="Asia/Bangkok"
              required
            />
          </label>
          <label>
            <span>结算模式</span>
            <select
              className="luka-select"
              value={settlementMode}
              onChange={(e) => setSettlementMode(e.target.value as 'LOCAL_CURRENCY' | 'USD_BASE')}
              disabled={!canWrite}
            >
              <option value="LOCAL_CURRENCY">LOCAL_CURRENCY（本币记账）</option>
              <option value="USD_BASE">USD_BASE（美元结算展示换算）</option>
            </select>
          </label>
          <label>
            <span>语言顺序（逗号分隔）</span>
            <input
              className="luka-input"
              value={langs}
              onChange={(e) => setLangs(e.target.value)}
              disabled={!canWrite}
              required
            />
          </label>
          <label>
            <span>默认语言</span>
            <input
              className="luka-input"
              value={defLang}
              onChange={(e) => setDefLang(e.target.value)}
              disabled={!canWrite}
              required
            />
          </label>
          <label className="luka-check-row">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => setEnabled(e.target.checked)}
              disabled={!canWrite}
            />
            <span>启用站点（新站默认关闭）</span>
          </label>
          <label className="luka-span-full">
            <span>多语言站点名 JSON</span>
            <input
              className="luka-input luka-mono"
              value={siteNameI18nJSON}
              onChange={(e) => setSiteNameI18nJSON(e.target.value)}
              disabled={!canWrite}
              required
            />
          </label>
          {canWrite && (
            <div className="luka-span-full luka-actions-row">
              <button type="submit" className="luka-btn primary" disabled={submitting}>
                {submitting
                  ? '保存中...'
                  : isCreating
                    ? '创建新站点'
                    : `保存站点配置（乐观锁 v${current?.version ?? 0}）`}
              </button>
              {isCreating && current && (
                <button type="button" className="luka-btn" onClick={() => setIsCreating(false)}>
                  取消新增
                </button>
              )}
            </div>
          )}
        </form>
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

  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number]>('TOPUP');
  const [policyState, setPolicyState] = useState<PolicyStateResponse | null>(null);
  const [policyJSON, setPolicyJSON] = useState('{}');
  const [effectiveLocal, setEffectiveLocal] = useState('');
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    // Immediately clear draft & policy state on site/purpose switch to prevent cross-site accidental publish.
    setPolicyState(null);
    setPolicyJSON('{}');
    setEffectiveLocal('');
    setToast(null);
    if (!activeSite) return;
    setLoading(true);
    adminFetch<PolicyStateResponse>(`/api/v1/admin/sites/${activeSite}/policies/${purpose}`)
      .then((res) => {
        if (cancelled) return;
        setPolicyState(res);
        setPolicyJSON(res.active?.config_json ? JSON.stringify(res.active.config_json, null, 2) : '{}');
      })
      .catch((err) => {
        if (!cancelled) {
          setPolicyState(null);
          setPolicyJSON('{}');
          setToast({ kind: 'err', text: `读取策略失败：${err instanceof Error ? err.message : String(err)}` });
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeSite, purpose]);

  async function publishPolicy(e: FormEvent) {
    e.preventDefault();
    if (!canWrite || !activeSite) return;
    setToast(null);
    setSubmitting(true);
    try {
      const parsed = JSON.parse(policyJSON);
      const expectedVersion = policyState?.active?.version ?? 0;
      const created = await adminFetch<SitePolicy>(`/api/v1/admin/sites/${activeSite}/policies/${purpose}`, {
        method: 'POST',
        body: JSON.stringify({
          expected_version: expectedVersion,
          config_json: parsed,
          effective_at_local: effectiveLocal.trim() || undefined,
        }),
      });
      setToast({ kind: 'ok', text: `策略 ${activeSite} / ${purpose} v${created.version} 发布成功（ID: ${created.id}）` });
      const next = await adminFetch<PolicyStateResponse>(`/api/v1/admin/sites/${activeSite}/policies/${purpose}`);
      setPolicyState(next);
      setPolicyJSON(next.active?.config_json ? JSON.stringify(next.active.config_json, null, 2) : '{}');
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

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>业务策略版本（{activeSite}）</h1>
          <p>按用途维护 <code>cnf_site_policies</code> 不可变策略版本；遵循 T0-6「未配置即关闭」，新版本发布自动切流并保留历史。</p>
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
        {PURPOSES.map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={p === purpose}
            className={`luka-tab-btn${p === purpose ? ' active' : ''}`}
            onClick={() => setPurpose(p)}
          >
            {p}
          </button>
        ))}
      </div>

      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">
            发布新版策略：{activeSite} · {purpose}
          </h2>
          {!canWrite && <span className="l-badge amber">只读权限（缺少 site:policy:write）</span>}
        </div>

        {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

        <form onSubmit={publishPolicy} className="luka-form-grid">
          <label>
            <span>生效时间（按站点时区 {current?.iana_timezone ?? 'UTC'} 录入，留空即刻生效）</span>
            <input
              className="luka-input"
              value={effectiveLocal}
              onChange={(e) => setEffectiveLocal(e.target.value)}
              placeholder="YYYY-MM-DD HH:MM:SS（不支持未来预约）"
              disabled={!canWrite}
            />
          </label>
          <label>
            <span>策略配置 JSON（<code>config_json</code>）</span>
            <textarea
              className="luka-textarea"
              rows={11}
              value={policyJSON}
              onChange={(e) => setPolicyJSON(e.target.value)}
              disabled={!canWrite}
            />
            {purpose === 'PACK_MARGIN' && (
              <span className="luka-field-hint">
                整数千分比口径（禁小数，如 <code>55</code>=5.5% 硬地板、<code>24</code>=2.4% 返利信封、<code>900</code>=90% 折现上限、<code>930</code>=93% 卖回上限）。后端强校验合理区间：通道费 0~200、返利 0~200、目标毛利 55~500（三项之和 &lt; 800）、折现/卖回 500~1000。
              </span>
            )}
            {purpose === 'CASHOUT' && (
              <span className="luka-field-hint">
                纯整数配置（禁小数，所有阈值采用 <code>micro_usd</code>，1 USD = 1,000,000；渠道起提额采用站点本币最小单位 <code>minor</code>）。后端严格校验通道轨道、USDT 网络（TRC20/BEP20）与自动/双签门槛顺序。
              </span>
            )}
            {purpose === 'FIRST_DEPOSIT' && (
              <span className="luka-field-hint">
                纯整数配置（禁小数）：必填 <code>enabled</code>、<code>min_qualifying_minor</code>；可选开启首充加赠 <code>bonus_enabled</code>、<code>bonus_bps</code>（1~5000）、<code>max_bonus_minor</code>、<code>bonus_shipping_vouchers</code>（0~3）、<code>shipping_voucher_expire_days</code>（1~365）、<code>escrow_pool_code</code> 与前台顶栏提醒 <code>show_top_banner_hint</code>。
              </span>
            )}
          </label>
          {canWrite && (
            <div className="luka-actions-row">
              <button type="submit" className="luka-btn primary" disabled={loading || submitting}>
                {submitting
                  ? '发布中...'
                  : `发布 ${purpose} 新版本（乐观锁 v${policyState?.active?.version ?? 0}）`}
              </button>
              {purpose === 'PACK_MARGIN' && (
                <button
                  type="button"
                  className="luka-btn"
                  onClick={() => {
                    setPolicyJSON(JSON.stringify(PACK_MARGIN_RECOMMENDED_TEMPLATE, null, 2));
                    setToast({
                      kind: 'ok',
                      text: '已填入 PACK_MARGIN 推荐模板（通道费 3.0%、返利 2.4%、最低毛利 5.5%、折现 90%、卖回 93%），可按需微调后发布。',
                    });
                  }}
                >
                  一键填入推荐模板
                </button>
              )}
              {purpose === 'CASHOUT' && (
                <button
                  type="button"
                  className="luka-btn"
                  onClick={() => {
                    setPolicyJSON(JSON.stringify(buildRecommendedCashoutTemplate(activeSite), null, 2));
                    setToast({
                      kind: 'ok',
                      text: `已填入 ${activeSite} 站 CASHOUT 推荐模板（本地银行/PromptPay + USDT TRC20/BEP20，自动秒付 $100、2/2 双签 $1000），可按需微调后发布。`,
                    });
                  }}
                >
                  一键填入 CASHOUT 推荐模板
                </button>
              )}
              <button
                type="button"
                className="luka-btn"
                onClick={() => {
                  try {
                    setPolicyJSON(JSON.stringify(JSON.parse(policyJSON), null, 2));
                  } catch {
                    setToast({ kind: 'err', text: 'JSON 格式非法，无法格式化' });
                  }
                }}
              >
                格式化 JSON
              </button>
            </div>
          )}
        </form>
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
                    当前站点 {purpose} 尚无历史版本（默认关闭）。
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
                      <button
                        type="button"
                        className="luka-btn sm"
                        onClick={() => setPolicyJSON(JSON.stringify(item.config_json ?? {}, null, 2))}
                      >
                        载入编辑
                      </button>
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
