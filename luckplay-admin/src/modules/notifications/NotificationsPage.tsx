import { useEffect, useState } from 'react';
import type { AdminLocale } from '../../i18n';
import { ApiError, hasPerm, type Operator } from '../../app/api';
import {
  ackNotification,
  EXTERNAL_CHANNEL_LABELS,
  fetchAudienceOptions,
  fetchNotificationChannels,
  fetchNotifications,
  fetchNotificationSummary,
  fetchNotificationTemplates,
  formatDispatchStatusLabel,
  interpolateTemplatePreview,
  markAllNotificationsRead,
  markNotificationRead,
  markNotificationUnread,
  probeNotificationChannel,
  QUICK_RESOLVE_PRESETS,
  resolveNotification,
  resolveNotificationViewId,
  TARGET_VIEW_LABELS,
  testNotificationChannel,
  toggleNotificationChannel,
  updateNotificationChannel,
  updateNotificationTemplate,
  type AlertSeverity,
  type AudienceOptions,
  type ChannelAdapterMode,
  type DeepLinkJumpBanner,
  type NotificationChannel,
  type NotificationItem,
  type NotificationSummary,
  type NotificationTemplate,
  type TestChannelResult,
} from './notificationsApi';

interface NotificationsPageProps {
  operator: Operator;
  perms: string[];
  activeSite: string;
  locale: AdminLocale;
  focusAlertId?: string;
  onJumpToAlert: (banner: DeepLinkJumpBanner) => void;
  onNotificationsChanged: () => void;
}

const ALL_EXTERNAL_CHANNELS = ['WHATSAPP', 'TELEGRAM', 'SLACK', 'LARK', 'EMAIL'];

