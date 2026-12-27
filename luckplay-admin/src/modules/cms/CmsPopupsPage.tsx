import { useCallback, useEffect, useState } from 'react';
import { adminFetch, hasPerm, type Operator, type Site } from '../../app/api';
import { ConfirmActionModal, type PendingConfirmAction } from '../marketing/MarketingModals';
import {
  findMissingRequiredLocales,
  parseTargetPublicUIDs,
  POPUP_LOCALES,
  validateSendScopePayload,
  WHITELIST_ROUTES,
} from './playerPopupsUtils';

interface AdminPopupDTO {
  id: string;
  site_code: string;
  popup_code: string;
  popup_kind: 'ANNOUNCEMENT' | 'CAMPAIGN_POSTER' | 'MAINTENANCE';
  target_scope: 'ALL_USERS' | 'LOGGED_IN' | 'TARGETED';
  target_uids?: string[];
  target_count: number;
  dismissal_count: number;
  title_en: string;
  title_i18n: Record<string, string>;
  body_en: string;
  body_i18n: Record<string, string>;
  cta_label_en: string;
  cta_label_i18n: Record<string, string>;
  image_url: string;
  resolved_image_url?: string;
  redirect_route: string;
  display_frequency: 'ONCE' | 'DAILY_ONCE';
  priority: number;
  starts_at: string;
  ends_at: string;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  sync_to_inbox: boolean;
  version: number;
  updated_at: string;
}

interface MessageBatchDTO {
  id: string;
  batch_no: string;
  site_code: string;
  send_scope: 'SINGLE' | 'BATCH_UIDS' | 'ALL_SITE_USERS';
  category: string;
  priority: 'URGENT' | 'NORMAL';
  title_en: string;
  title_i18n: Record<string, string>;
  body_en: string;
  body_i18n: Record<string, string>;
  action_route: string;
  source_popup_id?: string;
  target_uids?: string[];
  target_count: number;
  delivered_count: number;
  status: 'QUEUED' | 'SENDING' | 'COMPLETED' | 'FAILED';
  create_by: string;
  created_at: string;
}

interface AutoRuleDTO {
  event_type: string;
  category: string;
  priority: string;
  source_label: string;
  description: string;
  action_route: string;
}

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

function emptyLocaleMap(): Record<string, string> {
  return { en: '', th: '', 'zh-Hans': '', 'zh-Hant': '' };
}

function toInputLocalSlice(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().slice(0, 16).replace('T', ' ');
}

