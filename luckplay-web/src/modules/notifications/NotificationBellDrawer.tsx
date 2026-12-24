import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { webApi, type PlayerNotificationDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { formatNotificationCopy, sanitizeInternalRoute } from './notificationUtils';

type CategoryFilter = 'ALL' | 'ACTION_REQUIRED' | 'ORDER' | 'WALLET' | 'REWARD_SYSTEM';

export function NotificationBellDrawer() {
  const { user, bootstrap, locale } = useApp();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [urgentUnreadCount, setUrgentUnreadCount] = useState(0);

  const [category, setCategory] = useState<CategoryFilter>('ALL');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [items, setItems] = useState<PlayerNotificationDTO[]>([]);
  const [nextCursor, setNextCursor] = useState('');
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const refreshSummary = useCallback(async () => {
    if (!user) {
      setUnreadCount(0);
      setUrgentUnreadCount(0);
      return;
    }
    try {
      const sum = await webApi.getNotificationSummary();
      setUnreadCount(sum.unread_count ?? 0);
      setUrgentUnreadCount(sum.urgent_unread_count ?? 0);
    } catch {
      // ignore transient poll failures
    }
  }, [user]);

  const loadList = useCallback(
    async (append = false, cursor?: string) => {
      if (!user) return;
      setLoading(true);
      try {
        const res = await webApi.listNotifications({
          category: category === 'ALL' ? undefined : category,
          unread_only: unreadOnly,
          locale,
          cursor: append ? cursor : undefined,
          limit: 20,
        });
        setItems((prev) => (append ? [...prev, ...(res.items ?? [])] : (res.items ?? [])));
        setNextCursor(res.next_cursor ?? '');
        setHasMore(Boolean(res.has_more));
        setUnreadCount(res.unread_count ?? 0);
        setUrgentUnreadCount(res.urgent_unread_count ?? 0);
      } catch {
        // ignore
      } finally {
        setLoading(false);
      }
    },
    [user, category, unreadOnly, locale],
  );

  // Poll summary every 45s + on window focus when signed in
  useEffect(() => {
    if (!user) {
      setOpen(false);
      setItems([]);
      setUnreadCount(0);
      setUrgentUnreadCount(0);
      return;
    }
    void refreshSummary();
    const timer = window.setInterval(() => void refreshSummary(), 45_000);
    const onFocus = () => void refreshSummary();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [user, refreshSummary]);

  useEffect(() => {
    if (open && user) {
      void loadList(false);
    }
  }, [open, user, category, unreadOnly, locale, loadList]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!user) return null;

  const decimals = bootstrap?.display_decimals ?? 2;
  const symbol = bootstrap?.display_symbol ?? '';
  const currency = bootstrap?.currency ?? '';
  const selectedList = items.filter((it) => selectedIds[it.id]).map((it) => it.id);
  const allSelected = items.length > 0 && selectedList.length === items.length;
  const readCount = items.filter((it) => it.is_read).length;

  async function handleItemClick(item: PlayerNotificationDTO) {
    if (batchMode) {
      setSelectedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }));
      return;
    }
    if (!item.is_read) {
      try {
        await webApi.markNotificationRead(item.id);
      } catch {
        // ignore
      }
      setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, is_read: true } : x)));
      setUnreadCount((c) => Math.max(0, c - 1));
      if (item.priority === 'URGENT') {
        setUrgentUnreadCount((c) => Math.max(0, c - 1));
      }
    }
    const safeRoute = sanitizeInternalRoute(item.action_route);
    setOpen(false);
    if (safeRoute) {
      navigate(safeRoute);
    }
  }

  async function handleDeleteOne(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    setBusy(true);
    try {
      await webApi.deleteNotification(id);
      await loadList(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkAllRead() {
    setBusy(true);
    try {
      await webApi.markAllNotificationsRead(category === 'ALL' || category === 'REWARD_SYSTEM' ? undefined : category);
      await loadList(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleBatchRead() {
    if (selectedList.length === 0) return;
    setBusy(true);
    try {
      await webApi.batchMarkNotificationsRead(selectedList);
      setSelectedIds({});
      await loadList(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleBatchDelete() {
    if (selectedList.length === 0) return;
    setBusy(true);
    try {
      await webApi.batchDeleteNotifications(selectedList);
      setSelectedIds({});
      await loadList(false);
    } finally {
      setBusy(false);
    }
  }

  async function handleClear(scope: 'READ_ONLY' | 'ALL') {
    setBusy(true);
    try {
      await webApi.clearNotifications(scope, category === 'ALL' || category === 'REWARD_SYSTEM' ? undefined : category);
      setClearConfirmOpen(false);
      setSelectedIds({});
      await loadList(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className={`lp-notif-bell-btn ${urgentUnreadCount > 0 ? 'has-urgent' : ''}`}
        aria-label={t(locale, 'notif.title')}
        title={t(locale, 'notif.title')}
        onClick={() => setOpen((v) => !v)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && (
          <span className={`lp-notif-badge ${urgentUnreadCount > 0 ? 'is-urgent' : ''}`}>
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="lp-notif-scrim" onClick={() => setOpen(false)}>
          <aside className="lp-notif-drawer" role="dialog" aria-modal="true" aria-label={t(locale, 'notif.title')} onClick={(e) => e.stopPropagation()}>
            <div className="lp-notif-head">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <h3 style={{ margin: 0, fontSize: 16 }}>{t(locale, 'notif.title')}</h3>
                {urgentUnreadCount > 0 ? (
                  <span className="lp-notif-pill is-urgent">{t(locale, 'notif.urgentCount', { count: String(urgentUnreadCount) })}</span>
                ) : unreadCount > 0 ? (
                  <span className="lp-notif-pill">{t(locale, 'notif.unreadCount', { count: String(unreadCount) })}</span>
                ) : null}
              </div>
              <button type="button" className="lp-pill" onClick={() => setOpen(false)} aria-label={t(locale, 'notif.close')}>
                ✕
              </button>
            </div>

            <div className="lp-notif-toolbar">
              <div className="lp-notif-cats">
                {(
                  [
                    ['ALL', 'notif.catAll'],
                    ['ACTION_REQUIRED', 'notif.catAction'],
                    ['ORDER', 'notif.catOrder'],
                    ['WALLET', 'notif.catWallet'],
                    ['REWARD_SYSTEM', 'notif.catReward'],
                  ] as const
                ).map(([cid, labelKey]) => (
                  <button
                    key={cid}
                    type="button"
                    className={`lp-notif-chip ${category === cid ? 'active' : ''}`}
                    onClick={() => {
                      setCategory(cid);
                      setSelectedIds({});
                    }}
                  >
                    {cid === 'ACTION_REQUIRED' && urgentUnreadCount > 0 && <span className="lp-notif-dot" />}
                    {t(locale, labelKey)}
                  </button>
                ))}
              </div>
              <div className="lp-notif-subbar">
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={unreadOnly}
                    onChange={(e) => {
                      setUnreadOnly(e.target.checked);
                      setSelectedIds({});
                    }}
                  />
                  <span>{t(locale, 'notif.unreadOnly')}</span>
                </label>
                <div style={{ display: 'inline-flex', gap: 10, alignItems: 'center' }}>
                  <button type="button" className="lp-notif-link" disabled={busy || unreadCount === 0} onClick={() => void handleMarkAllRead()}>
                    {t(locale, 'notif.markAllRead')}
                  </button>
                  <button
                    type="button"
                    className="lp-notif-link"
                    disabled={busy || items.length === 0}
                    onClick={() => {
                      setBatchMode((v) => !v);
                      setSelectedIds({});
                      setClearConfirmOpen(false);
                    }}
                  >
                    {batchMode ? t(locale, 'notif.doneBatch') : t(locale, 'notif.batchManage')}
                  </button>
                  <button
                    type="button"
                    className="lp-notif-link danger"
                    disabled={busy || items.length === 0}
                    onClick={() => {
                      setClearConfirmOpen((v) => !v);
                      setBatchMode(false);
                      setSelectedIds({});
                    }}
                  >
                    {t(locale, 'notif.clear')}
                  </button>
                </div>
              </div>
            </div>

            {clearConfirmOpen && (
              <div className="lp-notif-clear-box">
                <div>{t(locale, 'notif.clearTip')}</div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, flexWrap: 'wrap' }}>
                  <button type="button" className="lp-pill" onClick={() => setClearConfirmOpen(false)}>
                    {t(locale, 'notif.cancel')}
                  </button>
                  <button type="button" className="lp-pill" disabled={busy || readCount === 0} onClick={() => void handleClear('READ_ONLY')}>
                    {t(locale, 'notif.clearReadOnly')}
                  </button>
                  <button type="button" className="lp-pill" style={{ borderColor: '#ef4444', color: '#ef4444' }} disabled={busy} onClick={() => void handleClear('ALL')}>
                    {t(locale, 'notif.clearAll')}
                  </button>
                </div>
              </div>
            )}

            <div className="lp-notif-list">
              {loading && items.length === 0 ? (
                <div className="lp-notif-empty">Loading...</div>
              ) : items.length === 0 ? (
                <div className="lp-notif-empty">{t(locale, 'notif.empty')}</div>
              ) : (
                items.map((item) => {
                  const copy = formatNotificationCopy(item, locale, decimals, symbol, currency);
                  const isUrgent = item.priority === 'URGENT';
                  const checked = Boolean(selectedIds[item.id]);
                  return (
                    <div key={item.id} className="lp-notif-row">
                      {batchMode && (
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => setSelectedIds((prev) => ({ ...prev, [item.id]: e.target.checked }))}
                          aria-label={copy.title}
                        />
                      )}
                      <div
                        role="button"
                        tabIndex={0}
                        className={`lp-notif-card ${item.is_read ? '' : 'is-unread'} ${isUrgent ? 'is-urgent' : ''} ${batchMode && checked ? 'is-selected' : ''}`}
                        onClick={() => void handleItemClick(item)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            void handleItemClick(item);
                          }
                        }}
                      >
                        <div className="lp-notif-card-top">
                          <span className={`lp-notif-tag ${isUrgent ? 'urgent' : item.category.toLowerCase()}`}>
                            {isUrgent ? t(locale, 'notif.tagUrgent') : t(locale, `notif.tag.${item.category}`)}
                          </span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <span style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                              {new Date(item.created_at).toLocaleString()}
                            </span>
                            {!batchMode && (
                              <button
                                type="button"
                                className="lp-notif-del-x"
                                title={t(locale, 'notif.deleteOne')}
                                aria-label={t(locale, 'notif.deleteOne')}
                                disabled={busy}
                                onClick={(e) => void handleDeleteOne(e, item.id)}
                              >
                                ✕
                              </button>
                            )}
                          </span>
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 13 }}>{copy.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.45 }}>{copy.body}</div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 }}>
                          <span className="mono" style={{ color: 'var(--ink-muted)' }}>{item.ref_id || item.notif_type}</span>
                          {sanitizeInternalRoute(item.action_route) && (
                            <span style={{ fontWeight: 700, color: isUrgent ? '#ef4444' : 'var(--accent)' }}>
                              {isUrgent ? t(locale, 'notif.goHandle') : t(locale, 'notif.goView')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              {hasMore && (
                <button type="button" className="lp-pill" style={{ alignSelf: 'center' }} disabled={loading} onClick={() => void loadList(true, nextCursor)}>
                  {t(locale, 'notif.loadMore')}
                </button>
              )}
            </div>

            {batchMode && (
              <div className="lp-notif-batch-bar">
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={(e) => {
                      if (e.target.checked) {
                        const next: Record<string, boolean> = {};
                        items.forEach((it) => {
                          next[it.id] = true;
                        });
                        setSelectedIds(next);
                      } else {
                        setSelectedIds({});
                      }
                    }}
                  />
                  <span>{t(locale, 'notif.selectAll')} ({selectedList.length}/{items.length})</span>
                </label>
                <div style={{ display: 'inline-flex', gap: 8 }}>
                  <button type="button" className="lp-btn-primary" style={{ padding: '5px 10px', fontSize: 12 }} disabled={busy || selectedList.length === 0} onClick={() => void handleBatchRead()}>
                    {t(locale, 'notif.batchRead')} ({selectedList.length})
                  </button>
                  <button type="button" className="lp-pill" style={{ borderColor: '#ef4444', color: '#ef4444', fontSize: 12 }} disabled={busy || selectedList.length === 0} onClick={() => void handleBatchDelete()}>
                    {t(locale, 'notif.batchDelete')} ({selectedList.length})
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>,
          document.body,
        )}
    </>
  );
}
