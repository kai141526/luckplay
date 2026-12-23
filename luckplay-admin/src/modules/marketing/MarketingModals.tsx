import { useState } from 'react';

export interface ConfirmSummaryItem {
  label: string;
  value: string;
}

export interface PendingConfirmAction {
  title: string;
  description: string;
  warning?: string;
  summary: ConfirmSummaryItem[];
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => Promise<void>;
}

/**
 * Mandatory secondary confirmation dialog before ANY marketing write, toggle, void, or dual-sign approval.
 */
export function ConfirmActionModal({
  action,
  onClose,
}: {
  action: PendingConfirmAction | null;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!action) return null;

  async function run() {
    if (!action || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await action.onConfirm();
      onClose();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="luka-dialog-backdrop" style={{ zIndex: 80 }} onClick={() => !busy && onClose()}>
      <div className="luka-dialog" style={{ maxWidth: 480 }} onClick={(e) => e.stopPropagation()}>
        <div className="luka-sku-picker-head">
          <strong>{action.title}</strong>
          <button type="button" className="luka-icon-btn" disabled={busy} onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 12 }}>
          <p style={{ margin: 0, fontSize: 13, color: '#404040', lineHeight: 1.5 }}>{action.description}</p>
          {action.warning && (
            <div
              style={{
                padding: '8px 10px',
                borderRadius: 8,
                background: '#FEF3C7',
                border: '1px solid #F59E0B',
                fontSize: 12,
                color: '#92400E',
              }}
            >
              {action.warning}
            </div>
          )}
          {action.summary.length > 0 && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: '#FAFAFA',
                border: '1px solid #E5E5E5',
                display: 'grid',
                gap: 6,
                fontSize: 13,
              }}
            >
              {action.summary.map((row) => (
                <div key={row.label} style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ color: '#525252' }}>{row.label}</span>
                  <strong style={{ color: '#171717', textAlign: 'right' }}>{row.value}</strong>
                </div>
              ))}
            </div>
          )}
          {err && <div className="luka-toast is-err">{err}</div>}
        </div>
        <div className="luka-sku-picker-foot">
          <button type="button" className="luka-btn" disabled={busy} onClick={onClose}>
            返回修改
          </button>
          <button
            type="button"
            className={`luka-btn ${action.danger ? 'danger' : 'primary'}`}
            disabled={busy}
            onClick={() => void run()}
          >
            {busy ? '提交中...' : action.confirmLabel ?? '确认执行'}
          </button>
        </div>
      </div>
    </div>
  );
}

// Strictly lists ONLY currently implemented & deliverable S7.1 features (zero DB table names, zero future teasers!)
export const MARKETING_GUIDE_ITEMS = [
  {
    id: 'topup-bonus',
    title: '1. 限时充值加赠活动',
    summary: '在指定时间窗内，玩家单笔充值达到门槛即可获得按比例计算的额外赠金（单笔封顶）。',
    steps: [
      '先在「概览与托管预算池」确保目标营销预算池有充足余额（预算不足时需两人双签注资）。',
      '进入「活动与周签排期」→ 点击「新建限时加赠」，填写最低充值金额、加赠比例、单笔最高赠金、每人限次与起止时间。',
      '同一站点同时间段仅允许 1 个生效中的限时加赠活动，避免时间窗冲突。',
      '玩家单笔充值同时命中首充礼、限时加赠与加赠券时，系统自动择优发放最高一档（绝不叠加），落选券自动退回券包。',
    ],
  },
  {
    id: 'weekly-checkin',
    title: '2. 每周 7 日签到（自然周非连续签到）',
    summary: '按站点本地时区每周一至周日排期；本周实付充值达标后即可领取当日奖励，漏签不可补领且不影响后续日期。',
    steps: [
      '进入「活动与周签排期」→ 点击「新增周排期」，选择自然周周一日期并设定本周充值门槛（填 0 表示免费周）。',
      '逐日配置第 1~7 天奖品：支持「游戏赠金」「1 箱免运费券」或「充值加赠券」，可标记第 7 天为大奖。',
      '若 7 日满签补贴成本超过本周充值门槛的 10%，系统会弹出红黄预警提醒，确认可控后再发布。',
      '历史周只读；当周已过去日期或已有玩家领取的日期自动锁定，防止规则篡改引发客诉。',
    ],
  },
  {
    id: 'vouchers-targeted',
    title: '3. 卡券模板库与定向发券（双人复核）',
    summary: '统一管理「1 箱免运费券」与「充值加赠券」模板，并支持按玩家编号定向发放与可用券作废。',
    steps: [
      '进入「卡券与定向直发」→ 在「卡券模板库」创建并启用模板，绑定对应托管预算池与默认有效期。',
      '需要给指定玩家补发或关怀发券时，切换到「定向发券与玩家券包」→ 搜索玩家编号并点选目标账号发起工单。',
      '由另一名运营/财务人员复核通过后立即发券并预留对应预算；单人发起阶段不会发券也不会扣预算。',
      '1 箱免运费券仅可抵扣卡箱运费，纯原封盒（0 卡箱）包裹自动禁用；作废未使用的可用券会自动释放预留预算。',
    ],
  },
  {
    id: 'redeem-codes',
    title: '4. 口令兑换码（单轨限时限量）',
    summary: '适用于社群空投、直播间福利等场景；每人每码限兑一次，系统不保存原码明文。',
    steps: [
      '进入「口令兑换码」→ 点击「新建兑换码」，设置口令、单次赠金、总份数、有效期与绑定预算池。',
      '创建成功后弹窗仅展示一次完整明文口令，请立即复制分发；后台列表与核销审计仅展示脱敏掩码。',
      '可随时暂停或恢复生效中的兑换码；兑换码发放的赠金仅可用于开包，不可直接提现也不计入首充解锁。',
    ],
  },
  {
    id: 'direct-credit-first-deposit',
    title: '5. 后台直发赠金（双签）与首充欢迎礼',
    summary: '客服补偿/VIP 关怀可通过双签直发赠金；新客首充礼遇在「站点策略 → 首充策略」统一开关。',
    steps: [
      '后台直发赠金：进入「卡券与定向直发」→「后台直发赠金」，按玩家编号搜索目标用户，填写工单号、金额、预算池与原因，另一人复核后即时入账。',
      '首充欢迎礼：在「站点与公共配置 → 业务策略版本」中配置首充门槛、加赠比例、最高赠金、首充赠免运费券张数及前台顶部提醒开关。',
      '冻结状态账号会被系统自动拦截，无法领取签到、兑换码、定向券或直发赠金。',
    ],
  },
  {
    id: 'c2c-referral',
    title: '6. 好友一级邀请返佣',
    summary: '仅支持单层直邀关系；好友实付开包即可按比例计提免费开包赠金，受自然月人数与金额双封顶保护。',
    steps: [
      '进入「营销中心 → 好友邀请返佣」→ 点击「编辑邀请规则」，设置返佣比例、单月有效好友人数上限、单月返佣金额封顶与绑定托管预算池。',
      '被邀请人须在注册后 5 分钟内且未完成首充前绑定邀请码，系统自动拦截自邀、双向互邀与跨站互邀。',
      '返佣基数严格取好友当月实付净充值与实付开包消费的较小值，彻底防刷；发放时自动从托管预算池扣减并写入全站营销发放记录。',
    ],
  },
] as const;

