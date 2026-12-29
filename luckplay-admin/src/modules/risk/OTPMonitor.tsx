import { useEffect, useState } from 'react';
import { adminFetch, hasPerm, type Operator } from '../../app/api';
import { useAdminFeedback } from '../../shared/ConfirmProvider';
import {
  fetchAntiAbusePolicy,
  publishAntiAbusePolicy,
  validateAntiAbusePolicyForm,
  type AntiAbusePolicyConfig,
  type AntiAbusePolicyStateResponse,
} from './antiAbuseApi';
import { EmailProvider } from './EmailProvider';
import { recordChannels } from './providerRules';
import { SMSProvider } from './SMSProvider';
import './otp-monitor.css';

type Page = { used?: number; rows: string[][]; trend: string[][]; today: string; next: string };
type Props = { site: string; operator: Operator; perms: string[]; locale: string };
const limits = [
  'phone_daily_target_cap',
  'phone_daily_user_cap',
  'phone_daily_device_cap',
  'phone_cooldown_sec',
  'phone_daily_channel_cap',
] as const;
const kinds = ['SEND', 'BLOCK', 'daily', 'policy'];

export function OTPMonitor({ site, operator, perms, locale }: Props) {
  const { confirm, notify } = useAdminFeedback();
  const t = (cn: string, tw: string, en: string) => (locale === 'en' ? en : locale === 'zh-Hant' ? tw : cn);
  const [tab, setTab] = useState(1);
  const [kind, setKind] = useState(0);
  const [stack, setStack] = useState(['']);
  const [size, setSize] = useState(20);
  const [version, refresh] = useState(0);
  const [pages, setPages] = useState<Page[]>([]);
  const [policy, setPolicy] = useState<AntiAbusePolicyStateResponse>();
  const [draft, edit] = useState<AntiAbusePolicyConfig>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const canEdit = hasPerm(operator, perms, 'risk:policy:write');
  const names = [
    t('综合概览', '綜合概覽', 'Overview'),
    t('手机短信', '手機簡訊', 'SMS'),
    t('邮箱验证码', '郵箱驗證碼', 'Email'),
    'WhatsApp',
  ];
  const labels = [
    t('手机号', '手機號', 'Phone'),
    t('账号', '帳號', 'Account'),
    t('设备', '裝置', 'Device'),
    t('冷却秒数', '冷卻秒數', 'Cooldown (s)'),
    t('通道总量', '通道總量', 'Channel'),
  ];
  const views = [
    t('发送记录', '發送紀錄', 'Attempts'),
    t('拦截样本', '攔截樣本', 'Blocks'),
    t('每日统计', '每日統計', 'Daily'),
    t('策略操作', '策略操作', 'Policy history'),
  ];
  const metrics = [
    t('提交发送', '提交發送', 'Submitted'),
    t('已受理', '已受理', 'Accepted'),
    t('验证成功', '驗證成功', 'Verified'),
    t('已拦截', '已攔截', 'Blocked'),
    t('结果未知', '結果未知', 'Unknown'),
  ];
  const cursor = stack[stack.length - 1];
  useEffect(() => {
    if (!site) return;
    let current = true;
    setError('');
    setBusy(true);
    setPages([]);
    setPolicy(undefined);
    const channels = tab === 0 ? recordChannels : [recordChannels[tab - 1]];
    const load = (channel: string) =>
      adminFetch<Page>(
        '/api/v1/admin/otp/records?' +
          new URLSearchParams({
            site_code: site,
            channel,
            kind: tab ? kinds[kind] : 'daily',
            size: String(size),
            cursor,
          }),
      );
    Promise.all([Promise.all(channels.map(load)), tab === 1 ? fetchAntiAbusePolicy(site) : undefined])
      .then(([rows, p]) => {
        if (current) {
          setPages(rows);
          setPolicy(p);
        }
      })
      .catch((e) => {
        if (current) setError(String(e));
      })
      .finally(() => {
        if (current) setBusy(false);
      });
    return () => {
      current = false;
    };
  }, [site, tab, kind, cursor, size, version]);
  const cfg = policy?.effective;
  const page = pages[0];
  const reset = () => {
    setStack(['']);
    edit(undefined);
    setPages([]);
    setPolicy(undefined);
  };
  const save = async (next: AntiAbusePolicyConfig) => {
    if (!policy?.active_policy || !canEdit || saving) return;
    const invalid = validateAntiAbusePolicyForm(next);
    if (invalid) {
      notify('err', invalid);
      return;
    }
    const toggle = next.sms_paused !== cfg?.sms_paused;
    if (
      !(await confirm({
        title:
          site +
          ' · ' +
          (toggle
            ? next.sms_paused
              ? t('紧急停发', '緊急停發', 'Pause SMS')
              : t('恢复短信', '恢復簡訊', 'Resume SMS')
            : t('发布新规则', '發布新規則', 'Publish rules')),
        message: t(
          '下一次发码生效，保留当天计数。已提交的消息无法撤回。',
          '下次發碼生效，保留當天計數。已提交的訊息無法撤回。',
          'Applies to new sends. Counts remain. Submitted messages cannot be recalled.',
        ),
        tone: toggle && next.sms_paused ? 'danger' : 'primary',
      }))
    )
      return;
    setSaving(true);
    try {
      await publishAntiAbusePolicy(site, policy.active_policy.version, next);
      reset();
      refresh((v) => v + 1);
      notify('ok', t('规则已发布', '規則已發布', 'Published'));
    } catch (e) {
      notify('err', String(e));
      reset();
      refresh((v) => v + 1);
    } finally {
      setSaving(false);
    }
  };
  const trend = new Map<string, number[]>();
  pages.forEach((p) =>
    p.trend.forEach(([day, ...values]) => {
      const prior = trend.get(day);
      trend.set(
        day,
        values.map((v, i) => Number(v) + (prior?.[i] ?? 0)),
      );
    }),
  );
  const today = trend.get(page?.today) ?? metrics.map(() => 0);
  const purposes: Record<string, string> = {
    EMAIL_LOGIN: t('邮箱登录', '郵箱登入', 'Email login'),
    EMAIL_CHANGE_OLD: t('换绑旧邮箱', '換綁舊郵箱', 'Verify old email'),
    EMAIL_CHANGE_NEW: t('换绑新邮箱', '換綁新郵箱', 'Verify new email'),
    PHONE_VERIFY: t('手机验证', '手機驗證', 'Phone verification'),
    ADMIN_TEST: t('管理员测试', '管理員測試', 'Admin test'),
  };
  const headers =
    kind === 2
      ? [t('日期', '日期', 'Date'), ...metrics]
      : kind === 3
        ? [t('日期', '日期', 'Date'), 'Version', 'UTC', t('操作人', '操作人', 'Actor')]
        : [
            'UTC',
            'User ID',
            t('目标', '目標', 'Target'),
            t('用途', '用途', 'Purpose'),
            t('供应商', '供應商', 'Provider'),
            t('状态', '狀態', 'Status'),
            t('原因', '原因', 'Reason'),
            t('验证', '驗證', 'Verified'),
          ];
  const quota = cfg?.phone_daily_channel_cap ?? 0;
  const used = page?.used ?? today[0];
  return (
    <div className="otp-monitor">
      <div className="luka-page-head">
        <h1>
          {t('验证码监控中心', '驗證碼監控中心', 'OTP Monitor')} · {site}
        </h1>
        <button
          className="luka-btn"
          disabled={busy || saving || !!draft}
          onClick={() => refresh((v) => v + 1)}
        >
          {t('刷新', '重新整理', 'Refresh')}
        </button>
      </div>
      <nav>
        {names.map((name, i) => (
          <button
            key={i}
            disabled={saving}
            className={'luka-btn ' + (i === tab ? 'primary' : '')}
            onClick={() => {
              if (tab !== i) {
                reset();
                setTab(i);
                setKind(0);
              }
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      {tab !== 1 && (
        <p>
          {t(
            '邮箱与 WhatsApp 均未开通真实投递。MOCK 为模拟记录，受理不代表送达。',
            '郵箱與 WhatsApp 尚未開通實際投遞。MOCK 為模擬紀錄，受理不代表送達。',
            'Live email and WhatsApp are unavailable. MOCK is simulated. Acceptance does not guarantee delivery.',
          )}
        </p>
      )}
      {tab === 2 && operator.is_super_admin && page && <EmailProvider locale={locale} />}
      {tab === 1 && operator.is_super_admin && page && (
        <SMSProvider
          locale={locale}
          site={site}
          canTest={
            !!policy?.active_policy &&
            cfg?.phone_otp_channel === 'PHONE_SMS_OTP' &&
            !cfg.sms_paused &&
            used < quota &&
            !saving &&
            !draft
          }
          onTest={() => {
            reset();
            setKind(0);
            refresh((v) => v + 1);
          }}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {busy && <p>…</p>}
      {page && (
        <>
          <div className="otp-metrics">
            {metrics.map((m, i) => (
              <section className="luka-card" key={i}>
                {page.today} · {m}
                <b>{today[i]}</b>
              </section>
            ))}
          </div>
          <div className="otp-panels">
            <section className="luka-card">
              <strong>
                {t('近 7 天 · 发送 / 拦截', '近 7 天 · 發送 / 攔截', '7 days · Submitted / blocked')}
              </strong>
              {Array.from(trend)
                .sort()
                .map(([d, v]) => (
                  <div className="otp-day" key={d}>
                    <span>{d}</span>
                    <progress max={Math.max(1, ...Array.from(trend.values(), (x) => x[0]))} value={v[0]} />
                    <span>
                      {v[0]} / {v[3]}
                    </span>
                  </div>
                ))}
              {!trend.size && <p>{t('暂无数据', '暫無資料', 'No data')}</p>}
            </section>
            {cfg && (
              <section className="luka-card">
                <strong>
                  {t('发送规则 · 每日上限', '發送規則 · 每日上限', 'Daily limits')} · v
                  {policy.active_policy?.version ?? 0}
                </strong>
                <p>
                  {cfg.sms_paused
                    ? t('短信已停发', '簡訊已停發', 'SMS paused')
                    : !policy.active_policy || cfg.phone_otp_channel !== 'PHONE_SMS_OTP'
                      ? t('短信未选用', '簡訊未選用', 'SMS not selected')
                      : t(
                          '策略允许短信，实际投递取决于 Hub 配置',
                          '策略允許簡訊，投遞取決於 Hub 設定',
                          'SMS permitted by policy. Hub configuration required.',
                        )}
                </p>
                <progress max={quota} value={used} /> {used} / {quota}
                {limits.map((k, i) => (
                  <label key={k}>
                    {labels[i]}
                    {draft ? (
                      <input
                        type="number"
                        disabled={saving}
                        value={draft[k]}
                        onChange={(e) => edit({ ...draft, [k]: Number(e.target.value) })}
                      />
                    ) : (
                      <b>{cfg[k]}</b>
                    )}
                  </label>
                ))}
                {canEdit && policy.active_policy && (
                  <nav>
                    <button
                      className="luka-btn primary"
                      disabled={saving}
                      onClick={() => (draft ? void save(draft) : edit({ ...cfg }))}
                    >
                      {draft ? t('保存并生效', '儲存並生效', 'Publish') : t('编辑规则', '編輯規則', 'Edit')}
                    </button>
                    {draft ? (
                      <button className="luka-btn" disabled={saving} onClick={() => edit(undefined)}>
                        {t('取消', '取消', 'Cancel')}
                      </button>
                    ) : (
                      <button
                        className="luka-btn"
                        style={{ color: '#b42318' }}
                        disabled={saving}
                        onClick={() => void save({ ...cfg, sms_paused: !cfg.sms_paused })}
                      >
                        {cfg.sms_paused
                          ? t('恢复发送', '恢復發送', 'Resume')
                          : t('紧急停发', '緊急停發', 'Pause SMS')}
                      </button>
                    )}
                  </nav>
                )}
              </section>
            )}
          </div>
          {tab !== 0 && (
            <section className="luka-card">
              <nav>
                {views.slice(0, tab === 1 ? 4 : 3).map((name, i) => (
                  <button
                    disabled={saving || !!draft}
                    key={i}
                    className={'luka-btn ' + (i === kind ? 'primary' : '')}
                    onClick={() => {
                      if (kind !== i) {
                        reset();
                        setKind(i);
                      }
                    }}
                  >
                    {name}
                  </button>
                ))}
              </nav>
              <div style={{ overflowX: 'auto' }}>
                <table className="luka-table">
                  <thead>
                    <tr>
                      {headers.map((h, i) => (
                        <th key={i}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.rows.map((row) => (
                      <tr key={row[0] + '/' + row[1]}>
                        {row.slice(kind < 2 ? 2 : 0).map((v, i) => (
                          <td key={i}>{kind < 2 && i === 3 ? (purposes[v] ?? v) : v}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!page.rows.length && <p>{t('暂无记录', '暫無紀錄', 'No records')}</p>}
              <nav>
                <select
                  disabled={saving || !!draft}
                  value={size}
                  onChange={(e) => {
                    reset();
                    setSize(Number(e.target.value));
                  }}
                >
                  {[20, 50, 100].map((n) => (
                    <option key={n}>{n}</option>
                  ))}
                </select>
                <button
                  className="luka-btn"
                  disabled={!!draft || saving || stack.length === 1}
                  onClick={() => setStack(stack.slice(0, -1))}
                >
                  {t('上一页', '上一頁', 'Previous')}
                </button>
                {stack.length}
                <button
                  className="luka-btn"
                  disabled={!!draft || saving || !page.next}
                  onClick={() => setStack([...stack, page.next])}
                >
                  {t('下一页', '下一頁', 'Next')}
                </button>
              </nav>
            </section>
          )}
        </>
      )}
    </div>
  );
}
