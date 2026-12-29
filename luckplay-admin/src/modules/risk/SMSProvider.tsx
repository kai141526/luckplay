import { useEffect, useState } from 'react';
import { adminFetch } from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import {
  validOptions,
  permitted,
  providerRows,
  testNumber,
  toggleCode,
  type ProviderRules,
} from './providerRules';

type Data = { config: ProviderRules; regions: Record<string, string[]> };
type Props = { site: string; locale: string; canTest: boolean; onTest: () => void };
const path = '/api/v1/admin/otp/providers/ueasytel';
export function SMSProvider({ site, locale, canTest, onTest }: Props) {
  const { confirm, notify } = useAdminFeedback();
  const [data, setData] = useState<Data>();
  const [draft, setDraft] = useState<ProviderRules>();
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [number, setNumber] = useState('');
  const [failure, setFailure] = useState('');
  const t = (cn: string, tw: string, en: string) => (locale === 'en' ? en : locale === 'zh-Hant' ? tw : cn);
  useEffect(() => {
    let live = true;
    adminFetch<Data>(path)
      .then((d) => {
        if (live) setData(d);
      })
      .catch((e) => {
        if (live) setFailure(String(e));
      });
    return () => {
      live = false;
    };
  }, []);
  if (!data) return <p role="status">{failure || '…'}</p>;
  const c = data.config;
  const region = new Intl.DisplayNames([locale], { type: 'region' });
  const english = new Intl.DisplayNames(['en'], { type: 'region' });
  const label = (cc: string) => cc + ' ' + data.regions[cc].map((r) => region.of(r)).join(' / ');
  const matches = Object.keys(data.regions)
    .filter(
      (cc) =>
        !draft?.manual_allow_codes.includes(cc) &&
        (label(cc) + ' ' + data.regions[cc].map((r) => r + ' ' + english.of(r)).join(' '))
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort();
  const close = () => {
    setDraft(undefined);
    setOpen(false);
    setNumber('');
    setSearch('');
  };
  async function save() {
    if (!draft || busy) return;
    const { config_json, version, is_enabled, auto_sync_sites, manual_allow_codes, manual_deny_codes } =
      draft;
    if (
      !(await confirm({
        title: t('发布全局区号规则', '發布全域區號規則', 'Publish global rules'),
        message: t(
          '影响所有站点的新短信请求，保留当天计数。',
          '影響所有站點的新簡訊請求，保留當日計數。',
          'Applies to all sites. Daily counts remain.',
        ),
        tone: 'danger',
      }))
    )
      return;
    setBusy(true);
    try {
      const response = await adminFetch<Data>(path, {
        method: 'PUT',
        body: JSON.stringify({
          config_json: config_json ?? {},
          version,
          is_enabled,
          auto_sync_sites,
          manual_allow_codes,
          manual_deny_codes,
        }),
      });
      setData(response);
      close();
      notify('ok', t('供应商规则已生效', '供應商規則已生效', 'Provider rules published'));
    } catch (e) {
      notify('err', String(e));
    } finally {
      setBusy(false);
    }
  }
  async function test() {
    const phone = testNumber(code, number);
    if (!phone || busy || !canTest || !c.effective.includes(code)) return;
    if (
      !(await confirm({
        title: t('确认发送一条测试短信', '確認發送一條測試簡訊', 'Send one test SMS'),
        message:
          site +
          ' · ' +
          code +
          ' ****' +
          phone.slice(-4) +
          ' · ' +
          t(
            '请确认号码已获授权。真实通道会计费，使用当前站点额度。',
            '請確認號碼已獲授權。真實通道會計費，使用本站額度。',
            'Confirm authorization. Live sends incur charges and use this site’s quota.',
          ),
        tone: 'danger',
      }))
    )
      return;
    setBusy(true);
    try {
      const result = await adminFetch<{ provider: string }>(path + '/test', {
        method: 'POST',
        body: JSON.stringify({ site_code: site, phone, version: c.version, confirm: true }),
      });
      notify(
        'ok',
        result.provider === 'MOCK'
          ? t('模拟成功，未外发', '模擬成功，未外發', 'Mock only. No external send.')
          : t('供应商已受理，待确认送达', '供應商已受理，待確認送達', 'Accepted. Delivery unconfirmed.'),
      );
    } catch (e) {
      notify('err', String(e));
    } finally {
      setBusy(false);
      close();
      onTest();
    }
  }
  return (
    <section className="luka-card otp-provider">
      <div className="otp-row">
        <div>
          <strong>UEasyTel · {t('供应商区号', '供應商區號', 'Provider calling codes')}</strong>{' '}
          <small>
            {t('全站共享', '全站共用', 'All sites')} · v{c.version}
          </small>
          <div className="otp-codes">
            {c.effective.map((cc) => (
              <span key={cc} title={label(cc)}>
                {label(cc)}
              </span>
            ))}
            {!c.effective.length &&
              (c.is_enabled
                ? t('无可用区号', '無可用區號', 'No calling codes')
                : t('已关闭', '已關閉', 'Disabled'))}
          </div>
        </div>
        {!draft && !open && (
          <nav>
            <button className="luka-btn" onClick={() => setDraft(c)}>
              {t('管理区号', '管理區號', 'Manage codes')}
            </button>
            <button
              className="luka-btn primary"
              disabled={!canTest || !c.effective.length}
              onClick={() => {
                setCode(c.effective[0]);
                setOpen(true);
              }}
            >
              {t('发送测试短信', '發送測試簡訊', 'Test SMS')}
            </button>
          </nav>
        )}
      </div>
      {draft && (
        <fieldset disabled={busy}>
          <div className="otp-row">
            <label>
              <input
                type="checkbox"
                checked={draft.is_enabled}
                onChange={(e) => setDraft({ ...draft, is_enabled: e.target.checked })}
              />
              {t('启用供应商', '啟用供應商', 'Enable provider')}
            </label>
            <label>
              <input
                type="checkbox"
                checked={draft.auto_sync_sites}
                onChange={(e) => setDraft({ ...draft, auto_sync_sites: e.target.checked })}
              />
              {t('自动同步已启用站点', '自動同步已啟用站點', 'Sync active sites')}
            </label>
          </div>
          <div className="otp-settings">
            <label>
              {t(
                '发送方 ID（留空沿用环境配置）',
                '發送方 ID（留空沿用環境設定）',
                'Sender ID (blank uses environment)',
              )}
              <input
                className="luka-input"
                maxLength={20}
                placeholder="A–Z / a–z / 0–9"
                value={draft.config_json?.sender_id ?? ''}
                onChange={(e) =>
                  setDraft({ ...draft, config_json: { ...draft.config_json, sender_id: e.target.value } })
                }
              />
            </label>
            <label>
              {t('超时（毫秒）', '逾時（毫秒）', 'Timeout (ms)')}
              <input
                className="luka-input"
                type="number"
                min={1000}
                max={5000}
                placeholder="1000–5000"
                value={draft.config_json?.timeout_ms ?? ''}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    config_json: {
                      ...draft.config_json,
                      timeout_ms: e.target.value === '' ? undefined : Number(e.target.value),
                    },
                  })
                }
              />
            </label>
          </div>
          <input
            type="search"
            className="luka-input"
            placeholder={t('搜索国家、英文名或区号', '搜尋國家、英文名或區號', 'Search by country or code')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search.trim() && (
            <div className="otp-codes">
              {matches.map((cc) => (
                <button
                  key={cc}
                  className="luka-btn"
                  onClick={() => {
                    setDraft({ ...draft, manual_allow_codes: [...draft.manual_allow_codes, cc] });
                    setSearch('');
                  }}
                >
                  ＋ {label(cc)}
                </button>
              ))}
              {matches.length === 0 && t('没有可添加项', '沒有可新增項', 'No matching codes')}
            </div>
          )}
          <div className="otp-code-list">
            {providerRows(draft).map((cc) => {
              const manual = draft.manual_allow_codes.includes(cc),
                denied = draft.manual_deny_codes.includes(cc);
              return (
                <div className="otp-row" key={cc}>
                  <div>
                    <b>{label(cc)}</b>
                    <br />
                    <small>
                      {draft.sources[cc]?.join(', ')} {manual && t('手动添加', '手動新增', 'Manual')} ·{' '}
                      {permitted(draft, cc)
                        ? t('已允许', '已允許', 'Allowed')
                        : t('不允许', '不允許', 'Blocked')}
                    </small>
                  </div>
                  <nav>
                    <button
                      className="luka-btn"
                      onClick={() =>
                        setDraft({ ...draft, manual_deny_codes: toggleCode(draft.manual_deny_codes, cc) })
                      }
                    >
                      {denied ? t('解除禁用', '解除禁用', 'Clear block') : t('禁用', '禁用', 'Block')}
                    </button>
                    {manual && (
                      <button
                        className="luka-btn"
                        onClick={() =>
                          setDraft({ ...draft, manual_allow_codes: toggleCode(draft.manual_allow_codes, cc) })
                        }
                      >
                        {t('移除手动项', '移除手動項', 'Remove manual')}
                      </button>
                    )}
                  </nav>
                </div>
              );
            })}
          </div>
          <p>
            {t(
              '禁用优先于自动同步和手动添加。共享同一区号的地区一起生效。',
              '禁用優先於自動同步和手動新增。共用區號的地區一起生效。',
              'Blocks override manual and synced codes. Shared calling codes apply to all listed regions.',
            )}
          </p>
          <nav>
            <button className="luka-btn" onClick={close}>
              {t('取消', '取消', 'Cancel')}
            </button>
            <button
              className="luka-btn primary"
              disabled={!validOptions(draft.config_json?.sender_id ?? '', draft.config_json?.timeout_ms)}
              onClick={() => void save()}
            >
              {t('保存并生效', '儲存並生效', 'Publish')}
            </button>
          </nav>
        </fieldset>
      )}
      {open && (
        <fieldset disabled={busy}>
          <p>
            {t(
              '跨站测试仅发送以下固定内容，不生成验证码。',
              '跨站測試只發送以下固定內容，不產生驗證碼。',
              'Test only. No valid OTP is generated.',
            )}
          </p>
          <p>Luckplay SMS delivery test. No action required.</p>
          <nav>
            <select aria-label="Calling code" value={code} onChange={(e) => setCode(e.target.value)}>
              {c.effective.map((cc) => (
                <option key={cc} value={cc}>
                  {label(cc)}
                </option>
              ))}
            </select>
            <input
              type="tel"
              autoComplete="off"
              maxLength={22}
              value={number}
              placeholder={t('不含区号及前导 0', '不含區號及前導 0', 'National number without leading 0')}
              onChange={(e) => setNumber(e.target.value)}
            />
            <button className="luka-btn" onClick={close}>
              {t('取消', '取消', 'Cancel')}
            </button>
            <button
              className="luka-btn primary"
              disabled={!testNumber(code, number)}
              onClick={() => void test()}
            >
              {t('发送一条', '發送一條', 'Send one')}
            </button>
          </nav>
        </fieldset>
      )}
    </section>
  );
}