export function MarketingGuideModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [expandedId, setExpandedId] = useState<string>(MARKETING_GUIDE_ITEMS[0].id);

  if (!open) return null;

  return (
    <div className="luka-dialog-backdrop" style={{ zIndex: 75 }} onClick={onClose}>
      <div className="luka-dialog" style={{ maxWidth: 680, maxHeight: '86vh', display: 'flex', flexDirection: 'column' }} onClick={(e) => e.stopPropagation()}>
        <div className="luka-sku-picker-head">
          <div>
            <strong>活动配置说明与风控口径</strong>
            <div style={{ fontSize: 12, color: '#525252', marginTop: 2 }}>
              仅展示当前版本已上线并可直接使用的营销活动与标准操作步骤
            </div>
          </div>
          <button type="button" className="luka-icon-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 10 }}>
          <div
            style={{
              padding: '10px 12px',
              borderRadius: 8,
              background: '#F0F9FF',
              border: '1px solid #BAE6FD',
              fontSize: 12.5,
              color: '#0C4A6E',
              lineHeight: 1.55,
            }}
          >
            <strong>什么是「滚动 7 日营销补贴率」？</strong>
            <div>
              计算口径：过去 7 天全站实际核销的营销补贴总成本 ÷ 同期全站玩家实付充值总额。预警线为 <strong>3.50%</strong>（仅做经营风险提醒，不自动停发）；真正的预算硬上限由各「托管预算池」可用余额严格兜底，零超发。
            </div>
          </div>

          {MARKETING_GUIDE_ITEMS.map((item) => {
            const isOpen = expandedId === item.id;
            return (
              <div
                key={item.id}
                style={{
                  border: '1px solid #E5E5E5',
                  borderRadius: 8,
                  overflow: 'hidden',
                  background: '#FFFFFF',
                }}
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? '' : item.id)}
                  style={{
                    width: '100%',
                    padding: '11px 14px',
                    background: isOpen ? '#FAFAFA' : '#FFFFFF',
                    border: 0,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                    cursor: 'pointer',
                    textAlign: 'left',
                    fontFamily: 'inherit',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13.5, color: '#171717' }}>{item.title}</div>
                    <div style={{ fontSize: 12, color: '#525252', marginTop: 2 }}>{item.summary}</div>
                  </div>
                  <span style={{ fontSize: 12, color: '#525252', flexShrink: 0 }}>{isOpen ? '收起 ▲' : '展开 ▼'}</span>
                </button>
                {isOpen && (
                  <ol
                    style={{
                      margin: 0,
                      padding: '10px 18px 14px 32px',
                      borderTop: '1px solid #F0F0F0',
                      fontSize: 12.5,
                      color: '#262626',
                      lineHeight: 1.65,
                      display: 'grid',
                      gap: 4,
                    }}
                  >
                    {item.steps.map((st, idx) => (
                      <li key={idx}>{st}</li>
                    ))}
                  </ol>
                )}
              </div>
            );
          })}
        </div>

        <div className="luka-sku-picker-foot" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="luka-btn primary" onClick={onClose}>
            我知道了
          </button>
        </div>
      </div>
    </div>
  );
}
