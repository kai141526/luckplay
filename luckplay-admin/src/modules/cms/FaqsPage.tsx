import { useCallback, useEffect, useState } from 'react';
import { adminFetch, hasPerm, type Operator, type Site } from '../../app/api';
import { ConfirmActionModal, type PendingConfirmAction } from '../marketing/MarketingModals';

interface AdminFAQDTO {
  id: string;
  site_code: string;
  category: string;
  question_en: string;
  answer_en: string;
  question_i18n: Record<string, string>;
  answer_i18n: Record<string, string>;
  show_on_home: boolean;
  show_in_vault: boolean;
  sort_order: number;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  version: number;
  updated_at: string;
}

const LOCALES = ['en', 'th', 'zh-Hans', 'zh-Hant'] as const;
const PLACEHOLDERS = ['{{site_code}}', '{{currency}}', '{{currency_symbol}}', '{{min_first_deposit}}', '{{ship_deadline_days}}'];

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function FaqsPage({ operator, perms, sites, activeSite }: Props) {
  const canWrite = hasPerm(operator, perms, 'cms:faq:write');
  const siteInfo = sites.find((s) => s.site_code === activeSite) ?? null;
  const requiredLangs = siteInfo?.languages?.length ? siteInfo.languages : ['en'];

  const [items, setItems] = useState<AdminFAQDTO[]>([]);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);

  // Modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<string | undefined>(undefined);
  const [category, setCategory] = useState('GENERAL');
  const [activeLang, setActiveLang] = useState<(typeof LOCALES)[number]>('en');
  const [qI18n, setQI18n] = useState<Record<string, string>>({});
  const [aI18n, setAI18n] = useState<Record<string, string>>({});
  const [showHome, setShowHome] = useState(true);
  const [showVault, setShowVault] = useState(false);
  const [sortOrder, setSortOrder] = useState('10');
  const [status, setStatus] = useState<'DRAFT' | 'PUBLISHED' | 'ARCHIVED'>('DRAFT');

  const loadAll = useCallback(async () => {
    if (!activeSite) return;
    try {
      const res = await adminFetch<{ items: AdminFAQDTO[] }>(`/api/v1/admin/cms/faqs?site_code=${encodeURIComponent(activeSite)}`);
      setItems(res.items ?? []);
    } catch (err) {
      setToast({ kind: 'err', text: `加载失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }, [activeSite]);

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

  function openNew() {
    setEditId(undefined);
    setCategory('GENERAL');
    setActiveLang('en');
    setQI18n({ en: '', th: '', 'zh-Hans': '', 'zh-Hant': '' });
    setAI18n({ en: '', th: '', 'zh-Hans': '', 'zh-Hant': '' });
    setShowHome(true);
    setShowVault(false);
    setSortOrder('10');
    setStatus('DRAFT');
    setModalOpen(true);
  }

  function openEdit(f: AdminFAQDTO) {
    setEditId(f.id);
    setCategory(f.category);
    setActiveLang('en');
    setQI18n({ en: f.question_en, ...f.question_i18n });
    setAI18n({ en: f.answer_en, ...f.answer_i18n });
    setShowHome(f.show_on_home);
    setShowVault(f.show_in_vault);
    setSortOrder(String(f.sort_order));
    setStatus(f.status);
    setModalOpen(true);
  }

  function submitFAQ() {
    const qEN = (qI18n.en ?? '').trim();
    const aEN = (aI18n.en ?? '').trim();
    if (!qEN || !aEN) {
      setToast({ kind: 'err', text: '英文主标题与主回答为必填项。' });
      return;
    }
    if (status === 'PUBLISHED') {
      const missing = requiredLangs.filter((l) => !(qI18n[l] ?? '').trim() || !(aI18n[l] ?? '').trim());
      if (missing.length > 0) {
        setToast({ kind: 'err', text: `发布前须补全本站全部启用语言：缺少 ${missing.join(', ')}` });
        return;
      }
    }
    setConfirmAction({
      title: editId ? '二次确认：保存 FAQ 修改' : '二次确认：创建四语 FAQ',
      description: '发布状态的 FAQ 将在首页精选、帮助中心与藏品库同源实时更新；下架后同步隐藏。',
      summary: [
        { label: '所属站点', value: activeSite },
        { label: '分类', value: category },
        { label: '英文标题', value: qEN },
        { label: '投放位置', value: `${showHome ? '首页精选 ' : ''}${showVault ? '藏品库帮助 ' : ''}帮助中心` },
        { label: '目标状态', value: status === 'PUBLISHED' ? '已发布' : status === 'ARCHIVED' ? '已下架' : '草稿' },
      ],
      confirmLabel: '确认保存',
      onConfirm: async () => {
        await adminFetch('/api/v1/admin/cms/faqs', {
          method: 'POST',
          body: JSON.stringify({
            ...(editId ? { id: editId } : {}),
            site_code: activeSite,
            category,
            question_en: qEN,
            answer_en: aEN,
            question_i18n: qI18n,
            answer_i18n: aI18n,
            show_on_home: showHome,
            show_in_vault: showVault,
            sort_order: Number(sortOrder) || 100,
            status,
          }),
        });
        setModalOpen(false);
        setToast({ kind: 'ok', text: 'FAQ 已保存。' });
        await loadAll();
      },
    });
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>四语帮助中心 FAQ（{activeSite}）</h1>
          <p>同源维护四语 FAQ 与动态站点参数占位符；发布强制校验全部启用语言齐全，下架各端同步隐藏。</p>
        </div>
        {canWrite && (
          <button type="button" className="luka-btn primary" onClick={openNew}>
            + 新建 FAQ
          </button>
        )}
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      <section className="luka-card">
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>排序</th>
                <th>分类</th>
                <th>问题标题（英文主列）</th>
                <th>语言完整度</th>
                <th>展示位</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="luka-empty">
                    暂无 FAQ 文档。
                  </td>
                </tr>
              ) : (
                items.map((f) => {
                  const filled = requiredLangs.filter((l) => Boolean(f.question_i18n?.[l]?.trim() && f.answer_i18n?.[l]?.trim())).length;
                  return (
                    <tr key={f.id}>
                      <td>{f.sort_order}</td>
                      <td>
                        <span className="l-badge blue">{f.category}</span>
                      </td>
                      <td>
                        <strong>{f.question_en}</strong>
                        {f.question_i18n?.['zh-Hans'] && <div className="luka-field-hint">{f.question_i18n['zh-Hans']}</div>}
                      </td>
                      <td>
                        <span className={`l-badge ${filled === requiredLangs.length ? 'green' : 'amber'}`}>
                          {filled} / {requiredLangs.length} 语
                        </span>
                      </td>
                      <td style={{ fontSize: 12 }}>
                        {f.show_on_home ? '首页 ' : ''}
                        {f.show_in_vault ? '藏品库 ' : ''}
                        公开页
                      </td>
                      <td>
                        <span className={`l-badge ${f.status === 'PUBLISHED' ? 'green' : f.status === 'ARCHIVED' ? 'gray' : 'amber'}`}>
                          {f.status === 'PUBLISHED' ? '已发布' : f.status === 'ARCHIVED' ? '已下架' : '草稿'}
                        </span>
                      </td>
                      <td>
                        {canWrite ? (
                          <button type="button" className="luka-btn sm" onClick={() => openEdit(f)}>
                            编辑
                          </button>
                        ) : (
                          <span className="luka-field-hint">只读</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {modalOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setModalOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 680, maxHeight: '88vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>{editId ? '编辑四语 FAQ' : '新建四语 FAQ'}</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 12 }}>
              <div className="luka-form-grid luka-form-grid-3">
                <label>
                  <span className="luka-label-row">
                    <span>分类</span>
                    <span className="luka-req">*</span>
                  </span>
                  <select className="luka-select" value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="GENERAL">常规问题</option>
                    <option value="TOPUP">充值与礼遇</option>
                    <option value="SHIPPING">实体发货</option>
                    <option value="CASHOUT">藏品折现</option>
                    <option value="FAIRNESS">公平验真</option>
                  </select>
                </label>
                <label>
                  <span>排序（越小越靠前）</span>
                  <input className="luka-input" type="number" value={sortOrder} onChange={(e) => setSortOrder(e.target.value)} />
                </label>
                <label>
                  <span>发布状态</span>
                  <select className="luka-select" value={status} onChange={(e) => setStatus(e.target.value as 'DRAFT' | 'PUBLISHED' | 'ARCHIVED')}>
                    <option value="DRAFT">草稿</option>
                    <option value="PUBLISHED">已发布（校验全语种）</option>
                    <option value="ARCHIVED">已下架</option>
                  </select>
                </label>
              </div>

              <div style={{ display: 'flex', gap: 16 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                  <input type="checkbox" checked={showHome} onChange={(e) => setShowHome(e.target.checked)} />
                  首页精选展示
                </label>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                  <input type="checkbox" checked={showVault} onChange={(e) => setShowVault(e.target.checked)} />
                  藏品库快捷帮助展示
                </label>
              </div>

              <div className="luka-field-hint">
                可用动态占位符（自动替换当前站点配置）：
                {PLACEHOLDERS.map((p) => (
                  <code key={p} style={{ marginLeft: 6 }}>
                    {p}
                  </code>
                ))}
              </div>

              <div className="luka-tab-bar" style={{ marginBottom: 0 }}>
                {LOCALES.map((loc) => (
                  <button
                    key={loc}
                    type="button"
                    className={`luka-tab-btn${activeLang === loc ? ' active' : ''}`}
                    onClick={() => setActiveLang(loc)}
                  >
                    {loc}
                  </button>
                ))}
              </div>

              <label style={{ display: 'grid', gap: 4 }}>
                <span className="luka-label-row">
                  <span>问题标题（{activeLang}）</span>
                  <span className="luka-req">*</span>
                </span>
                <input
                  className="luka-input"
                  value={qI18n[activeLang] ?? ''}
                  onChange={(e) => setQI18n((prev) => ({ ...prev, [activeLang]: e.target.value }))}
                  required
                />
              </label>
              <label style={{ display: 'grid', gap: 4 }}>
                <span className="luka-label-row">
                  <span>回答正文（{activeLang}）</span>
                  <span className="luka-req">*</span>
                </span>
                <textarea
                  className="luka-textarea"
                  rows={5}
                  value={aI18n[activeLang] ?? ''}
                  onChange={(e) => setAI18n((prev) => ({ ...prev, [activeLang]: e.target.value }))}
                  required
                />
              </label>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setModalOpen(false)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitFAQ}>
                下一步：核对确认
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmActionModal action={confirmAction} onClose={() => setConfirmAction(null)} />
    </div>
  );
}