export function CmsPopupsPage({ operator, perms, sites, activeSite }: Props) {
  const canWritePopup = hasPerm(operator, perms, 'cms:popup:write');
  const canReadBatches = hasPerm(operator, perms, 'cms:player_notif:read');
  const canSendInbox = hasPerm(operator, perms, 'cms:player_notif:write');

  const siteInfo = sites.find((s) => s.site_code === activeSite) ?? null;
  const requiredLangs = siteInfo?.languages?.length ? siteInfo.languages : ['en'];

  const [tab, setTab] = useState<'popups' | 'manual' | 'rules'>('popups');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [kindFilter, setKindFilter] = useState('ALL');

  const [popups, setPopups] = useState<AdminPopupDTO[]>([]);
  const [batches, setBatches] = useState<MessageBatchDTO[]>([]);
  const [autoRules, setAutoRules] = useState<AutoRuleDTO[]>([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);

  // Popup editor modal state
  const [popupModalOpen, setPopupModalOpen] = useState(false);
  const [editingPopup, setEditingPopup] = useState<AdminPopupDTO | null>(null);
  const [pKind, setPKind] = useState<'ANNOUNCEMENT' | 'CAMPAIGN_POSTER' | 'MAINTENANCE'>('ANNOUNCEMENT');
  const [pScope, setPScope] = useState<'ALL_USERS' | 'LOGGED_IN' | 'TARGETED'>('ALL_USERS');
  const [pTargetUIDs, setPTargetUIDs] = useState('');
  const [pFreq, setPFreq] = useState<'ONCE' | 'DAILY_ONCE'>('ONCE');
  const [pPrio, setPPrio] = useState('10');
  const [pStartsAt, setPStartsAt] = useState('');
  const [pEndsAt, setPEndsAt] = useState('');
  const [pImg, setPImg] = useState('');
  const [pRoute, setPRoute] = useState('/packs');
  const [pSyncInbox, setPSyncInbox] = useState(false);
  const [pLang, setPLang] = useState<(typeof POPUP_LOCALES)[number]>('zh-Hans');
  const [pTitleMap, setPTitleMap] = useState<Record<string, string>>(emptyLocaleMap());
  const [pBodyMap, setPBodyMap] = useState<Record<string, string>>(emptyLocaleMap());
  const [pCtaMap, setPCtaMap] = useState<Record<string, string>>(emptyLocaleMap());
  const [pFormErr, setPFormErr] = useState('');

  // Proactive send modal state
  const [sendModalOpen, setSendModalOpen] = useState(false);
  const [sScope, setSScope] = useState<'SINGLE' | 'BATCH_UIDS' | 'ALL_SITE_USERS'>('SINGLE');
  const [sTargetUIDs, setSTargetUIDs] = useState('');
  const [sCategory, setSCategory] = useState('SYSTEM');
  const [sPriority, setSPriority] = useState<'NORMAL' | 'URGENT'>('NORMAL');
  const [sRoute, setSRoute] = useState('/rewards');
  const [sLang, setSLang] = useState<(typeof POPUP_LOCALES)[number]>('zh-Hans');
  const [sTitleMap, setSTitleMap] = useState<Record<string, string>>(emptyLocaleMap());
  const [sBodyMap, setSBodyMap] = useState<Record<string, string>>(emptyLocaleMap());
  const [sFormErr, setSFormErr] = useState('');

  const loadAll = useCallback(async () => {
    if (!activeSite) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams({ site_code: activeSite });
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (kindFilter !== 'ALL') qs.set('kind', kindFilter);
      const [popRes, batchRes] = await Promise.all([
        adminFetch<{ items: AdminPopupDTO[] }>(`/api/v1/admin/cms/popups?${qs.toString()}`),
        canReadBatches
          ? adminFetch<{ items: MessageBatchDTO[]; auto_rules: AutoRuleDTO[] }>(
              `/api/v1/admin/cms/player-notifications/batches?site_code=${encodeURIComponent(activeSite)}&limit=50`,
            )
          : Promise.resolve({ items: [], auto_rules: [] }),
      ]);
      setPopups(popRes.items ?? []);
      setBatches(batchRes.items ?? []);
      setAutoRules(batchRes.auto_rules ?? []);
    } catch (err) {
      setToast({ kind: 'err', text: `加载失败：${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setLoading(false);
    }
  }, [activeSite, statusFilter, kindFilter, canReadBatches]);

  useEffect(() => {
    setToast(null);
    void loadAll();
  }, [loadAll]);

  if (!activeSite) {
    return (
      <div className="luka-card">
        <div className="luka-empty">请先在顶部选择已授权站点。</div>
      </div>
    );
  }

  const publishedCount = popups.filter((p) => p.status === 'PUBLISHED').length;
  const draftCount = popups.filter((p) => p.status === 'DRAFT').length;
  const totalDismissals = popups.reduce((acc, p) => acc + (p.dismissal_count ?? 0), 0);

  function openNewPopup() {
    const now = new Date();
    const end = new Date(now.getTime() + 7 * 24 * 3600 * 1000);
    setEditingPopup(null);
    setPKind('ANNOUNCEMENT');
    setPScope('ALL_USERS');
    setPTargetUIDs('');
    setPFreq('ONCE');
    setPPrio('10');
    setPStartsAt(now.toISOString().slice(0, 16).replace('T', ' '));
    setPEndsAt(end.toISOString().slice(0, 16).replace('T', ' '));
    setPImg('');
    setPRoute('/packs');
    setPSyncInbox(false);
    setPLang('zh-Hans');
    setPTitleMap(emptyLocaleMap());
    setPBodyMap(emptyLocaleMap());
    setPCtaMap({ en: 'View Now', th: 'ดูเลย', 'zh-Hans': '立即查看', 'zh-Hant': '立即查看' });
    setPFormErr('');
    setPopupModalOpen(true);
  }

  function openEditPopup(p: AdminPopupDTO) {
    setEditingPopup(p);
    setPKind(p.popup_kind);
    setPScope(p.target_scope);
    setPTargetUIDs((p.target_uids ?? []).join(', '));
    setPFreq(p.display_frequency);
    setPPrio(String(p.priority));
    setPStartsAt(toInputLocalSlice(p.starts_at));
    setPEndsAt(toInputLocalSlice(p.ends_at));
    setPImg(p.image_url || '');
    setPRoute(p.redirect_route || '');
    setPSyncInbox(Boolean(p.sync_to_inbox));
    setPLang('zh-Hans');
    setPTitleMap({ ...emptyLocaleMap(), ...(p.title_i18n ?? {}) });
    setPBodyMap({ ...emptyLocaleMap(), ...(p.body_i18n ?? {}) });
    setPCtaMap({ ...emptyLocaleMap(), ...(p.cta_label_i18n ?? {}) });
    setPFormErr('');
    setPopupModalOpen(true);
  }

  function handleSavePopup() {
    setPFormErr('');
    if (!pStartsAt.trim() || !pEndsAt.trim()) {
      setPFormErr('请填写开始与结束时间。');
      return;
    }
    const targetUids = pScope === 'TARGETED' ? parseTargetPublicUIDs(pTargetUIDs) : [];
    if (pScope === 'TARGETED' && targetUids.length === 0) {
      setPFormErr('定向弹窗至少需要填写 1 个有效玩家编号。');
      return;
    }
    const payload = {
      site_code: activeSite,
      popup_kind: pKind,
      target_scope: pScope,
      target_uids: targetUids,
      title_en: (pTitleMap.en || pTitleMap['zh-Hans'] || '').trim(),
      title_i18n: pTitleMap,
      body_en: (pBodyMap.en || pBodyMap['zh-Hans'] || '').trim(),
      body_i18n: pBodyMap,
      cta_label_en: (pCtaMap.en || '').trim(),
      cta_label_i18n: pCtaMap,
      image_url: pImg.trim(),
      redirect_route: pRoute,
      display_frequency: pFreq,
      priority: parseInt(pPrio, 10) || 100,
      starts_at: pStartsAt.trim(),
      ends_at: pEndsAt.trim(),
      sync_to_inbox: pSyncInbox,
      ...(editingPopup ? { expected_version: editingPopup.version } : {}),
    };
    if (!payload.title_en || !payload.body_en) {
      setPFormErr('请至少填写标题与正文内容。');
      return;
    }

    setConfirmAction({
      title: editingPopup ? `确认保存弹窗修改（${editingPopup.popup_code}）？` : '确认新建 C 端公告弹窗草稿？',
      description: editingPopup ? '将按乐观锁版本号保存修改并刷新生效缓存。' : '将创建草稿弹窗，补齐语种后可发布上线。',
      summary: [
        { label: '所属站点', value: activeSite },
        { label: '受众范围', value: pScope },
        { label: '同步站内信', value: pSyncInbox ? '发布时同步发送' : '仅弹窗展示' },
      ],
      confirmLabel: '确认保存',
      onConfirm: async () => {
        if (editingPopup) {
          await adminFetch(`/api/v1/admin/cms/popups/${encodeURIComponent(editingPopup.id)}`, {
            method: 'PUT',
            body: JSON.stringify(payload),
          });
          setToast({ kind: 'ok', text: `弹窗 ${editingPopup.popup_code} 已保存。` });
        } else {
          await adminFetch('/api/v1/admin/cms/popups', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          setToast({ kind: 'ok', text: '新弹窗草稿已创建。' });
        }
        setPopupModalOpen(false);
        await loadAll();
      },
    });
  }

  function handlePublishPopup(p: AdminPopupDTO) {
    const missing = findMissingRequiredLocales(requiredLangs, p.title_i18n ?? {}, p.body_i18n ?? {});
    if (missing.length > 0) {
      setToast({
        kind: 'err',
        text: `无法发布 ${p.popup_code}：缺少站点已启用语种文案（${missing.join(' / ')}），请先点击编辑补齐。`,
      });
      return;
    }
    setConfirmAction({
      title: `确认发布 C 端弹窗（${p.popup_code}）？`,
      description: '发布后将立即在生效时间窗内对目标玩家展示，并写入后台操作审计。',
      summary: [
        { label: '弹窗编号', value: p.popup_code },
        { label: '目标受众', value: `${activeSite} · ${p.target_scope}` },
        { label: '同步站内信', value: p.sync_to_inbox ? '同步下发到玩家铃铛' : '否' },
      ],
      confirmLabel: '确认发布',
      onConfirm: async () => {
        await adminFetch(`/api/v1/admin/cms/popups/${encodeURIComponent(p.id)}/publish?site_code=${encodeURIComponent(activeSite)}`, {
          method: 'POST',
          body: JSON.stringify({ site_code: activeSite }),
        });
        setToast({ kind: 'ok', text: `弹窗 ${p.popup_code} 已发布上线。` });
        await loadAll();
      },
    });
  }

  function handleArchivePopup(p: AdminPopupDTO) {
    setConfirmAction({
      title: `确认下架 C 端弹窗（${p.popup_code}）？`,
      description: '下架后 C 端前台将立即停止弹出该公告，历史关闭记录与审计日志完整保留。',
      summary: [
        { label: '弹窗编号', value: p.popup_code },
        { label: '所属站点', value: activeSite },
      ],
      confirmLabel: '确认下架',
      danger: true,
      onConfirm: async () => {
        await adminFetch(`/api/v1/admin/cms/popups/${encodeURIComponent(p.id)}/archive?site_code=${encodeURIComponent(activeSite)}`, {
          method: 'POST',
          body: JSON.stringify({ site_code: activeSite }),
        });
        setToast({ kind: 'ok', text: `弹窗 ${p.popup_code} 已下架。` });
        await loadAll();
      },
    });
  }

  function openSendModal() {
    setSScope('SINGLE');
    setSTargetUIDs('');
    setSCategory('SYSTEM');
    setSPriority('NORMAL');
    setSRoute('/rewards');
    setSLang('zh-Hans');
    setSTitleMap(emptyLocaleMap());
    setSBodyMap(emptyLocaleMap());
    setSFormErr('');
    setSendModalOpen(true);
  }

  function handleSubmitSend() {
    setSFormErr('');
    const scopeCheck = validateSendScopePayload(sScope, sTargetUIDs);
    if (!scopeCheck.ok) {
      setSFormErr(scopeCheck.error);
      return;
    }
    const missing = findMissingRequiredLocales(requiredLangs, sTitleMap, sBodyMap);
    if (missing.length > 0) {
      setSFormErr(`发送前需补齐站点全部启用语种文案（缺少：${missing.join(' / ')}）。`);
      return;
    }
    const scopeText =
      sScope === 'ALL_SITE_USERS'
        ? `${activeSite} 站全站玩家群发广播（异步分片送达）`
        : sScope === 'SINGLE'
          ? `单人发送（${scopeCheck.uids[0]}）`
          : `批量指定 ${scopeCheck.uids.length} 名玩家`;

    setConfirmAction({
      title: '确认主动发送玩家站内信？',
      description: '提交后将立即进入目标玩家站内信铃铛（全站广播由异步事件总线分片扇出）并记录操作审计。',
      summary: [
        { label: '发送范围', value: scopeText },
        { label: '消息分类', value: sCategory },
        { label: '提醒级别', value: sPriority },
      ],
      confirmLabel: '确认发送',
      danger: sScope === 'ALL_SITE_USERS',
      onConfirm: async () => {
        const res = await adminFetch<MessageBatchDTO>('/api/v1/admin/cms/player-notifications/send', {
          method: 'POST',
          body: JSON.stringify({
            site_code: activeSite,
            send_scope: sScope,
            target_uids: scopeCheck.uids,
            category: sCategory,
            priority: sPriority,
            title_en: (sTitleMap.en || '').trim(),
            title_i18n: sTitleMap,
            body_en: (sBodyMap.en || '').trim(),
            body_i18n: sBodyMap,
            action_route: sRoute,
          }),
        });
        setToast({ kind: 'ok', text: `发信批次 ${res.batch_no} 已提交（状态：${res.status}）。` });
        setSendModalOpen(false);
        await loadAll();
      },
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="luka-page-head">
        <div>
          <h1>C 端公告与玩家消息</h1>
          <p style={{ margin: '4px 0 0', color: '#64748b', fontSize: 13 }}>
            与「运维与告警中心」物理隔离：用于配置 C 端四语公告弹窗，以及向单人、批量玩家或全站玩家主动下发站内信（零明文个人信息）。
          </p>
        </div>
      </div>

      {toast && (
        <div
          className="luka-card"
          style={{
            padding: '10px 14px',
            borderColor: toast.kind === 'ok' ? '#86efac' : '#fca5a5',
            background: toast.kind === 'ok' ? '#ecfdf5' : '#fef2f2',
            color: toast.kind === 'ok' ? '#166534' : '#991b1b',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>{toast.text}</span>
          <button type="button" className="luka-btn" onClick={() => setToast(null)}>
            关闭
          </button>
        </div>
      )}

      <div className="luka-kpi-grid">
        <div className="luka-kpi-card">
          <div className="luka-kpi-lbl">生效中 C 端弹窗</div>
          <div className="luka-kpi-val num">{publishedCount}</div>
          <div className="luka-kpi-sub">草稿待发布：{draftCount} 条</div>
        </div>
        <div className="luka-kpi-card">
          <div className="luka-kpi-lbl">累计确认关闭人次</div>
          <div className="luka-kpi-val num">{totalDismissals}</div>
          <div className="luka-kpi-sub">支持永久关闭与按站点自然日去重</div>
        </div>
        <div className="luka-kpi-card">
          <div className="luka-kpi-lbl">主动发信批次数</div>
          <div className="luka-kpi-val num">{batches.length}</div>
          <div className="luka-kpi-sub">单人 / 批量 / 全站异步广播</div>
        </div>
        <div className="luka-kpi-card">
          <div className="luka-kpi-lbl">自动业务通知规则</div>
          <div className="luka-kpi-val num">{autoRules.length || 7}</div>
          <div className="luka-kpi-sub">异步事件驱动 · 零主事务反噬</div>
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, borderBottom: '1px solid #e2e8f0', paddingBottom: 10 }}>
        <button type="button" className={`luka-btn ${tab === 'popups' ? 'primary' : ''}`} onClick={() => setTab('popups')}>
          C 端公告弹窗（{popups.length}）
        </button>
        <button type="button" className={`luka-btn ${tab === 'manual' ? 'primary' : ''}`} onClick={() => setTab('manual')}>
          主动发信中心（{batches.length}）
        </button>
        <button type="button" className={`luka-btn ${tab === 'rules' ? 'primary' : ''}`} onClick={() => setTab('rules')}>
          自动业务通知规则（{autoRules.length || 7}）
        </button>
      </div>

      {tab === 'popups' && (
        <section className="luka-card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <select className="luka-scope-select" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
                <option value="ALL">全部状态</option>
                <option value="PUBLISHED">已发布</option>
                <option value="DRAFT">草稿</option>
                <option value="ARCHIVED">已下架</option>
              </select>
              <select className="luka-scope-select" value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
                <option value="ALL">全部类型</option>
                <option value="CAMPAIGN_POSTER">活动海报</option>
                <option value="ANNOUNCEMENT">图文公告</option>
                <option value="MAINTENANCE">维护提醒</option>
              </select>
            </div>
            {canWritePopup && (
              <button type="button" className="luka-btn primary" onClick={openNewPopup}>
                + 新建公告弹窗
              </button>
            )}
          </div>

          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>编号与标题</th>
                  <th>类型</th>
                  <th>受众与频次</th>
                  <th>生效时间窗（UTC）</th>
                  <th>同步站内信</th>
                  <th>已关闭人数</th>
                  <th>状态</th>
                  <th style={{ textAlign: 'right' }}>操作</th>
                </tr>
              </thead>
              <tbody>
                {loading && popups.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', color: '#64748b' }}>加载中...</td>
                  </tr>
                ) : popups.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ textAlign: 'center', color: '#64748b' }}>暂无 C 端公告弹窗配置</td>
                  </tr>
                ) : (
                  popups.map((p) => (
                    <tr key={p.id}>
                      <td>
                        <div style={{ fontWeight: 700 }}>{p.title_i18n?.['zh-Hans'] || p.title_en}</div>
                        <div className="mono" style={{ fontSize: 11, color: '#64748b' }}>
                          {p.popup_code} {p.redirect_route ? `· 跳转 ${p.redirect_route}` : ''}
                        </div>
                      </td>
                      <td>
                        {p.popup_kind === 'CAMPAIGN_POSTER'
                          ? '活动海报'
                          : p.popup_kind === 'MAINTENANCE'
                            ? '维护提醒'
                            : '图文公告'}
                      </td>
                      <td>
                        <span className={`l-badge ${p.target_scope === 'TARGETED' ? 'amber' : p.target_scope === 'ALL_USERS' ? 'blue' : 'gray'}`}>
                          {p.target_scope === 'ALL_USERS'
                            ? '全站含游客'
                            : p.target_scope === 'LOGGED_IN'
                              ? '仅登录玩家'
                              : `定向 ${p.target_count} 人`}
                        </span>
                        <div style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>
                          {p.display_frequency === 'DAILY_ONCE' ? '按站点日每天 1 次' : '关闭一次不再弹'}
                        </div>
                      </td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {toInputLocalSlice(p.starts_at)}
                        <br />→ {toInputLocalSlice(p.ends_at)}
                      </td>
                      <td>{p.sync_to_inbox ? <span className="l-badge green">已勾选同步</span> : <span className="l-badge gray">仅弹窗</span>}</td>
                      <td className="num">{p.dismissal_count}</td>
                      <td>
                        <span className={`l-badge ${p.status === 'PUBLISHED' ? 'green' : p.status === 'DRAFT' ? 'amber' : 'gray'}`}>
                          {p.status === 'PUBLISHED' ? '已发布' : p.status === 'DRAFT' ? '草稿' : '已下架'}
                        </span>
                      </td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {canWritePopup && (
                          <>
                            <button type="button" className="luka-btn" style={{ marginRight: 6 }} onClick={() => openEditPopup(p)}>
                              编辑
                            </button>
                            {p.status === 'PUBLISHED' ? (
                              <button type="button" className="luka-btn danger" onClick={() => handleArchivePopup(p)}>
                                下架
                              </button>
                            ) : (
                              <button type="button" className="luka-btn primary" onClick={() => handlePublishPopup(p)}>
                                发布
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'manual' && (
        <section className="luka-card" style={{ padding: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
            <div style={{ fontSize: 13, color: '#475569' }}>
              支持向 <strong>单人 / 批量指定玩家编号（≤200 人） / 全站玩家群发广播</strong> 发送四语站内信（如活动上线通知、维护补偿与弹窗留存）。
            </div>
            {canSendInbox && (
              <button type="button" className="luka-btn primary" onClick={openSendModal}>
                + 主动发送站内信
              </button>
            )}
          </div>

          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>批次编号</th>
                  <th>发送方式 / 级别</th>
                  <th>送达进度与状态</th>
                  <th>消息标题与跳转</th>
                  <th>操作人</th>
                  <th>发送时间（UTC）</th>
                </tr>
              </thead>
              <tbody>
                {batches.length === 0 ? (
                  <tr>
                    <td colSpan={6} style={{ textAlign: 'center', color: '#64748b' }}>暂无主动发信批次记录</td>
                  </tr>
                ) : (
                  batches.map((b) => (
                    <tr key={b.id}>
                      <td className="mono">{b.batch_no}</td>
                      <td>
                        <span className={`l-badge ${b.send_scope === 'ALL_SITE_USERS' ? 'blue' : b.send_scope === 'SINGLE' ? 'green' : 'amber'}`}>
                          {b.send_scope === 'ALL_SITE_USERS' ? '全站广播' : b.send_scope === 'SINGLE' ? '单人定向' : '批量指定'}
                        </span>{' '}
                        <span className={`l-badge ${b.priority === 'URGENT' ? 'red' : 'gray'}`}>
                          {b.priority === 'URGENT' ? '强提醒' : '常规'}
                        </span>
                      </td>
                      <td>
                        <strong>
                          {b.delivered_count} / {b.target_count} 人
                        </strong>{' '}
                        <span className={`l-badge ${b.status === 'COMPLETED' ? 'green' : b.status === 'FAILED' ? 'red' : 'amber'}`}>
                          {b.status}
                        </span>
                        {b.target_uids && b.target_uids.length > 0 && (
                          <div className="mono" style={{ fontSize: 11, color: '#64748b', marginTop: 2 }}>
                            {b.target_uids.slice(0, 4).join(', ')}
                            {b.target_uids.length > 4 ? ` 等 ${b.target_uids.length} 人` : ''}
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600 }}>{b.title_i18n?.['zh-Hans'] || b.title_en}</div>
                        <div className="mono" style={{ fontSize: 11, color: '#64748b' }}>{b.action_route || '不跳转'}</div>
                      </td>
                      <td className="mono" style={{ fontSize: 12 }}>{b.create_by}</td>
                      <td className="mono" style={{ fontSize: 12 }}>{toInputLocalSlice(b.created_at)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === 'rules' && (
        <section className="luka-card" style={{ padding: 16 }}>
          <div style={{ fontSize: 13, color: '#475569', marginBottom: 12 }}>
            以下业务自动通知由系统异步事件队列自动投递到玩家顶部铃铛，独立重试且绝不阻塞充值、折现或发货主流程。
          </div>
          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>事件类型</th>
                  <th>所属业务</th>
                  <th>提醒级别</th>
                  <th>触发说明</th>
                  <th>玩家点击深链</th>
                </tr>
              </thead>
              <tbody>
                {autoRules.map((r) => (
                  <tr key={r.event_type}>
                    <td className="mono" style={{ fontWeight: 700 }}>{r.event_type}</td>
                    <td>{r.source_label}</td>
                    <td>
                      <span className={`l-badge ${r.priority === 'URGENT' ? 'red' : 'gray'}`}>
                        {r.priority === 'URGENT' ? '强待办红点' : '常规通知'}
                      </span>
                    </td>
                    <td>{r.description}</td>
                    <td className="mono">{r.action_route}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Popup Editor Modal */}
      {popupModalOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setPopupModalOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 820, width: '95vw' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>{editingPopup ? `编辑公告弹窗 · ${editingPopup.popup_code}` : '新建 C 端公告弹窗（草稿）'}</h3>
              <button type="button" className="luka-btn" onClick={() => setPopupModalOpen(false)}>关闭</button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
              <label className="luka-field">
                <span className="luka-label-row">
                  <span>弹窗类型</span>
                  <span className="luka-req">*</span>
                </span>
                <select className="luka-input" value={pKind} onChange={(e) => setPKind(e.target.value as typeof pKind)}>
                  <option value="ANNOUNCEMENT">图文公告</option>
                  <option value="CAMPAIGN_POSTER">活动海报弹窗</option>
                  <option value="MAINTENANCE">维护与截单提醒</option>
                </select>
              </label>
              <label className="luka-field">
                <span>弹出频次</span>
                <select className="luka-input" value={pFreq} onChange={(e) => setPFreq(e.target.value as typeof pFreq)}>
                  <option value="ONCE">关闭一次不再弹</option>
                  <option value="DAILY_ONCE">按站点本地自然日每天弹一次</option>
                </select>
              </label>
              <label className="luka-field">
                <span>受众范围</span>
                <select className="luka-input" value={pScope} onChange={(e) => setPScope(e.target.value as typeof pScope)}>
                  <option value="ALL_USERS">全站玩家（含游客）</option>
                  <option value="LOGGED_IN">仅已登录玩家</option>
                  <option value="TARGETED">指定玩家编号白名单</option>
                </select>
              </label>
              <label className="luka-field">
                <span>排序优先级（越小越先弹出）</span>
                <input className="luka-input" type="number" value={pPrio} onChange={(e) => setPPrio(e.target.value)} />
              </label>
              <label className="luka-field">
                <span className="luka-label-row">
                  <span>开始时间（{siteInfo?.iana_timezone || '站点本地时区'}）</span>
                  <span className="luka-req">*</span>
                </span>
                <input className="luka-input" value={pStartsAt} onChange={(e) => setPStartsAt(e.target.value)} placeholder="YYYY-MM-DD HH:MM" required />
              </label>
              <label className="luka-field">
                <span className="luka-label-row">
                  <span>结束时间（{siteInfo?.iana_timezone || '站点本地时区'}）</span>
                  <span className="luka-req">*</span>
                </span>
                <input className="luka-input" value={pEndsAt} onChange={(e) => setPEndsAt(e.target.value)} placeholder="YYYY-MM-DD HH:MM" required />
              </label>
              <label className="luka-field">
                <span>海报相对路径（可选，如 perm/...）</span>
                <input className="luka-input" value={pImg} onChange={(e) => setPImg(e.target.value)} placeholder="perm/banners/..." />
              </label>
              <label className="luka-field">
                <span>站内白名单跳转路由</span>
                <select className="luka-input" value={pRoute} onChange={(e) => setPRoute(e.target.value)}>
                  {WHITELIST_ROUTES.map((rt) => (
                    <option key={rt.value} value={rt.value}>{rt.label}</option>
                  ))}
                </select>
              </label>
            </div>

            {pScope === 'TARGETED' && (
              <label className="luka-field" style={{ marginBottom: 10 }}>
                <span>目标玩家编号（逗号或换行分隔，上限 200 人，严禁邮箱/姓名）</span>
                <textarea className="luka-input" rows={2} value={pTargetUIDs} onChange={(e) => setPTargetUIDs(e.target.value)} placeholder="USR-XXXXXX, USR-YYYYYY" />
              </label>
            )}

            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              {POPUP_LOCALES.map((lg) => {
                const ok = Boolean((pTitleMap[lg] ?? '').trim() && (pBodyMap[lg] ?? '').trim());
                return (
                  <button
                    key={lg}
                    type="button"
                    className={`luka-btn ${pLang === lg ? 'primary' : ''}`}
                    onClick={() => setPLang(lg)}
                  >
                    {lg} {ok ? '✓' : '·'}
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label className="luka-field">
                <span className="luka-label-row">
                  <span>标题（{pLang}）</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  className="luka-input"
                  value={pTitleMap[pLang] ?? ''}
                  onChange={(e) => setPTitleMap((prev) => ({ ...prev, [pLang]: e.target.value }))}
                  required
                />
              </label>
              <label className="luka-field">
                <span className="luka-label-row">
                  <span>正文（{pLang}）</span>
                  <span className="luka-req">*</span>
                </span>
                <textarea
                  className="luka-input"
                  rows={3}
                  value={pBodyMap[pLang] ?? ''}
                  onChange={(e) => setPBodyMap((prev) => ({ ...prev, [pLang]: e.target.value }))}
                  required
                />
              </label>
              <label className="luka-field">
                <span>按钮文案（{pLang}，可选）</span>
                <input
                  className="luka-input"
                  value={pCtaMap[pLang] ?? ''}
                  onChange={(e) => setPCtaMap((prev) => ({ ...prev, [pLang]: e.target.value }))}
                />
              </label>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                <input type="checkbox" checked={pSyncInbox} onChange={(e) => setPSyncInbox(e.target.checked)} />
                <span><strong>发布时同步推送 1 条站内信到玩家铃铛</strong>（防误关弹窗找不回）</span>
              </label>
              {pFormErr && <div style={{ color: '#dc2626', fontSize: 12 }}>{pFormErr}</div>}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="luka-btn" onClick={() => setPopupModalOpen(false)}>取消</button>
              <button type="button" className="luka-btn primary" onClick={handleSavePopup}>保存配置</button>
            </div>
          </div>
        </div>
      )}

      {/* Proactive Send Inbox Modal */}
      {sendModalOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setSendModalOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 720, width: '95vw' }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>主动发送玩家站内信（单人 / 批量 / 全站群发）</h3>
              <button type="button" className="luka-btn" onClick={() => setSendModalOpen(false)}>关闭</button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 10 }}>
              <label className="luka-field">
                <span>发送范围</span>
                <select className="luka-input" value={sScope} onChange={(e) => setSScope(e.target.value as typeof sScope)}>
                  <option value="SINGLE">单人定向发送</option>
                  <option value="BATCH_UIDS">批量指定玩家（≤200 人）</option>
                  <option value="ALL_SITE_USERS">全站群发广播（异步分片）</option>
                </select>
              </label>
              <label className="luka-field">
                <span>消息分类</span>
                <select className="luka-input" value={sCategory} onChange={(e) => setSCategory(e.target.value)}>
                  <option value="SYSTEM">系统/活动公告</option>
                  <option value="REWARD">福利与补偿</option>
                  <option value="ACTION_REQUIRED">待办操作</option>
                </select>
              </label>
              <label className="luka-field">
                <span>提醒级别</span>
                <select className="luka-input" value={sPriority} onChange={(e) => setSPriority(e.target.value as typeof sPriority)}>
                  <option value="NORMAL">常规提醒</option>
                  <option value="URGENT">强提醒（红点脉冲）</option>
                </select>
              </label>
            </div>

            {sScope !== 'ALL_SITE_USERS' ? (
              <label className="luka-field" style={{ marginBottom: 10 }}>
                <span>{sScope === 'SINGLE' ? '目标玩家编号（1 个 public_uid）' : '批量目标玩家编号（逗号或换行分隔，上限 200 人）'}</span>
                <textarea className="luka-input" rows={2} value={sTargetUIDs} onChange={(e) => setSTargetUIDs(e.target.value)} placeholder="USR-XXXXXX" />
              </label>
            ) : (
              <div style={{ padding: '10px 12px', borderRadius: 8, background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', fontSize: 12, marginBottom: 10 }}>
                全站群发广播：提交后由后台异步事件队列按 500 人/批幂等扇出到 {activeSite} 站全部活跃玩家，绝不阻塞线上交易。
              </div>
            )}

            <label className="luka-field" style={{ marginBottom: 10 }}>
              <span>站内白名单跳转路由</span>
              <select className="luka-input" value={sRoute} onChange={(e) => setSRoute(e.target.value)}>
                {WHITELIST_ROUTES.map((rt) => (
                  <option key={rt.value} value={rt.value}>{rt.label}</option>
                ))}
              </select>
            </label>

            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              {POPUP_LOCALES.map((lg) => {
                const ok = Boolean((sTitleMap[lg] ?? '').trim() && (sBodyMap[lg] ?? '').trim());
                return (
                  <button key={lg} type="button" className={`luka-btn ${sLang === lg ? 'primary' : ''}`} onClick={() => setSLang(lg)}>
                    {lg} {ok ? '✓' : '·'}
                  </button>
                );
              })}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <label className="luka-field">
                <span>标题（{sLang}）</span>
                <input
                  className="luka-input"
                  value={sTitleMap[sLang] ?? ''}
                  onChange={(e) => setSTitleMap((prev) => ({ ...prev, [sLang]: e.target.value }))}
                />
              </label>
              <label className="luka-field">
                <span>正文（{sLang}，严禁包含任何玩家敏感信息）</span>
                <textarea
                  className="luka-input"
                  rows={3}
                  value={sBodyMap[sLang] ?? ''}
                  onChange={(e) => setSBodyMap((prev) => ({ ...prev, [sLang]: e.target.value }))}
                />
              </label>
              {sFormErr && <div style={{ color: '#dc2626', fontSize: 12 }}>{sFormErr}</div>}
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
              <button type="button" className="luka-btn" onClick={() => setSendModalOpen(false)}>取消</button>
              <button type="button" className="luka-btn primary" onClick={handleSubmitSend}>确认发送并记审计</button>
            </div>
          </div>
        </div>
      )}

      {confirmAction && (
        <ConfirmActionModal
          action={confirmAction}
          onClose={() => setConfirmAction(null)}
        />
      )}
    </div>
  );
}
