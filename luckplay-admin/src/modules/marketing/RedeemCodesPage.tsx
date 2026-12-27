import { useCallback, useEffect, useState } from 'react';
import { hasPerm, type Operator, type Site } from '../../app/api';
import {
  formatMinorUnits,
  marketingAdminApi,
  toLocalDatetimeInput,
  type EscrowPoolDTO,
  type RedeemClaimDTO,
  type RedeemCodeDTO,
} from './marketingApi';
import { ConfirmActionModal, MarketingGuideModal, type PendingConfirmAction } from './MarketingModals';

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function RedeemCodesPage({ operator, perms, sites, activeSite }: Props) {
  const canWrite = hasPerm(operator, perms, 'marketing:redeem:write');
  const siteInfo = sites.find((s) => s.site_code === activeSite) ?? null;
  const decimals = siteInfo?.display_decimals ?? 2;
  const symbol = siteInfo?.display_symbol ?? '';

  const [codes, setCodes] = useState<RedeemCodeDTO[]>([]);
  const [pools, setPools] = useState<EscrowPoolDTO[]>([]);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);

  // Modal: Create Redeem Code
  const [createOpen, setCreateOpen] = useState(false);
  const [plainCode, setPlainCode] = useState('');
  const [label, setLabel] = useState('');
  const [rewardMinor, setRewardMinor] = useState('5000');
  const [maxUses, setMaxUses] = useState('100');
  const [reqFirstDep, setReqFirstDep] = useState(false);
  const [poolCode, setPoolCode] = useState('');
  const [expiresAt, setExpiresAt] = useState('');

  // Modal: One-time Plain Code Display right after creation
  const [createdPlainOnce, setCreatedPlainOnce] = useState<string | null>(null);

  // Modal: Masked Claims Audit
  const [claimsModalTitle, setClaimsModalTitle] = useState<string | null>(null);
  const [claims, setClaims] = useState<RedeemClaimDTO[]>([]);

  const loadAll = useCallback(async () => {
    if (!activeSite) return;
    try {
      const [cRes, pRes] = await Promise.all([
        marketingAdminApi.listRedeemCodes(activeSite),
        marketingAdminApi.listPools(activeSite),
      ]);
      setCodes(cRes.items ?? []);
      setPools(pRes.items ?? []);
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

  function openCreate() {
    const exp = new Date(Date.now() + 14 * 86400 * 1000);
    setPlainCode(`LP${activeSite}${Math.floor(1000 + Math.random() * 9000)}`);
    setLabel('社群限时福利码');
    setRewardMinor('5000');
    setMaxUses('100');
    setReqFirstDep(false);
    setPoolCode(pools[0]?.pool_code ?? '');
    setExpiresAt(toLocalDatetimeInput(exp));
    setCreateOpen(true);
  }

  function submitCreate() {
    const code = plainCode.trim().toUpperCase();
    if (code.length < 4) {
      setToast({ kind: 'err', text: '口令码至少 4 位字母/数字。' });
      return;
    }
    if (!poolCode) {
      setToast({ kind: 'err', text: '请选择托管预算池。' });
      return;
    }
    const amt = Number(rewardMinor);
    const uses = Number(maxUses);
    if (!Number.isInteger(amt) || amt <= 0 || !Number.isInteger(uses) || uses < 1) {
      setToast({ kind: 'err', text: '单次赠金与总份数须为正整数。' });
      return;
    }

    setConfirmAction({
      title: '二次确认：创建口令兑换码',
      description: '系统不保存原码明文，创建后仅在成功弹窗展示一次完整口令，请确认参数无误。',
      summary: [
        { label: '活动名称', value: label.trim() || '运营活动码' },
        { label: '单次发放赠金', value: formatMinorUnits(amt, decimals, symbol) },
        { label: '总份数上限', value: `${uses} 份（每人限兑 1 次）` },
        { label: '首充门槛', value: reqFirstDep ? '仅已完成首充玩家可兑' : '不限首充' },
        { label: '绑定预算池', value: poolCode },
      ],
      confirmLabel: '确认生成口令码',
      onConfirm: async () => {
        const res = await marketingAdminApi.createRedeemCode({
          site_code: activeSite,
          plain_code: code,
          campaign_label: label.trim() || '运营活动码',
          reward_minor: amt,
          require_first_deposit: reqFirstDep,
          max_uses: uses,
          escrow_pool_code: poolCode,
          starts_at: new Date().toISOString(),
          expires_at: new Date(expiresAt).toISOString(),
        });
        setCreateOpen(false);
        setCreatedPlainOnce(res.plain_code_once || code);
        setToast({ kind: 'ok', text: `口令兑换码 ${res.code_mask} 已创建。` });
        await loadAll();
      },
    });
  }

  async function openClaims(c: RedeemCodeDTO) {
    try {
      const res = await marketingAdminApi.listRedeemClaims(c.id);
      setClaims(res.items ?? []);
      setClaimsModalTitle(`${c.campaign_label} (${c.code_mask})`);
    } catch (err) {
      setToast({ kind: 'err', text: `读取核销明细失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>口令兑换码（{activeSite}）</h1>
          <p>管理社群/直播间单轨口令兑换码；系统零明文落盘，启停与创建均需弹窗二次确认。</p>
        </div>
        <div className="luka-actions-row">
          <button type="button" className="luka-btn" onClick={() => setGuideOpen(true)}>
            活动配置说明
          </button>
          {canWrite && (
            <button type="button" className="luka-btn primary" onClick={openCreate}>
              + 新建兑换码
            </button>
          )}
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      <section className="luka-card">
        <div className="luka-table-wrap">
          <table className="luka-table">
            <thead>
              <tr>
                <th>脱敏口令</th>
                <th>活动名称</th>
                <th>单次赠金</th>
                <th>已兑 / 总份数</th>
                <th>首充要求</th>
                <th>预算池</th>
                <th>有效期至</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {codes.length === 0 ? (
                <tr>
                  <td colSpan={9} className="luka-empty">
                    暂无口令兑换码。
                  </td>
                </tr>
              ) : (
                codes.map((c) => (
                  <tr key={c.id}>
                    <td className="luka-mono">
                      <strong>{c.code_mask}</strong>
                    </td>
                    <td>{c.campaign_label}</td>
                    <td className="luka-num-nowrap">{formatMinorUnits(c.reward_minor, decimals, symbol)}</td>
                    <td className="luka-num-nowrap">
                      {c.used_count} / {c.max_uses}
                    </td>
                    <td>{c.require_first_deposit ? '需已首充' : '不限'}</td>
                    <td className="luka-mono">{c.escrow_pool_code}</td>
                    <td>{new Date(c.expires_at).toLocaleString()}</td>
                    <td>
                      <span className={`l-badge ${c.status === 'ACTIVE' ? 'green' : 'amber'}`}>
                        {c.status === 'ACTIVE' ? '生效中' : '已暂停'}
                      </span>
                    </td>
                    <td className="luka-actions-row">
                      <button type="button" className="luka-btn sm" onClick={() => void openClaims(c)}>
                        核销明细
                      </button>
                      {canWrite && (
                        <button
                          type="button"
                          className="luka-btn sm"
                          onClick={() => {
                            const nextSt = c.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
                            setConfirmAction({
                              title: nextSt === 'PAUSED' ? '二次确认：暂停口令兑换码' : '二次确认：恢复口令兑换码',
                              description:
                                nextSt === 'PAUSED'
                                  ? '暂停后玩家将无法继续核销此口令码，已核销记录不受影响。'
                                  : '恢复后未过期且有余量的口令码可继续被玩家核销。',
                              summary: [
                                { label: '脱敏口令', value: c.code_mask },
                                { label: '活动名称', value: c.campaign_label },
                                { label: '目标状态', value: nextSt === 'ACTIVE' ? '生效中' : '已暂停' },
                              ],
                              confirmLabel: nextSt === 'PAUSED' ? '确认暂停' : '确认恢复',
                              onConfirm: async () => {
                                await marketingAdminApi.toggleRedeemCode(c.id, nextSt);
                                setToast({ kind: 'ok', text: `口令码 ${c.code_mask} 状态已更新。` });
                                await loadAll();
                              },
                            });
                          }}
                        >
                          {c.status === 'ACTIVE' ? '暂停' : '启用'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Modal: Create Redeem Code */}
      {createOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setCreateOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>新建口令兑换码（{activeSite}）</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setCreateOpen(false)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body luka-form-grid luka-form-grid-2">
              <label>
                <span className="luka-label-row">
                  <span>兑换口令（4~32 位字母/数字）</span>
                  <span className="luka-req">*</span>
                </span>
                <input className="luka-input luka-mono" value={plainCode} onChange={(e) => setPlainCode(e.target.value.toUpperCase())} required />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>活动名称</span>
                  <span className="luka-req">*</span>
                </span>
                <input className="luka-input" value={label} onChange={(e) => setLabel(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>单次赠金（最小货币单位）</span>
                  <span className="luka-req">*</span>
                </span>
                <input className="luka-input" type="number" min={1} value={rewardMinor} onChange={(e) => setRewardMinor(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>总发放份数</span>
                  <span className="luka-req">*</span>
                </span>
                <input className="luka-input" type="number" min={1} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>截止时间</span>
                  <span className="luka-req">*</span>
                </span>
                <input className="luka-input" type="datetime-local" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row">
                  <span>绑定托管预算池</span>
                  <span className="luka-req">*</span>
                </span>
                <select className="luka-select" value={poolCode} onChange={(e) => setPoolCode(e.target.value)} required>
                  <option value="">请选择预算池</option>
                  {pools.map((p) => (
                    <option key={p.pool_code} value={p.pool_code}>
                      {p.pool_code}
                    </option>
                  ))}
                </select>
              </label>
              <label className="luka-span-full" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={reqFirstDep} onChange={(e) => setReqFirstDep(e.target.checked)} />
                <span>仅允许已完成首充的玩家兑换</span>
              </label>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setCreateOpen(false)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitCreate}>
                下一步：核对确认
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: One-time Plain Code Display */}
      {createdPlainOnce && (
        <div className="luka-dialog-backdrop" style={{ zIndex: 85 }}>
          <div className="luka-dialog" style={{ maxWidth: 440 }}>
            <div className="luka-sku-picker-head">
              <strong>口令码创建成功（仅展示本次）</strong>
            </div>
            <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 10 }}>
              <p style={{ margin: 0, fontSize: 13, color: '#525252' }}>
                出于安全要求，系统不保存原码明文，关闭本弹窗后无法再次查看完整口令，请立即复制留存：
              </p>
              <div
                className="luka-mono"
                style={{
                  padding: '12px 14px',
                  borderRadius: 8,
                  background: '#F5F5F5',
                  fontSize: 18,
                  fontWeight: 700,
                  textAlign: 'center',
                  letterSpacing: 1,
                }}
              >
                {createdPlainOnce}
              </div>
            </div>
            <div className="luka-sku-picker-foot">
              <button
                type="button"
                className="luka-btn"
                onClick={() => {
                  void navigator.clipboard?.writeText(createdPlainOnce);
                  setToast({ kind: 'ok', text: '已复制完整口令到剪贴板。' });
                }}
              >
                复制口令
              </button>
              <button type="button" className="luka-btn primary" onClick={() => setCreatedPlainOnce(null)}>
                我已保存，关闭
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Masked Claims Audit */}
      {claimsModalTitle && (
        <div className="luka-dialog-backdrop" onClick={() => setClaimsModalTitle(null)}>
          <div className="luka-dialog" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>核销明细：{claimsModalTitle}</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setClaimsModalTitle(null)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>核销单号</th>
                    <th>玩家编号</th>
                    <th>脱敏口令</th>
                    <th>发放赠金</th>
                    <th>核销时间</th>
                  </tr>
                </thead>
                <tbody>
                  {claims.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="luka-empty">
                        暂无核销记录。
                      </td>
                    </tr>
                  ) : (
                    claims.map((cl) => (
                      <tr key={cl.id}>
                        <td className="luka-mono">{cl.claim_no}</td>
                        <td className="luka-mono">{cl.public_uid}</td>
                        <td className="luka-mono">{cl.code_mask}</td>
                        <td className="luka-num-nowrap">{formatMinorUnits(cl.reward_minor, decimals, symbol)}</td>
                        <td>{new Date(cl.claimed_at).toLocaleString()}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="luka-sku-picker-foot" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="luka-btn" onClick={() => setClaimsModalTitle(null)}>
                关闭
              </button>
            </div>
          </div>
        </div>
      )}

      <MarketingGuideModal open={guideOpen} onClose={() => setGuideOpen(false)} />
      <ConfirmActionModal action={confirmAction} onClose={() => setConfirmAction(null)} />
    </div>
  );
}
