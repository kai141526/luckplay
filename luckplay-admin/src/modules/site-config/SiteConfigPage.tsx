import { useEffect, useState, type FormEvent } from 'react';
import { adminFetch, type Site, type SitePolicy } from '../../app/api';

const PURPOSES = ['TOPUP', 'FIRST_DEPOSIT', 'CASHOUT', 'SHIPPING', 'PACK_MARGIN', 'WRITEOFF'] as const;

interface PolicyStateResponse {
  site_code: string;
  purpose: string;
  is_open: boolean;
  active: SitePolicy | null;
  history: SitePolicy[];
}

export function SiteConfigPage({
  sites,
  activeSite,
  onSitesChanged,
}: {
  sites: Site[];
  activeSite: string;
  onSitesChanged: () => void;
}) {
  const current = sites.find((s) => s.site_code === activeSite) ?? null;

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
  const [siteMsg, setSiteMsg] = useState('');

  const [purpose, setPurpose] = useState<(typeof PURPOSES)[number]>('TOPUP');
  const [policyState, setPolicyState] = useState<PolicyStateResponse | null>(null);
  const [policyJSON, setPolicyJSON] = useState('{}');
  const [effectiveLocal, setEffectiveLocal] = useState('');
  const [policyMsg, setPolicyMsg] = useState('');

  useEffect(() => {
    setSiteMsg('');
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

  useEffect(() => {
    let cancelled = false;
    setPolicyState(null);
    setPolicyJSON('{}');
    setPolicyMsg('');
    if (!activeSite) return;
    adminFetch<PolicyStateResponse>(`/api/v1/admin/sites/${activeSite}/policies/${purpose}`)
      .then((res) => {
        if (cancelled) return;
        setPolicyState(res);
        setPolicyJSON(res.active?.config_json ? JSON.stringify(res.active.config_json, null, 2) : '{}');
      })
      .catch(() => {
        if (!cancelled) {
          setPolicyState(null);
          setPolicyJSON('{}');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeSite, purpose]);

  async function saveSite(e: FormEvent) {
    e.preventDefault();
    setSiteMsg('');
    try {
      const parsedNameI18n = JSON.parse(siteNameI18nJSON);
      const langList = langs.split(',').map((s) => s.trim()).filter(Boolean);
      const payload = {
        site_code: siteCode.trim().toUpperCase(),
        site_name_i18n: parsedNameI18n,
        currency: currency.trim().toUpperCase(),
        display_symbol: symbol.trim(),
        display_decimals: Number(decimals),
        iana_timezone: ianaTz.trim(),
        languages: langList,
        default_language: defLang.trim(),
        settlement_mode: settlementMode,
        is_enabled: enabled,
        expected_version: current && current.site_code === siteCode.trim().toUpperCase() ? current.version : 0,
      };
      if (current && current.site_code === payload.site_code) {
        await adminFetch<Site>(`/api/v1/admin/sites/${payload.site_code}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setSiteMsg('站点配置已更新（乐观锁校验通过）');
      } else {
        await adminFetch<Site>('/api/v1/admin/sites', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setSiteMsg('站点创建成功');
      }
      onSitesChanged();
    } catch (err) {
      setSiteMsg(`保存失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function publishPolicy(e: FormEvent) {
    e.preventDefault();
    setPolicyMsg('');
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
      setPolicyMsg(`策略 ${purpose} v${created.version} 发布成功（ID: ${created.id}）`);
      const next = await adminFetch<PolicyStateResponse>(`/api/v1/admin/sites/${activeSite}/policies/${purpose}`);
      setPolicyState(next);
    } catch (err) {
      setPolicyMsg(`发布失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
      <section style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 16 }}>
        <h3 style={{ marginTop: 0 }}>多国站点基础配置（`cnf_sites`）</h3>
        <form onSubmit={saveSite} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label>站点编码：<input value={siteCode} onChange={(e) => setSiteCode(e.target.value)} required /></label>
          <label>
            多语言名称 JSON：
            <input value={siteNameI18nJSON} onChange={(e) => setSiteNameI18nJSON(e.target.value)} required style={{ width: '100%', fontFamily: 'monospace' }} />
          </label>
          <label>币种 (ISO-4217)：<input value={currency} onChange={(e) => setCurrency(e.target.value)} required /></label>
          <label>币种符号：<input value={symbol} onChange={(e) => setSymbol(e.target.value)} required /></label>
          <label>小数位数：<input type="number" min={0} max={6} value={decimals} onChange={(e) => setDecimals(Number(e.target.value))} /></label>
          <label>IANA 时区：<input value={ianaTz} onChange={(e) => setIanaTz(e.target.value)} required /></label>
          <label>语言顺序 (逗号分隔)：<input value={langs} onChange={(e) => setLangs(e.target.value)} required /></label>
          <label>默认语言：<input value={defLang} onChange={(e) => setDefLang(e.target.value)} required /></label>
          <label>
            结算模式：
            <select value={settlementMode} onChange={(e) => setSettlementMode(e.target.value as 'LOCAL_CURRENCY' | 'USD_BASE')}>
              <option value="LOCAL_CURRENCY">LOCAL_CURRENCY（本币记账）</option>
              <option value="USD_BASE">USD_BASE（美元结算展示换算）</option>
            </select>
          </label>
          <label>
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} /> 启用站点（默认关闭）
          </label>
          {siteMsg && <div style={{ fontSize: 13, color: '#0369a1' }}>{siteMsg}</div>}
          <button type="submit">保存站点配置（v{current?.version ?? 0}）</button>
        </form>
      </section>

      <section style={{ border: '1px solid #e2e8f0', borderRadius: 10, padding: 16 }}>
        <h3 style={{ marginTop: 0 }}>分用途版本化策略（未配置即关闭）</h3>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 12 }}>
          {PURPOSES.map((p) => (
            <button key={p} type="button" onClick={() => setPurpose(p)} disabled={p === purpose}>
              {p}
            </button>
          ))}
        </div>
        <div style={{ marginBottom: 8, fontSize: 13 }}>
          当前站点：<strong>{activeSite || '未选择'}</strong> ｜ 状态：
          <strong>{policyState?.is_open ? `已启用 (v${policyState.active?.version})` : '未配置（默认关闭）'}</strong>
        </div>
        <form onSubmit={publishPolicy} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label style={{ fontSize: 13 }}>
            生效时间（按站点时区 {current?.iana_timezone ?? 'UTC'} 录入，留空即刻生效，不支持未来预约）：
            <input value={effectiveLocal} onChange={(e) => setEffectiveLocal(e.target.value)} placeholder="YYYY-MM-DD HH:MM:SS" style={{ width: '100%' }} />
          </label>
          <textarea rows={8} value={policyJSON} onChange={(e) => setPolicyJSON(e.target.value)} style={{ fontFamily: 'monospace' }} />
          {policyMsg && <div style={{ fontSize: 13, color: '#0369a1' }}>{policyMsg}</div>}
          <button type="submit" disabled={!activeSite}>发布新版策略</button>
        </form>
      </section>
    </div>
  );
}