export function NotificationsPage({
  operator,
  perms,
  activeSite,
  locale,
  focusAlertId,
  onJumpToAlert,
  onNotificationsChanged,
}: NotificationsPageProps) {
  const canHandle = hasPerm(operator, perms, 'ops:notif:handle');
  const canEditTemplates = hasPerm(operator, perms, 'ops:notif:template:write');
  const canEditChannels = hasPerm(operator, perms, 'ops:notif:channel:write');

  const [tab, setTab] = useState<'inbox' | 'templates' | 'channels'>('inbox');
  const [summary, setSummary] = useState<NotificationSummary>({
    unread_count: 0,
    critical_open_count: 0,
    acked_count: 0,
    resolved_count: 0,
    total_count: 0,
  });
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | undefined>();
  const [loadingInbox, setLoadingInbox] = useState(false);

  const [filterSev, setFilterSev] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterRead, setFilterRead] = useState('ALL');
  const [searchQ, setSearchQ] = useState(focusAlertId ?? '');

  const [templates, setTemplates] = useState<NotificationTemplate[]>([]);
  const [audience, setAudience] = useState<AudienceOptions>({ roles: [], operators: [] });
  const [channels, setChannels] = useState<NotificationChannel[]>([]);

  const [toast, setToast] = useState<{ type: 'info' | 'err'; text: string } | null>(null);

  // Resolve modal
  const [resolvingItem, setResolvingItem] = useState<NotificationItem | null>(null);
  const [resolveNote, setResolveNote] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Template edit modal
  const [editingTpl, setEditingTpl] = useState<NotificationTemplate | null>(null);
  const [editLang, setEditLang] = useState<'zh-Hans' | 'zh-Hant' | 'en'>('zh-Hans');
  const [tplDraft, setTplDraft] = useState<{
    title_i18n: Record<string, string>;
    body_i18n: Record<string, string>;
    cooldown_sec: number;
    visible_roles: string[];
    extra_operator_ids: string[];
    external_channels: string[];
    is_enabled: boolean;
  } | null>(null);
  const [tplConfirmStep, setTplConfirmStep] = useState(false);

  // Channel edit / toggle / test modals
  const [editingCh, setEditingCh] = useState<NotificationChannel | null>(null);
  const [chDraft, setChDraft] = useState<{
    adapter_mode: ChannelAdapterMode;
    min_severity: AlertSeverity;
    target_summary: string;
    is_enabled: boolean;
  } | null>(null);
  const [chConfirmStep, setChConfirmStep] = useState(false);
  const [togglingCh, setTogglingCh] = useState<NotificationChannel | null>(null);
  const [testPreview, setTestPreview] = useState<TestChannelResult | null>(null);

  function showToast(type: 'info' | 'err', text: string) {
    setToast({ type, text });
  }

  async function loadSummary() {
    try {
      const s = await fetchNotificationSummary(activeSite || undefined);
      setSummary(s);
    } catch {
      // ignore
    }
  }

  async function loadInbox(append = false) {
    setLoadingInbox(true);
    try {
      const res = await fetchNotifications({
        siteCode: activeSite || undefined,
        severity: filterSev,
        status: filterStatus,
        readState: filterRead,
        q: searchQ,
        locale,
        cursor: append ? nextCursor : undefined,
        limit: 30,
      });
      setItems((prev) => (append ? [...prev, ...(res.items ?? [])] : (res.items ?? [])));
      setHasMore(Boolean(res.has_more));
      setNextCursor(res.next_cursor);
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '加载通知失败');
    } finally {
      setLoadingInbox(false);
    }
  }

  async function loadTemplates() {
    try {
      const res = await fetchNotificationTemplates();
      setTemplates(res.items ?? []);
      if (canEditTemplates) {
        const aud = await fetchAudienceOptions().catch(() => ({ roles: [], operators: [] }));
        setAudience(aud);
      }
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '加载通知模板失败');
    }
  }

  async function loadChannels() {
    try {
      const res = await fetchNotificationChannels();
      setChannels(res.items ?? []);
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '加载外部通道失败');
    }
  }

  useEffect(() => {
    void loadSummary();
    void loadInbox(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSite, filterSev, filterStatus, filterRead, locale]);

  useEffect(() => {
    if (tab === 'templates') void loadTemplates();
    if (tab === 'channels') void loadChannels();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);

  async function handleJump(item: NotificationItem) {
    if (!item.read_by_me) {
      await markNotificationRead(item.id).catch(() => {});
      onNotificationsChanged();
    }
    onJumpToAlert({
      alertId: item.id,
      severity: item.severity,
      refId: item.ref_id || item.id,
      targetView: resolveNotificationViewId(item.target_view),
      title: item.title,
    });
  }

  async function handleToggleRead(item: NotificationItem) {
    try {
      if (item.read_by_me) {
        await markNotificationUnread(item.id);
      } else {
        await markNotificationRead(item.id);
      }
      await Promise.all([loadSummary(), loadInbox(false)]);
      onNotificationsChanged();
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '更新阅读态失败');
    }
  }

  async function handleMarkAllRead() {
    try {
      const res = await markAllNotificationsRead(activeSite || undefined);
      showToast('info', `已将 ${res.marked_count} 条未读通知标为已读。`);
      await Promise.all([loadSummary(), loadInbox(false)]);
      onNotificationsChanged();
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '批量已读失败');
    }
  }

  async function handleAck(item: NotificationItem) {
    try {
      await ackNotification(item.id);
      showToast('info', `已认领告警 ${item.ref_id || item.id}，全团队可见「跟进中」。`);
      await Promise.all([loadSummary(), loadInbox(false)]);
      onNotificationsChanged();
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '认领失败');
    }
  }

  async function handleConfirmResolve() {
    if (!resolvingItem) return;
    setSubmitting(true);
    try {
      await resolveNotification(resolvingItem.id, resolveNote);
      showToast('info', `告警 ${resolvingItem.ref_id || resolvingItem.id} 已标记为已解决。`);
      setResolvingItem(null);
      setResolveNote('');
      await Promise.all([loadSummary(), loadInbox(false)]);
      onNotificationsChanged();
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '标记已解决失败');
    } finally {
      setSubmitting(false);
    }
  }

  function openEditTemplate(tpl: NotificationTemplate) {
    setEditingTpl(tpl);
    setEditLang('zh-Hans');
    setTplConfirmStep(false);
    setTplDraft({
      title_i18n: { 'zh-Hans': '', 'zh-Hant': '', en: '', ...tpl.title_i18n },
      body_i18n: { 'zh-Hans': '', 'zh-Hant': '', en: '', ...tpl.body_i18n },
      cooldown_sec: tpl.cooldown_sec,
      visible_roles: [...tpl.visible_roles],
      extra_operator_ids: [...tpl.extra_operator_ids],
      external_channels: [...tpl.external_channels],
      is_enabled: tpl.is_enabled,
    });
  }

  async function handleSaveTemplate() {
    if (!editingTpl || !tplDraft) return;
    setSubmitting(true);
    try {
      await updateNotificationTemplate(editingTpl.template_code, tplDraft);
      showToast('info', `模板「${editingTpl.display_name}」已保存生效（含通知人群与外部通道，已落审计日志）。`);
      setEditingTpl(null);
      setTplDraft(null);
      setTplConfirmStep(false);
      await loadTemplates();
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '保存模板失败');
    } finally {
      setSubmitting(false);
    }
  }

  function openEditChannel(ch: NotificationChannel) {
    setEditingCh(ch);
    setChConfirmStep(false);
    setChDraft({
      adapter_mode: ch.adapter_mode,
      min_severity: ch.min_severity,
      target_summary: ch.target_summary,
      is_enabled: ch.is_enabled,
    });
  }

  async function handleSaveChannel() {
    if (!editingCh || !chDraft) return;
    setSubmitting(true);
    try {
      const res = await updateNotificationChannel(editingCh.channel_code, {
        ...chDraft,
        config_json: editingCh.config_json,
      });
      if (!res.ok) {
        showToast(
          'err',
          `通道「${editingCh.display_name}」探活未通过，已自动置为「不可用」：${res.reason || res.channel.health_error || '环境配置缺失'}（绝不影响主业务）`,
        );
      } else {
        showToast('info', `外部通道「${editingCh.display_name}」配置已保存并生效。`);
      }
      setEditingCh(null);
      setChDraft(null);
      setChConfirmStep(false);
      await loadChannels();
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '保存通道配置失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleConfirmToggleChannel() {
    if (!togglingCh) return;
    setSubmitting(true);
    try {
      const wantEnable = !togglingCh.is_enabled;
      const res = await toggleNotificationChannel(togglingCh.channel_code, wantEnable);
      if (wantEnable && !res.ok) {
        showToast(
          'err',
          `启用探活未通过，通道「${togglingCh.display_name}」已置为「不可用」：${res.reason || res.channel.health_error || '缺少环境变量'}`,
        );
      } else {
        showToast('info', `外部通道「${togglingCh.display_name}」已${res.channel.is_enabled ? '探活通过并启用' : '停用'}。`);
      }
      setTogglingCh(null);
      await loadChannels();
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '切换通道状态失败');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleProbeChannel(ch: NotificationChannel) {
    try {
      const res = await probeNotificationChannel(ch.channel_code);
      if (res.ok) {
        showToast('info', `通道「${ch.display_name}」探活通过（状态：可用）。`);
      } else {
        showToast('err', `通道「${ch.display_name}」检测不可用：${res.reason || res.channel.health_error || '环境配置未就绪'}`);
      }
      await loadChannels();
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '探活失败');
    }
  }

  async function handleTestChannel(ch: NotificationChannel) {
    try {
      const res = await testNotificationChannel(ch.channel_code);
      setTestPreview(res);
      if (res.status === 'FAILED') {
        showToast('err', `测试发送失败：${res.error_summary || '通道不可用'}`);
      } else {
        showToast('info', `通道「${ch.display_name}」测试回执：${res.status}`);
      }
      await loadChannels();
    } catch (err) {
      showToast('err', err instanceof ApiError ? err.message : '测试发送失败');
    }
  }

  const sampleVars: Record<string, string> = {
    sku_code: 'PKM-JP-PSA10-CHARIZARD',
    sku_name: '喷火龙 ex SAR PSA10',
    drop_pct: '-34.2%',
    surge_pct: '+38.5%',
    supply_mode: '先挂后采',
    remain_qty: '0',
    pack_id: 'PACK-TH-001',
    pack_name: '宝可梦 151 典藏红盒',
    operator_name: operator.display_name,
    reason: '示例告警原因',
    event_type: 'PACK_DRAWN',
    business_no: 'DRW-20261223-00419',
    consumer_name: '小时宽表统计消费者',
    rail: 'USDT 轨道',
    cover_pct: '108.4%',
    site_code: activeSite || 'TH',
    order_no: 'SB-TH-20261223-018',
    amount_display: '฿ 48,500',
    first_signer: '风控复核员',
    parcel_no: 'SHP-TH-88412',
    comp_amount: '฿ 3,200',
    ref_id: 'REF-DEMO-001',
  };

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>通知与告警中心</h1>
          <p>
            集中承接价格熔断、现货扣空下架、事件死信与大额双签告警；通知与主业务事务物理隔离，支持个人已读/团队协同处置及 WhatsApp 等外部手机推送预留。
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            className="luka-btn"
            onClick={() => {
              void loadSummary();
              if (tab === 'inbox') void loadInbox(false);
              if (tab === 'templates') void loadTemplates();
              if (tab === 'channels') void loadChannels();
            }}
          >
            刷新
          </button>
        </div>
      </div>

      {toast && (
        <div className={`luka-toast ${toast.type === 'err' ? 'is-err' : 'is-info'}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>{toast.text}</span>
          <button type="button" className="luka-btn sm" onClick={() => setToast(null)}>
            关闭
          </button>
        </div>
      )}

      <div className="luka-tab-bar">
        <button type="button" className={`luka-tab-btn${tab === 'inbox' ? ' active' : ''}`} onClick={() => setTab('inbox')}>
          通知与告警记录 ({summary.total_count})
        </button>
        <button type="button" className={`luka-tab-btn${tab === 'templates' ? ' active' : ''}`} onClick={() => setTab('templates')}>
          通知模板与人群配置 ({templates.length || 9})
        </button>
        <button type="button" className={`luka-tab-btn${tab === 'channels' ? ' active' : ''}`} onClick={() => setTab('channels')}>
          外部推送通道 · WhatsApp 等 ({channels.length || 5})
        </button>
      </div>

      {tab === 'inbox' && (
        <>
          <div className="luka-kpi-grid">
            <div className="luka-kpi-card">
              <div className="luka-kpi-label">我的未读通知</div>
              <div className="luka-kpi-val luka-num-nowrap" style={{ color: summary.unread_count > 0 ? '#D97706' : '#171717' }}>
                {summary.unread_count}
              </div>
              <div className="luka-kpi-sub">管理员个人维度独立计数</div>
            </div>
            <div className="luka-kpi-card">
              <div className="luka-kpi-label">待处理严重熔断</div>
              <div className="luka-kpi-val luka-num-nowrap" style={{ color: summary.critical_open_count > 0 ? '#DC2626' : '#16A34A' }}>
                {summary.critical_open_count}
              </div>
              <div className="luka-kpi-sub">暴跌停池 / 现货扣空 / 偿付红线</div>
            </div>
            <div className="luka-kpi-card">
              <div className="luka-kpi-label">团队跟进中</div>
              <div className="luka-kpi-val luka-num-nowrap">{summary.acked_count}</div>
              <div className="luka-kpi-sub">手机或 PC 一键认领防撞车</div>
            </div>
            <div className="luka-kpi-card">
              <div className="luka-kpi-label">已解决归档</div>
              <div className="luka-kpi-val luka-num-nowrap" style={{ color: '#16A34A' }}>
                {summary.resolved_count}
              </div>
              <div className="luka-kpi-sub">保留处理人与闭环备注</div>
            </div>
          </div>

          <div className="luka-card">
            <div className="luka-notif-filter-bar">
              <select className="luka-select" value={filterSev} onChange={(e) => setFilterSev(e.target.value)} aria-label="按级别筛选">
                <option value="ALL">全部级别</option>
                <option value="CRITICAL">严重熔断</option>
                <option value="WARN">业务警告</option>
                <option value="INFO">运行提示</option>
              </select>
              <select className="luka-select" value={filterStatus} onChange={(e) => setFilterStatus(e.target.value)} aria-label="按处理状态筛选">
                <option value="ALL">全部处理状态</option>
                <option value="OPEN">待处理</option>
                <option value="ACKED">跟进中</option>
                <option value="RESOLVED">已解决</option>
              </select>
              <select className="luka-select" value={filterRead} onChange={(e) => setFilterRead(e.target.value)} aria-label="按已读筛选">
                <option value="ALL">全部阅读态</option>
                <option value="UNREAD">仅看未读</option>
                <option value="READ">已读</option>
              </select>
              <input
                type="search"
                className="luka-input"
                style={{ flex: 1, minWidth: 200 }}
                placeholder="搜卡包号 / SKU / 单号 / 关键词…"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void loadInbox(false);
                }}
              />
              <button type="button" className="luka-btn" onClick={() => void loadInbox(false)}>
                搜索
              </button>
              <button type="button" className="luka-btn" disabled={summary.unread_count === 0} onClick={() => void handleMarkAllRead()}>
                全部标为已读
              </button>
            </div>

            {loadingInbox && items.length === 0 ? (
              <div className="luka-notif-empty">加载通知记录中…</div>
            ) : items.length === 0 ? (
              <div className="luka-notif-empty">当前筛选条件下暂无通知告警记录。</div>
            ) : (
              <div className="luka-notif-cards">
                {items.map((item) => {
                  const sevCls = item.severity === 'CRITICAL' ? 'red' : item.severity === 'WARN' ? 'amber' : 'blue';
                  const sevText = item.severity === 'CRITICAL' ? '严重熔断' : item.severity === 'WARN' ? '业务警告' : '运行提示';
                  const stCls = item.status === 'RESOLVED' ? 'green' : item.status === 'ACKED' ? 'amber' : 'red';
                  const stText = item.status === 'RESOLVED' ? '已解决' : item.status === 'ACKED' ? '跟进中' : '待处理';
                  const handler = item.status === 'RESOLVED' ? item.resolved_by_name : item.acked_by_name;
                  const targetLabel = TARGET_VIEW_LABELS[item.target_view] ?? '业务页';
                  const dotColor = item.read_by_me
                    ? '#D4D4D4'
                    : item.severity === 'CRITICAL'
                      ? '#DC2626'
                      : item.severity === 'WARN'
                        ? '#D97706'
                        : '#2563EB';
                  return (
                    <article key={item.id} className={`luka-notif-row ${item.read_by_me ? 'is-read' : 'is-unread'}`}>
                      <div className="luka-notif-row-main">
                        <div className="luka-notif-row-meta">
                          <span className="luka-notif-dot" style={{ background: dotColor }} />
                          <span className={`l-badge ${sevCls}`}>{sevText}</span>
                          <span className={`l-badge ${stCls}`}>
                            {stText}
                            {handler ? ` · ${handler}` : ''}
                          </span>
                          <span className="l-badge gray">{item.site_code} 站</span>
                          <code className="luka-mono" style={{ fontSize: 12, color: '#525252' }}>
                            {item.ref_id || item.id}
                          </code>
                          <span className="luka-ch-pill is-ok">站内 ✓</span>
                          {item.dispatches.map((d) => {
                            const meta = formatDispatchStatusLabel(d);
                            return (
                              <span key={d.channel_code} className={`luka-ch-pill ${meta.cls}`} title={d.error_summary || ''}>
                                {meta.label}
                              </span>
                            );
                          })}
                          <span style={{ fontSize: 12, color: '#737373', marginLeft: 'auto' }}>
                            {item.created_at.slice(0, 19).replace('T', ' ')} UTC
                          </span>
                        </div>
                        <h3 className="luka-notif-row-title">{item.title}</h3>
                        <p className="luka-notif-row-body">{item.body}</p>
                        {item.resolve_note && <div className="luka-notif-resolve-note">处理闭环备注：{item.resolve_note}</div>}
                      </div>

                      <div className="luka-notif-row-actions">
                        <button type="button" className="luka-btn primary sm" onClick={() => void handleJump(item)}>
                          去{targetLabel} →
                        </button>
                        {canHandle && item.status === 'OPEN' && (
                          <button type="button" className="luka-btn sm" onClick={() => void handleAck(item)}>
                            我来跟进
                          </button>
                        )}
                        {canHandle && item.status !== 'RESOLVED' && (
                          <button
                            type="button"
                            className="luka-btn sm"
                            onClick={() => {
                              setResolvingItem(item);
                              setResolveNote('');
                            }}
                          >
                            快捷解决
                          </button>
                        )}
                        <button type="button" className="luka-btn sm" onClick={() => void handleToggleRead(item)}>
                          {item.read_by_me ? '标为未读' : '标为已读'}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {hasMore && (
              <div style={{ marginTop: 12, textAlign: 'center' }}>
                <button type="button" className="luka-btn" disabled={loadingInbox} onClick={() => void loadInbox(true)}>
                  加载更多历史通知
                </button>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'templates' && (
        <>
          <div className="luka-card" style={{ background: '#F8FAFC', borderColor: '#DBEAFE' }}>
            <div style={{ fontSize: '0.84rem', color: '#1E3A8A', lineHeight: 1.55 }}>
              <strong>统一模板与通知人群规则：</strong>后台所有运维/风控告警均走预置模板。
              <strong>事件编码与跳转目标页锁定只读</strong>（防误配跳空页）；超管可维护三语文案、防刷冷却时长、
              <strong>通知人群（按 RBAC 角色 + 额外指定管理员多选，自动叠加站点白名单）</strong>及外推通道；严重熔断类模板强制开启不可停用。
            </div>
          </div>

          <div className="luka-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>模板名称 / 编码</th>
                    <th>级别</th>
                    <th>预设跳转页（只读）</th>
                    <th>触达通道</th>
                    <th>冷却防刷</th>
                    <th>通知人群（角色 + 指定人）</th>
                    <th>状态</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {templates.map((tpl) => {
                    const sevCls = tpl.severity === 'CRITICAL' ? 'red' : tpl.severity === 'WARN' ? 'amber' : 'blue';
                    const sevText = tpl.severity === 'CRITICAL' ? '严重熔断' : tpl.severity === 'WARN' ? '业务警告' : '运行提示';
                    return (
                      <tr key={tpl.template_code}>
                        <td>
                          <div style={{ fontWeight: 700 }}>{tpl.display_name}</div>
                          <code className="luka-mono" style={{ fontSize: 11.5, color: '#737373' }}>
                            {tpl.template_code}
                          </code>
                        </td>
                        <td>
                          <span className={`l-badge ${sevCls}`}>{sevText}</span>
                        </td>
                        <td>
                          <span className="l-badge gray">🔒 {TARGET_VIEW_LABELS[tpl.target_view] ?? tpl.target_view}</span>
                        </td>
                        <td>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            <span className="luka-ch-pill is-ok">站内必达</span>
                            {tpl.external_channels.length > 0 ? (
                              tpl.external_channels.map((c) => (
                                <span key={c} className="luka-ch-pill is-wa">
                                  {EXTERNAL_CHANNEL_LABELS[c] ?? c}
                                </span>
                              ))
                            ) : (
                              <span className="luka-ch-pill is-muted">仅站内</span>
                            )}
                          </div>
                        </td>
                        <td className="luka-num-nowrap">{tpl.cooldown_sec} 秒</td>
                        <td style={{ fontSize: 12, color: '#404040' }}>
                          <div>{tpl.visible_roles.join('、')}</div>
                          {tpl.extra_operator_ids.length > 0 && (
                            <div style={{ color: '#1D4ED8', marginTop: 2 }}>+ 指定抄送 {tpl.extra_operator_ids.length} 人</div>
                          )}
                        </td>
                        <td>
                          {tpl.is_locked_enabled ? (
                            <span className="l-badge green">强制开启 🔒</span>
                          ) : tpl.is_enabled ? (
                            <span className="l-badge green">已启用</span>
                          ) : (
                            <span className="l-badge gray">已停用</span>
                          )}
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {canEditTemplates ? (
                            <button type="button" className="luka-btn sm" onClick={() => openEditTemplate(tpl)}>
                              编辑模板
                            </button>
                          ) : (
                            <span style={{ fontSize: 12, color: '#737373' }}>仅超管可改</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'channels' && (
        <>
          <div className="luka-card" style={{ background: '#F0FDF4', borderColor: '#BBF7D0' }}>
            <div style={{ fontSize: '0.84rem', color: '#14532D', lineHeight: 1.58 }}>
              <strong>外部通道安全边界与健康探活：</strong>所有 API Key / Bot Token / Webhook URL 固定托管于{' '}
              <strong>Zone 3 环境变量/密钥库</strong>，严禁落库，后台不可见不可改。启用或保存前会自动探测环境变量齐全性与连通性：
              <strong>通过则启用，不通则自动置为「不可用」并标明缺失变量/失败原因</strong>，且全部走异步队列，绝不影响主业务事务。
            </div>
          </div>

          <div className="luka-card" style={{ padding: 0, overflow: 'hidden' }}>
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>外部推送通道</th>
                    <th>Zone 3 凭据隔离说明</th>
                    <th>运行模式</th>
                    <th>启用与健康态（含失败原因）</th>
                    <th>接收组脱敏备注</th>
                    <th>最低外推级别</th>
                    <th style={{ textAlign: 'right' }}>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {channels.map((ch) => {
                    const modeBadge =
                      ch.adapter_mode === 'LIVE' ? (
                        <span className="l-badge green">实网推送</span>
                      ) : ch.adapter_mode === 'MOCK_SANDBOX' ? (
                        <span className="l-badge blue">模拟演练</span>
                      ) : (
                        <span className="l-badge gray">预留待接入</span>
                      );
                    const healthBadge =
                      ch.health_status === 'UNAVAILABLE' ? (
                        <span className="l-badge red">不可用</span>
                      ) : ch.is_enabled ? (
                        <span className="l-badge green">已启用 · 可用</span>
                      ) : (
                        <span className="l-badge gray">已停用</span>
                      );
                    const sevCls = ch.min_severity === 'CRITICAL' ? 'red' : ch.min_severity === 'WARN' ? 'amber' : 'blue';
                    return (
                      <tr key={ch.channel_code}>
                        <td>
                          <div style={{ fontWeight: 700 }}>{ch.display_name}</div>
                          <code className="luka-mono" style={{ fontSize: 11.5, color: '#737373' }}>
                            {ch.channel_code}
                          </code>
                        </td>
                        <td style={{ fontSize: 12, color: '#404040', maxWidth: 240 }}>🔒 {ch.provider_note}</td>
                        <td>{modeBadge}</td>
                        <td style={{ maxWidth: 260 }}>
                          <div>{healthBadge}</div>
                          {ch.health_error && (
                            <div style={{ fontSize: 11.5, color: '#B91C1C', marginTop: 3, lineHeight: 1.35 }}>
                              {ch.health_error}
                            </div>
                          )}
                        </td>
                        <td style={{ fontSize: 12.5 }}>{ch.target_summary || '—'}</td>
                        <td>
                          <span className={`l-badge ${sevCls}`}>≥ {ch.min_severity}</span>
                        </td>
                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {canEditChannels ? (
                            <div style={{ display: 'inline-flex', gap: 6 }}>
                              <button type="button" className="luka-btn sm" onClick={() => void handleProbeChannel(ch)}>
                                检测连通
                              </button>
                              <button type="button" className="luka-btn sm" onClick={() => openEditChannel(ch)}>
                                编辑配置
                              </button>
                              <button
                                type="button"
                                className={`luka-btn sm${ch.is_enabled ? ' danger-ghost' : ''}`}
                                onClick={() => setTogglingCh(ch)}
                              >
                                {ch.is_enabled ? '停用' : '启用'}
                              </button>
                              <button type="button" className="luka-btn primary sm" onClick={() => void handleTestChannel(ch)}>
                                测试预览
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: 12, color: '#737373' }}>仅超管可改</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {/* Quick Resolve Modal */}
      {resolvingItem && (
        <div className="luka-modal-backdrop">
          <div className="luka-modal" role="dialog" aria-modal="true" style={{ maxWidth: 480 }}>
            <div className="luka-modal-head">
              <h3>快捷标记已解决 · {resolvingItem.ref_id || resolvingItem.id}</h3>
              <button type="button" className="luka-icon-btn" onClick={() => setResolvingItem(null)}>
                ✕
              </button>
            </div>
            <div className="luka-modal-body" style={{ display: 'grid', gap: 12 }}>
              <div style={{ fontSize: '0.82rem', color: '#525252' }}>
                可点选常用处置短语或手写闭环备注（同步给全团队并落审计日志）：
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {QUICK_RESOLVE_PRESETS.map((txt) => (
                  <button key={txt} type="button" className="luka-var-chip" onClick={() => setResolveNote(txt)}>
                    {txt}
                  </button>
                ))}
              </div>
              <textarea
                className="luka-textarea"
                rows={3}
                value={resolveNote}
                onChange={(e) => setResolveNote(e.target.value)}
                placeholder="输入处理结果备注…"
              />
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setResolvingItem(null)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" disabled={submitting} onClick={() => void handleConfirmResolve()}>
                确认标记已解决
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Template Edit Modal */}
      {editingTpl && tplDraft && (
        <div className="luka-modal-backdrop">
          <div className="luka-modal" role="dialog" aria-modal="true" style={{ maxWidth: 700 }}>
            <div className="luka-modal-head">
              <div>
                <h3>编辑通知模板 · {editingTpl.display_name}</h3>
                <div style={{ fontSize: 12, color: '#737373', marginTop: 2 }}>
                  编码：<code className="luka-mono">{editingTpl.template_code}</code> · 跳转目标：🔒{' '}
                  {TARGET_VIEW_LABELS[editingTpl.target_view] ?? editingTpl.target_view}（锁定只读）
                </div>
              </div>
              <button type="button" className="luka-icon-btn" onClick={() => setEditingTpl(null)}>
                ✕
              </button>
            </div>
            <div className="luka-modal-body" style={{ display: 'grid', gap: 13 }}>
              <div className="luka-tab-bar" style={{ margin: 0 }}>
                {(['zh-Hans', 'zh-Hant', 'en'] as const).map((loc) => (
                  <button
                    key={loc}
                    type="button"
                    className={`luka-tab-btn${editLang === loc ? ' active' : ''}`}
                    onClick={() => setEditLang(loc)}
                  >
                    {loc === 'zh-Hans' ? '简体中文' : loc === 'zh-Hant' ? '繁體中文' : 'English'}
                  </button>
                ))}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: '#525252' }}>点击插入变量：</span>
                {editingTpl.allowed_vars.map((v) => (
                  <button
                    key={v}
                    type="button"
                    className="luka-var-chip"
                    onClick={() => {
                      setTplConfirmStep(false);
                      setTplDraft((d) =>
                        d
                          ? {
                              ...d,
                              body_i18n: {
                                ...d.body_i18n,
                                [editLang]: `${d.body_i18n[editLang] ?? ''}{{${v}}}`,
                              },
                            }
                          : d,
                      );
                    }}
                  >
                    {`{{${v}}}`}
                  </button>
                ))}
              </div>

              <label style={{ display: 'grid', gap: 5, fontSize: '0.82rem', fontWeight: 600 }}>
                <span>通知标题模板（{editLang}）</span>
                <input
                  type="text"
                  className="luka-input"
                  value={tplDraft.title_i18n[editLang] ?? ''}
                  onChange={(e) => {
                    setTplConfirmStep(false);
                    setTplDraft({ ...tplDraft, title_i18n: { ...tplDraft.title_i18n, [editLang]: e.target.value } });
                  }}
                />
              </label>

              <label style={{ display: 'grid', gap: 5, fontSize: '0.82rem', fontWeight: 600 }}>
                <span>通知正文模板（{editLang}）</span>
                <textarea
                  className="luka-textarea"
                  rows={3}
                  value={tplDraft.body_i18n[editLang] ?? ''}
                  onChange={(e) => {
                    setTplConfirmStep(false);
                    setTplDraft({ ...tplDraft, body_i18n: { ...tplDraft.body_i18n, [editLang]: e.target.value } });
                  }}
                />
              </label>

              <div className="luka-tpl-preview">
                <div style={{ fontSize: 11.5, fontWeight: 700, color: '#1D4ED8', marginBottom: 4 }}>实时渲染预览</div>
                <div style={{ fontSize: '0.86rem', fontWeight: 700, marginBottom: 3 }}>
                  {interpolateTemplatePreview(tplDraft.title_i18n[editLang] ?? '', sampleVars)}
                </div>
                <div style={{ fontSize: '0.8rem', color: '#404040', lineHeight: 1.45 }}>
                  {interpolateTemplatePreview(tplDraft.body_i18n[editLang] ?? '', sampleVars)}
                </div>
              </div>

              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>触达通道（站内必选 + 外部手机通道）</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem', color: '#166534', fontWeight: 600 }}>
                    <input type="checkbox" checked disabled />
                    <span>站内通知（必选）</span>
                  </label>
                  {ALL_EXTERNAL_CHANNELS.map((code) => {
                    const checked = tplDraft.external_channels.includes(code);
                    return (
                      <label key={code} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setTplConfirmStep(false);
                            const next = e.target.checked
                              ? [...tplDraft.external_channels, code]
                              : tplDraft.external_channels.filter((c) => c !== code);
                            setTplDraft({ ...tplDraft, external_channels: next });
                          }}
                        />
                        <span>{EXTERNAL_CHANNEL_LABELS[code] ?? code}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="luka-form-grid luka-form-grid-2">
                <label>
                  <span>防刷屏冷却时长（秒）</span>
                  <input
                    type="number"
                    className="luka-input"
                    min={0}
                    max={86400}
                    value={tplDraft.cooldown_sec}
                    onChange={(e) => {
                      setTplConfirmStep(false);
                      setTplDraft({ ...tplDraft, cooldown_sec: Math.max(0, Number(e.target.value) || 0) });
                    }}
                  />
                </label>
                <label>
                  <span>启用状态</span>
                  <div style={{ height: 34, display: 'flex', alignItems: 'center' }}>
                    {editingTpl.is_locked_enabled ? (
                      <span className="l-badge green">严重熔断类强制开启 🔒</span>
                    ) : (
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={tplDraft.is_enabled}
                          onChange={(e) => {
                            setTplConfirmStep(false);
                            setTplDraft({ ...tplDraft, is_enabled: e.target.checked });
                          }}
                        />
                        <span>启用本模板</span>
                      </label>
                    )}
                  </div>
                </label>
              </div>

              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>通知人群 ① · 按 RBAC 角色（主力，自动叠加站点白名单）</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  {audience.roles.map((r) => {
                    const checked = tplDraft.visible_roles.includes(r.role_code);
                    const locked = r.role_code === 'SUPER_ADMIN';
                    return (
                      <label key={r.role_code} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.82rem' }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={locked}
                          onChange={(e) => {
                            setTplConfirmStep(false);
                            const next = e.target.checked
                              ? [...tplDraft.visible_roles, r.role_code]
                              : tplDraft.visible_roles.filter((c) => c !== r.role_code);
                            setTplDraft({ ...tplDraft, visible_roles: next });
                          }}
                        />
                        <span>
                          {r.role_name}
                          {locked ? '（必选）' : ''}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 600 }}>通知人群 ② · 额外指定管理员（多选补充，用于跨岗抄送）</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {audience.operators.map((op) => {
                    const checked = tplDraft.extra_operator_ids.includes(op.id);
                    return (
                      <label
                        key={op.id}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 5,
                          fontSize: '0.8rem',
                          padding: '4px 8px',
                          borderRadius: 7,
                          border: `1px solid ${checked ? '#93C5FD' : '#E5E5E5'}`,
                          background: checked ? '#EFF6FF' : '#FAFAFA',
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setTplConfirmStep(false);
                            const next = e.target.checked
                              ? [...tplDraft.extra_operator_ids, op.id]
                              : tplDraft.extra_operator_ids.filter((id) => id !== op.id);
                            setTplDraft({ ...tplDraft, extra_operator_ids: next });
                          }}
                        />
                        <span>
                          {op.display_name} ({op.username})
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              {tplConfirmStep && (
                <div className="luka-toast" style={{ margin: 0, background: '#FFFBEB', borderColor: '#FCD34D', color: '#92400E' }}>
                  二次确认：保存后立即作用于后续新触发的通知与外推，并记入操作审计日志。确认保存吗？
                </div>
              )}
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setEditingTpl(null)}>
                取消
              </button>
              {tplConfirmStep ? (
                <button type="button" className="luka-btn primary" disabled={submitting} onClick={() => void handleSaveTemplate()}>
                  确认保存模板
                </button>
              ) : (
                <button type="button" className="luka-btn primary" onClick={() => setTplConfirmStep(true)}>
                  保存配置
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Channel Edit Modal */}
      {editingCh && chDraft && (
        <div className="luka-modal-backdrop">
          <div className="luka-modal" role="dialog" aria-modal="true" style={{ maxWidth: 540 }}>
            <div className="luka-modal-head">
              <div>
                <h3>编辑外部通道 · {editingCh.display_name}</h3>
                <div style={{ fontSize: 12, color: '#737373', marginTop: 2 }}>
                  编码：<code className="luka-mono">{editingCh.channel_code}</code> · API Key / Token 仅托管于 Zone 3 环境变量
                </div>
              </div>
              <button type="button" className="luka-icon-btn" onClick={() => setEditingCh(null)}>
                ✕
              </button>
            </div>
            <div className="luka-modal-body" style={{ display: 'grid', gap: 12 }}>
              <div style={{ padding: '9px 11px', borderRadius: 8, background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: 12, color: '#334155' }}>
                🔒 密钥凭据由运维在 Zone 3 环境变量注入，后台仅读探活状态；若启用探活失败将自动标记为「不可用」并给出缺失变量名。
              </div>
              <div className="luka-form-grid luka-form-grid-2">
                <label>
                  <span>运行模式</span>
                  <select
                    className="luka-select"
                    value={chDraft.adapter_mode}
                    onChange={(e) => {
                      setChConfirmStep(false);
                      setChDraft({ ...chDraft, adapter_mode: e.target.value as ChannelAdapterMode });
                    }}
                  >
                    <option value="RESERVED">预留待接入 (RESERVED)</option>
                    <option value="MOCK_SANDBOX">模拟演练 (MOCK_SANDBOX)</option>
                    <option value="LIVE">实网推送 (LIVE)</option>
                  </select>
                </label>
                <label>
                  <span>最低外推级别</span>
                  <select
                    className="luka-select"
                    value={chDraft.min_severity}
                    onChange={(e) => {
                      setChConfirmStep(false);
                      setChDraft({ ...chDraft, min_severity: e.target.value as AlertSeverity });
                    }}
                  >
                    <option value="CRITICAL">仅严重熔断 (CRITICAL)</option>
                    <option value="WARN">警告及以上 (WARN+)</option>
                    <option value="INFO">全部级别 (INFO+)</option>
                  </select>
                </label>
              </div>
              <label style={{ display: 'grid', gap: 5, fontSize: '0.82rem', fontWeight: 600 }}>
                <span>接收群组 / 值班组脱敏备注（严禁填明文密钥或完整手机号）</span>
                <input
                  type="text"
                  className="luka-input"
                  value={chDraft.target_summary}
                  onChange={(e) => {
                    setChConfirmStep(false);
                    setChDraft({ ...chDraft, target_summary: e.target.value });
                  }}
                />
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: '0.83rem', fontWeight: 600, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={chDraft.is_enabled}
                  onChange={(e) => {
                    setChConfirmStep(false);
                    setChDraft({ ...chDraft, is_enabled: e.target.checked });
                  }}
                />
                <span>启用本通道外推（保存时将自动探活，不通则自动置为不可用）</span>
              </label>
              {chConfirmStep && (
                <div className="luka-toast" style={{ margin: 0, background: '#FFFBEB', borderColor: '#FCD34D', color: '#92400E' }}>
                  二次确认：保存将触发 Zone 3 连通性校验并落审计日志，确认提交吗？
                </div>
              )}
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setEditingCh(null)}>
                取消
              </button>
              {chConfirmStep ? (
                <button type="button" className="luka-btn primary" disabled={submitting} onClick={() => void handleSaveChannel()}>
                  确认保存通道配置
                </button>
              ) : (
                <button type="button" className="luka-btn primary" onClick={() => setChConfirmStep(true)}>
                  保存配置
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Channel Toggle Confirm Modal */}
      {togglingCh && (
        <div className="luka-modal-backdrop">
          <div className="luka-modal" role="dialog" aria-modal="true" style={{ maxWidth: 440 }}>
            <div className="luka-modal-head">
              <h3>
                {togglingCh.is_enabled ? '确认停用' : '确认启用'}外部通道 · {togglingCh.display_name}
              </h3>
              <button type="button" className="luka-icon-btn" onClick={() => setTogglingCh(null)}>
                ✕
              </button>
            </div>
            <div className="luka-modal-body" style={{ fontSize: '0.84rem', color: '#404040', lineHeight: 1.55 }}>
              {togglingCh.is_enabled
                ? `停用后将暂停向「${togglingCh.display_name}」发送外部推送（站内通知中心与业务主链路不受影响）。`
                : `启用前将自动调用 Zone 3 探活校验环境变量与连通性；若配置缺失将自动置为「不可用」并给出原因。`}
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn" onClick={() => setTogglingCh(null)}>
                取消
              </button>
              <button
                type="button"
                className={`luka-btn ${togglingCh.is_enabled ? 'danger' : 'primary'}`}
                disabled={submitting}
                onClick={() => void handleConfirmToggleChannel()}
              >
                {togglingCh.is_enabled ? '确认停用' : '确认检测并启用'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Push Test Preview Modal */}
      {testPreview && (
        <div className="luka-modal-backdrop">
          <div className="luka-modal" role="dialog" aria-modal="true" style={{ maxWidth: 480 }}>
            <div className="luka-modal-head">
              <h3>📱 外部推送测试回执 · {testPreview.channel.display_name}</h3>
              <button type="button" className="luka-icon-btn" onClick={() => setTestPreview(null)}>
                ✕
              </button>
            </div>
            <div className="luka-modal-body" style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span className={`l-badge ${testPreview.status === 'FAILED' ? 'red' : 'green'}`}>状态：{testPreview.status}</span>
                {testPreview.provider_msg_id && <code className="luka-mono" style={{ fontSize: 12 }}>{testPreview.provider_msg_id}</code>}
              </div>
              {testPreview.error_summary && (
                <div className="luka-toast is-err" style={{ margin: 0 }}>
                  {testPreview.error_summary}
                </div>
              )}
              {testPreview.preview_text && (
                <div className="luka-wa-phone">
                  <div className="luka-wa-head">
                    <strong>Luckplay 告警推送 · {testPreview.channel.channel_code}</strong>
                    <span style={{ fontSize: 11 }}>Zone 3 出口</span>
                  </div>
                  <div className="luka-wa-bubble" style={{ whiteSpace: 'pre-wrap' }}>
                    {testPreview.preview_text}
                  </div>
                </div>
              )}
            </div>
            <div className="luka-modal-foot">
              <button type="button" className="luka-btn primary" onClick={() => setTestPreview(null)}>
                完成
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
