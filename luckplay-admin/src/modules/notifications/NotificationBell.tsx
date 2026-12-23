import { useEffect, useRef, useState } from 'react';
import type { AdminLocale } from '../../i18n';
import { hasPerm, type Operator } from '../../app/api';
import {
  fetchNotifications,
  fetchNotificationSummary,
  formatDispatchStatusLabel,
  markAllNotificationsRead,
  markNotificationRead,
  resolveNotificationViewId,
  TARGET_VIEW_LABELS,
  type DeepLinkJumpBanner,
  type NotificationItem,
  type NotificationSummary,
} from './notificationsApi';

interface NotificationBellProps {
  operator: Operator;
  perms: string[];
  activeSite: string;
  locale: AdminLocale;
  refreshSignal: number;
  onSummaryChange?: (summary: NotificationSummary) => void;
  onOpenCenter: () => void;
  onJumpToAlert: (banner: DeepLinkJumpBanner) => void;
}

export function NotificationBell({
  operator,
  perms,
  activeSite,
  locale,
  refreshSignal,
  onSummaryChange,
  onOpenCenter,
  onJumpToAlert,
}: NotificationBellProps) {
  const canRead = hasPerm(operator, perms, 'ops:notif:read');
  const [summary, setSummary] = useState<NotificationSummary>({
    unread_count: 0,
    critical_open_count: 0,
    acked_count: 0,
    resolved_count: 0,
    total_count: 0,
  });
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'unread' | 'critical' | 'all'>('unread');
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [loading, setLoading] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  async function refreshSummary() {
    if (!canRead) return;
    try {
      const data = await fetchNotificationSummary(activeSite || undefined);
      setSummary(data);
      onSummaryChange?.(data);
    } catch {
      // Fail silently on poll so topbar never interrupts operations
    }
  }

  async function loadPopoverItems(nextTab: 'unread' | 'critical' | 'all') {
    if (!canRead) return;
    setLoading(true);
    try {
      const res = await fetchNotifications({
        siteCode: activeSite || undefined,
        readState: nextTab === 'unread' ? 'UNREAD' : 'ALL',
        severity: nextTab === 'critical' ? 'CRITICAL' : 'ALL',
        status: nextTab === 'critical' ? 'OPEN' : 'ALL',
        locale,
        limit: 8,
      });
      setItems(res.items ?? []);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void refreshSummary();
    if (!canRead) return;
    const timer = window.setInterval(() => {
      void refreshSummary();
    }, 30000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canRead, activeSite, refreshSignal]);

  useEffect(() => {
    if (open) {
      void loadPopoverItems(tab);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab, activeSite, locale]);

  useEffect(() => {
    if (!open) return;
    function onDocClick(ev: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  if (!canRead) return null;

  const hasCritical = summary.critical_open_count > 0;

  async function handleItemClick(item: NotificationItem) {
    setOpen(false);
    if (!item.read_by_me) {
      await markNotificationRead(item.id).catch(() => {});
      void refreshSummary();
    }
    onJumpToAlert({
      alertId: item.id,
      severity: item.severity,
      refId: item.ref_id || item.id,
      targetView: resolveNotificationViewId(item.target_view),
      title: item.title,
    });
  }

  async function handleMarkAllRead() {
    await markAllNotificationsRead(activeSite || undefined).catch(() => {});
    await refreshSummary();
    await loadPopoverItems(tab);
  }

  return (
    <div className="luka-bell-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`luka-bell-btn${hasCritical ? ' has-critical' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-label="系统通知与风控告警"
        aria-expanded={open}
        title="系统通知与风控告警"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {summary.unread_count > 0 && (
          <span className={`luka-bell-badge luka-num-nowrap ${hasCritical ? 'is-critical' : 'is-warn'}`}>
            {summary.unread_count > 99 ? '99+' : summary.unread_count}
          </span>
        )}
      </button>

      {open && (
        <div className="luka-notif-popover" role="dialog" aria-label="系统通知中心">
          <div className="luka-notif-pop-head">
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <strong>系统通知中心</strong>
              {summary.critical_open_count > 0 && (
                <span className="l-badge red">{summary.critical_open_count} 条严重待处理</span>
              )}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="luka-btn sm"
                disabled={summary.unread_count === 0}
                onClick={() => void handleMarkAllRead()}
              >
                全部已读
              </button>
              <button
                type="button"
                className="luka-icon-btn"
                style={{ width: 26, height: 26 }}
                onClick={() => setOpen(false)}
                aria-label="关闭通知弹窗"
              >
                ✕
              </button>
            </div>
          </div>

          <div className="luka-notif-pop-tabs">
            <button
              type="button"
              className={`luka-notif-tab${tab === 'unread' ? ' active' : ''}`}
              onClick={() => setTab('unread')}
            >
              未读 ({summary.unread_count})
            </button>
            <button
              type="button"
              className={`luka-notif-tab${tab === 'critical' ? ' active' : ''}`}
              onClick={() => setTab('critical')}
            >
              严重熔断 ({summary.critical_open_count})
            </button>
            <button
              type="button"
              className={`luka-notif-tab${tab === 'all' ? ' active' : ''}`}
              onClick={() => setTab('all')}
            >
              全部 ({summary.total_count})
            </button>
          </div>

          <div className="luka-notif-pop-list">
            {loading && <div className="luka-notif-empty">加载通知中…</div>}
            {!loading && items.length === 0 && <div className="luka-notif-empty">当前分类下暂无通知</div>}
            {!loading &&
              items.map((item) => {
                const sevCls =
                  item.severity === 'CRITICAL' ? 'red' : item.severity === 'WARN' ? 'amber' : 'blue';
                const sevText =
                  item.severity === 'CRITICAL' ? '严重熔断' : item.severity === 'WARN' ? '业务警告' : '运行提示';
                const stCls =
                  item.status === 'RESOLVED' ? 'green' : item.status === 'ACKED' ? 'amber' : 'red';
                const stText =
                  item.status === 'RESOLVED' ? '已解决' : item.status === 'ACKED' ? '跟进中' : '待处理';
                const dotColor = item.read_by_me
                  ? '#D4D4D4'
                  : item.severity === 'CRITICAL'
                    ? '#DC2626'
                    : item.severity === 'WARN'
                      ? '#D97706'
                      : '#2563EB';
                const targetLabel = TARGET_VIEW_LABELS[item.target_view] ?? '业务页';
                return (
                  <div
                    key={item.id}
                    className={`luka-notif-item ${item.read_by_me ? 'is-read' : 'is-unread'}`}
                    onClick={() => void handleItemClick(item)}
                  >
                    <div className="luka-notif-item-top">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                        <span className="luka-notif-dot" style={{ background: dotColor }} />
                        <span className={`l-badge ${sevCls}`}>{sevText}</span>
                        <span className={`l-badge ${stCls}`}>{stText}</span>
                      </span>
                      <span className="luka-notif-time">{item.created_at.slice(5, 16).replace('T', ' ')}</span>
                    </div>
                    <div className="luka-notif-title">{item.title}</div>
                    <div className="luka-notif-body">{item.body}</div>
                    <div className="luka-notif-foot">
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                        <span className="luka-ch-pill is-ok">站内 ✓</span>
                        {item.dispatches.map((d) => {
                          const meta = formatDispatchStatusLabel(d);
                          return (
                            <span key={d.channel_code} className={`luka-ch-pill ${meta.cls}`}>
                              {meta.label}
                            </span>
                          );
                        })}
                      </span>
                      <span className="luka-notif-jump-cta">去{targetLabel} →</span>
                    </div>
                  </div>
                );
              })}
          </div>

          <div className="luka-notif-pop-foot">
            <span style={{ fontSize: 12, color: '#737373' }}>每 30 秒自动刷新未读数</span>
            <button
              type="button"
              className="luka-btn primary sm"
              onClick={() => {
                setOpen(false);
                onOpenCenter();
              }}
            >
              进入通知中心与通道配置 →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
