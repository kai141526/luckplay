import { validInviteeBonus } from './inviteeBonus';
import { useCallback, useEffect, useState } from 'react';
import { adminFetch, hasPerm, type Operator, type Site } from '../../app/api';
import {
  formatBpsPercent,
  formatMicroUSD,
  formatMinorUnits,
  marketingAdminApi,
  type EscrowPoolDTO,
  type TargetUserRowDTO,
} from './marketingApi';
import { ConfirmActionModal, MarketingGuideModal, type PendingConfirmAction } from './MarketingModals';

interface ReferralConfigDTO {
  id: string;
  site_code: string;
  currency: string;
  is_enabled: boolean;
  invitee_bonus_enabled: boolean;
  invitee_bonus_bps: number;
  invitee_bonus_cap_minor: number;
  rebate_bps: number;
  monthly_friend_cap: number;
  monthly_rebate_cap_minor: number;
  escrow_pool_code: string;
  version: number;
  updated_at: string;
}

interface ReferralBindingDTO {
  id: string;
  site_code: string;
  inviter_uid: string;
  invitee_uid: string;
  referral_code: string;
  bound_at: string;
}

interface ReferralAccrualDTO {
  id: string;
  accrual_no: string;
  month_key: string;
  inviter_uid: string;
  invitee_uid: string;
  currency: string;
  base_minor: number;
  rebate_bps: number;
  rebate_minor: number;
  cost_micro_usd: number;
  credit_bucket: string;
  created_at: string;
}

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function ReferralsPage({ operator, perms, sites, activeSite }: Props) {
  const canWrite = hasPerm(operator, perms, 'marketing:referral:write');
  const canModProfile = hasPerm(operator, perms, 'user:profile:moderate');
  const siteInfo = sites.find((s) => s.site_code === activeSite) ?? null;
  const decimals = siteInfo?.display_decimals ?? 2;
  const symbol = siteInfo?.display_symbol ?? '';

  const [cfg, setCfg] = useState<ReferralConfigDTO | null>(null);
  const [bindings, setBindings] = useState<ReferralBindingDTO[]>([]);
  const [accruals, setAccruals] = useState<ReferralAccrualDTO[]>([]);
  const [pools, setPools] = useState<EscrowPoolDTO[]>([]);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);

  // Edit Config Modal
  const [editOpen, setEditOpen] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [gift, setGift] = useState(false);
  const [giftRate, setGiftRate] = useState('0');
  const [giftCap, setGiftCap] = useState('0');
  const [rebateBps, setRebateBps] = useState('200');
  const [friendCap, setFriendCap] = useState('20');
  const [rebateCapMinor, setRebateCapMinor] = useState('50000');
  const [poolCode, setPoolCode] = useState('');

  // Risk Moderation: Hide Player Nickname Modal (S7.3)
  const [modOpen, setModOpen] = useState(false);
  const [modQuery, setModQuery] = useState('');
  const [modUsers, setModUsers] = useState<TargetUserRowDTO[]>([]);
  const [modSelectedUID, setModSelectedUID] = useState('');
  const [modReason, setModReason] = useState('');

  const loadAll = useCallback(async () => {
    if (!activeSite) return;
    try {
      const [cRes, bRes, aRes, pRes] = await Promise.all([
        adminFetch<{ config: ReferralConfigDTO | null }>(`/api/v1/admin/referral/config?site_code=${encodeURIComponent(activeSite)}`),
        adminFetch<{ items: ReferralBindingDTO[] }>(`/api/v1/admin/referral/bindings?site_code=${encodeURIComponent(activeSite)}`),
        adminFetch<{ items: ReferralAccrualDTO[] }>(`/api/v1/admin/referral/accruals?site_code=${encodeURIComponent(activeSite)}`),
        marketingAdminApi.listPools(activeSite),
      ]);
      setCfg(cRes.config ?? null);
      setBindings(bRes.items ?? []);
      setAccruals(aRes.items ?? []);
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

  function openEditConfig() {
    setEnabled(cfg ? cfg.is_enabled : true);
    setGift(cfg?.invitee_bonus_enabled ?? false);
    setGiftRate(String(cfg?.invitee_bonus_bps ?? 0));
    setGiftCap(String(cfg?.invitee_bonus_cap_minor ?? 0));
    setRebateBps(String(cfg?.rebate_bps ?? 200));
    setFriendCap(String(cfg?.monthly_friend_cap ?? 20));
    setRebateCapMinor(String(cfg?.monthly_rebate_cap_minor ?? 50000));
    setPoolCode(cfg?.escrow_pool_code ?? pools[0]?.pool_code ?? '');
    setEditOpen(true);
  }

  function submitConfig() {
    const bps = Number(rebateBps);
    const fCap = Number(friendCap);
    const rCap = Number(rebateCapMinor);
    if (!Number.isInteger(bps) || bps < 1 || bps > 2000 || !Number.isInteger(fCap) || fCap < 1 || !Number.isInteger(rCap) || rCap <= 0) {
      setToast({ kind: 'err', text: '返佣比例需在 1~2000（0.01%~20%），人数与金额上限须为正整数。' });
      return;
    }
    if (!validInviteeBonus(gift, gift ? Number(giftRate) : 0, gift ? Number(giftCap) : 0)) {
      setToast({kind:'err', text:'加赠比例须为 1～10000 基点，上限须为正整数最小货币单位。'});
      return;
    }
    if (!poolCode) {
      setToast({ kind: 'err', text: '请选择绑定托管预算池。' });
      return;
    }
    setConfirmAction({
      title: '二次确认：保存好友一级邀请返佣规则',
      description: '保存后将立即按新规则核算与发放本月好友邀请返佣。',
      summary: [
        { label: '活动状态', value: enabled ? '启用中' : '暂停（允许注册，暂停新绑定）' },
        { label: '受邀人首充加赠', value: enabled && gift ? formatBpsPercent(Number(giftRate)) + '，最高 ' + formatMinorUnits(Number(giftCap),decimals,symbol) : '关闭' },
        { label: '一级返佣比例', value: formatBpsPercent(bps) },
        { label: '单月有效好友上限', value: `${fCap} 人` },
        { label: '单月返佣金额封顶', value: formatMinorUnits(rCap, decimals, symbol) },
        { label: '绑定托管预算池', value: poolCode },
      ],
      confirmLabel: '确认保存规则',
      onConfirm: async () => {
        await adminFetch('/api/v1/admin/referral/config', {
          method: 'POST',
          body: JSON.stringify({
            site_code: activeSite,
            is_enabled: enabled,
            invitee_bonus_enabled: gift,
            invitee_bonus_bps: gift ? Number(giftRate) : 0,
            invitee_bonus_cap_minor: gift ? Number(giftCap) : 0,
            rebate_bps: bps,
            monthly_friend_cap: fCap,
            monthly_rebate_cap_minor: rCap,
            escrow_pool_code: poolCode,
          }),
        });
        setEditOpen(false);
        setToast({ kind: 'ok', text: `站点 ${activeSite} 好友邀请规则已保存。` });
        await loadAll();
      },
    });
  }

  async function searchModUsers() {
    if (modQuery.trim().length < 2) return;
    try {
      const res = await marketingAdminApi.searchUsers(activeSite, modQuery.trim());
      setModUsers(res.items ?? []);
    } catch (err) {
      setToast({ kind: 'err', text: `搜索失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }

  function submitHideNickname() {
    if (!modSelectedUID || !modReason.trim()) {
      setToast({ kind: 'err', text: '请选择目标玩家编号并填写屏蔽原因。' });
      return;
    }
    setConfirmAction({
      title: '二次确认：屏蔽违规玩家昵称',
      description: '屏蔽后该玩家在全站与邀请列表将立即显示为匿名编号（管理员不可代改昵称）；玩家自行修改合规昵称后自动恢复。',
      summary: [
        { label: '目标玩家编号', value: modSelectedUID },
        { label: '屏蔽原因', value: modReason.trim() },
      ],
      confirmLabel: '确认屏蔽为匿名',
      danger: true,
      onConfirm: async () => {
        await adminFetch(`/api/v1/admin/users/${encodeURIComponent(modSelectedUID)}/hide-nickname`, {
          method: 'POST',
          body: JSON.stringify({ reason: modReason.trim() }),
        });
        setModOpen(false);
        setModSelectedUID('');
        setModReason('');
        setToast({ kind: 'ok', text: `已将玩家 ${modSelectedUID} 的昵称屏蔽为匿名展示。` });
      },
    });
  }

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>好友邀请返佣（{activeSite}）</h1>
          <p>管理站点一级好友邀请返佣比例、自然月人数/金额双封顶及返佣审计；默认纯只读防误触。</p>
        </div>
        <div className="luka-actions-row">
          <button type="button" className="luka-btn" onClick={() => setGuideOpen(true)}>
            活动配置说明
          </button>
          {canModProfile && (
            <button type="button" className="luka-btn" onClick={() => setModOpen(true)}>
              风控屏蔽违规昵称
            </button>
          )}
          {canWrite && (
            <button type="button" className="luka-btn primary" onClick={openEditConfig}>
              编辑邀请规则
            </button>
          )}
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      {/* Read-only Site Config Overview */}
      <section className="luka-card">
        <div className="luka-card-head">
          <h2 className="luka-card-title">当前生效配置（仅限一级直邀）</h2>
          <span className={`l-badge ${cfg?.is_enabled ? 'green' : 'amber'}`}>
            {cfg ? (cfg.is_enabled ? '已启用' : '已暂停') : '未配置 · 默认关闭'}
          </span>
        </div>
        {!cfg ? (
          <div className="luka-empty">当前站点尚未配置好友邀请规则，点击右上角「编辑邀请规则」即可启用。</div>
        ) : (
          <div className="luka-kpi-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))' }}>
            <div>
              <div className="luka-field-hint">一级返佣比例</div>
              <strong style={{ fontSize: 20 }}>{formatBpsPercent(cfg.rebate_bps)}</strong>
            </div>
            <div>
              <div className="luka-field-hint">单月计奖好友人数上限</div>
              <strong style={{ fontSize: 20 }}>{cfg.monthly_friend_cap} 人</strong>
            </div>
            <div>
              <div className="luka-field-hint">单月返佣金额封顶</div>
              <strong style={{ fontSize: 20 }}>{formatMinorUnits(cfg.monthly_rebate_cap_minor, decimals, symbol)}</strong>
            </div>
            <div>
              <div className="luka-field-hint">受邀人首充加赠</div>
              <strong>{cfg.is_enabled && cfg.invitee_bonus_enabled ? formatBpsPercent(cfg.invitee_bonus_bps) + '，最高 ' + formatMinorUnits(cfg.invitee_bonus_cap_minor, decimals, symbol) : '关闭'}</strong>
            </div>
            <div>
              <div className="luka-field-hint">绑定托管预算池</div>
              <strong className="luka-mono" style={{ fontSize: 16 }}>
                {cfg.escrow_pool_code}
              </strong>
            </div>
          </div>
        )}
      </section>

      {/* Read-only Bindings & Accruals */}
      <div className="luka-split-2">
        <section className="luka-card">
          <div className="luka-card-head">
            <h2 className="luka-card-title">近期邀请绑定记录（{bindings.length}）</h2>
          </div>
          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>邀请人编号</th>
                  <th>受邀好友编号</th>
                  <th>邀请码</th>
                  <th>绑定时间</th>
                </tr>
              </thead>
              <tbody>
                {bindings.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="luka-empty">
                      暂无邀请绑定记录。
                    </td>
                  </tr>
                ) : (
                  bindings.map((b) => (
                    <tr key={b.id}>
                      <td className="luka-mono">{b.inviter_uid}</td>
                      <td className="luka-mono">{b.invitee_uid}</td>
                      <td className="luka-mono">{b.referral_code}</td>
                      <td>{new Date(b.bound_at).toLocaleString()}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <section className="luka-card">
          <div className="luka-card-head">
            <h2 className="luka-card-title">近期返佣领取明细（{accruals.length}）</h2>
          </div>
          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>月份</th>
                  <th>邀请人</th>
                  <th>好友</th>
                  <th>实付基数</th>
                  <th>返佣金额</th>
                  <th>预算成本</th>
                </tr>
              </thead>
              <tbody>
                {accruals.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="luka-empty">
                      暂无返佣发放记录。
                    </td>
                  </tr>
                ) : (
                  accruals.map((a) => (
                    <tr key={a.id}>
                      <td className="luka-mono">{a.month_key}</td>
                      <td className="luka-mono">{a.inviter_uid}</td>
                      <td className="luka-mono">{a.invitee_uid}</td>
                      <td className="luka-num-nowrap">{formatMinorUnits(a.base_minor, decimals, symbol)}</td>
                      <td className="luka-num-nowrap">
                        <strong>{formatMinorUnits(a.rebate_minor, decimals, symbol)}</strong>
                      </td>
                      <td className="luka-num-nowrap">{formatMicroUSD(a.cost_micro_usd)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {/* Modal: Edit Referral Config */}
      {editOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setEditOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>编辑好友一级邀请返佣规则（{activeSite}）</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setEditOpen(false)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body luka-form-grid luka-form-grid-2">
              <label className="luka-span-full" style={{ display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
                <span>启用本站好友邀请返佣活动</span>
              </label>
              <label>
                <span>一级返佣比例（万分比，200=2.00%）</span>
                <input className="luka-input" type="number" min={1} max={2000} value={rebateBps} onChange={(e) => setRebateBps(e.target.value)} />
              </label>
              <label>
                <span>单月有效好友人数上限</span>
                <input className="luka-input" type="number" min={1} value={friendCap} onChange={(e) => setFriendCap(e.target.value)} />
              </label>
              <label>
                <span>单月返佣金额封顶（最小货币单位）</span>
                <input className="luka-input" type="number" min={1} value={rebateCapMinor} onChange={(e) => setRebateCapMinor(e.target.value)} />
              </label>
              <label className="luka-span-full" style={{display:'flex',flexDirection:'row',alignItems:'center',gap:8}}>
                <input type="checkbox" checked={gift} onChange={e=>setGift(e.target.checked)} />
                <span>受邀人首充加赠</span>
              </label>
              <div className="luka-field-hint luka-span-full">仅在邀请活动和全站首充策略均启用时生效。沿用站点单笔首充门槛和本页预算池，按到账时配置与其他充值赠金择优，不叠加。关闭后不追回历史奖励。</div>
              {gift && <>
                <label><span>受邀人加赠比例（基点，100 = 1%）</span>
                  <input className="luka-input" type="number" min={1} max={10000} value={giftRate} onChange={e=>setGiftRate(e.target.value)} /></label>
                <label><span>单人加赠上限（最小货币单位）</span>
                  <input className="luka-input" type="number" min={1} value={giftCap} onChange={e=>setGiftCap(e.target.value)} /></label>
              </>}
              <label>
                <span>绑定托管预算池</span>
                <select className="luka-select" value={poolCode} onChange={(e) => setPoolCode(e.target.value)}>
                  <option value="">请选择预算池</option>
                  {pools.map((p) => (
                    <option key={p.pool_code} value={p.pool_code}>
                      {p.pool_code}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setEditOpen(false)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitConfig}>
                下一步：核对确认
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Wind-Control Hide Player Nickname */}
      {modOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setModOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>风控屏蔽违规玩家昵称（{activeSite}）</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setModOpen(false)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="luka-input luka-mono"
                  value={modQuery}
                  onChange={(e) => setModQuery(e.target.value)}
                  placeholder="输入玩家编号片段搜索"
                  style={{ flex: 1 }}
                />
                <button type="button" className="luka-btn" onClick={() => void searchModUsers()}>
                  搜索
                </button>
              </div>
              {modUsers.length > 0 && (
                <div style={{ display: 'grid', gap: 6, maxHeight: 130, overflowY: 'auto' }}>
                  {modUsers.map((u) => (
                    <button
                      key={u.user_id}
                      type="button"
                      className={`luka-btn sm ${modSelectedUID === u.public_uid ? 'primary' : ''}`}
                      onClick={() => setModSelectedUID(u.public_uid)}
                    >
                      {u.public_uid}
                    </button>
                  ))}
                </div>
              )}
              <label style={{ display: 'grid', gap: 4 }}>
                <span>屏蔽原因（必填，记入审计日志）</span>
                <input className="luka-input" value={modReason} onChange={(e) => setModReason(e.target.value)} placeholder="如：昵称含违规广告引流词" />
              </label>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setModOpen(false)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitHideNickname}>
                下一步：核对确认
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
