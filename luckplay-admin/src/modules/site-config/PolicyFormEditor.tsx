import { HelpTip } from '../../shared/HelpTip';
import type {
  AntiAbuseDraft,
  CashoutChannelDraft,
  CashoutDraft,
  FirstDepositDraft,
  PackMarginDraft,
  PolicyFormDraft,
  ShippingPolicyDraft,
  TopupChannelDraft,
  TopupDraft,
  WriteoffPolicyDraft,
} from './policyFormUtils';

interface PolicyFormEditorProps {
  draft: PolicyFormDraft;
  editing: boolean;
  currency: string;
  symbol: string;
  onChange: (next: PolicyFormDraft) => void;
}

function LabelWithTip({ text, tip }: { text: string; tip: string }) {
  return (
    <span className="luka-label-row">
      <span>{text}</span>
      <HelpTip text={tip} />
    </span>
  );
}

export function PolicyFormEditor({
  draft,
  editing,
  currency,
  symbol,
  onChange,
}: PolicyFormEditorProps) {
  const dis = !editing;

  switch (draft.purpose) {
    case 'TOPUP': {
      const d = draft.data;
      const update = (patch: Partial<TopupDraft>) =>
        onChange({ purpose: 'TOPUP', data: { ...d, ...patch } });
      const updateCh = (idx: number, patch: Partial<TopupChannelDraft>) =>
        update({
          channels: d.channels.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
        });
      const addCh = () =>
        update({
          channels: [
            ...d.channels,
            {
              channel_code: '',
              rail: 'FIAT',
              wire_currency: currency,
              enabled: true,
              min_credit_major: '100.00',
              max_credit_major: '500000.00',
              cooldown_seconds: '0',
            },
          ],
        });
      const removeCh = (idx: number) =>
        update({ channels: d.channels.filter((_, i) => i !== idx) });

      return (
        <div>
          <div className="luka-policy-subcard">
            <div className="luka-policy-subcard-head">
              <h3 className="luka-policy-subcard-title">基础开关与报价时效</h3>
            </div>
            <div className="luka-form-grid luka-form-grid-2">
              <label className="luka-check-row">
                <input
                  type="checkbox"
                  checked={d.enabled}
                  disabled={dis}
                  onChange={(e) => update({ enabled: e.target.checked })}
                />
                <LabelWithTip
                  text="开启本站收银台充值"
                  tip="关闭后，C 端收银台将禁止发起任何新充值订单（遵循 T0-6 未配置即关闭原则）。"
                />
              </label>
              <label>
                <LabelWithTip
                  text="支付报价有效期（秒）"
                  tip="玩家点击充值生成支付单后的有效付款倒计时，默认 900 秒（15 分钟）。超时未付将自动过期。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.quote_ttl_seconds}
                  disabled={dis}
                  onChange={(e) => update({ quote_ttl_seconds: e.target.value })}
                />
              </label>
            </div>
          </div>

          <div className="luka-policy-subcard">
            <div className="luka-policy-subcard-head">
              <h3 className="luka-policy-subcard-title">
                充值通道明细（按正常 {currency} 元输入，保存自动换算底层最小单位）
              </h3>
              {editing && (
                <button type="button" className="luka-btn sm" onClick={addCh}>
                  + 添加充值通道
                </button>
              )}
            </div>
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>
                      <LabelWithTip text="通道编码" tip="唯一通道标识，如 TH_PROMPTPAY、USDT_TRC20、USDT_BEP20。" />
                    </th>
                    <th>
                      <LabelWithTip text="资金轨道" tip="FIAT 为本地法币轨道，CRYPTO_USDT 为 USDT 链上轨道；决定同轨出金水位。" />
                    </th>
                    <th>
                      <LabelWithTip text="实际支付币种" tip="法币轨道填站点币种（如 THB），USDT 轨道固定填 USD。" />
                    </th>
                    <th>
                      <LabelWithTip text={`最低充值 (${symbol}${currency})`} tip="单笔充值入账金额下限，直接填正常金额（如 100.00）。" />
                    </th>
                    <th>
                      <LabelWithTip text={`最高充值 (${symbol}${currency})`} tip="单笔充值入账金额上限，直接填正常金额（如 500000.00）。" />
                    </th>
                    <th>
                      <LabelWithTip text="冷却期 (秒)" tip="充值入账后多少秒计入可同轨出金水位（0 表示立即成熟）。" />
                    </th>
                    <th>启用</th>
                    {editing && <th>操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {d.channels.map((ch, idx) => (
                    <tr key={idx}>
                      <td>
                        <input
                          className="luka-input luka-mono"
                          style={{ minWidth: 130 }}
                          value={ch.channel_code}
                          disabled={dis}
                          placeholder="TH_PROMPTPAY"
                          onChange={(e) => updateCh(idx, { channel_code: e.target.value.toUpperCase() })}
                        />
                      </td>
                      <td>
                        <select
                          className="luka-select"
                          value={ch.rail}
                          disabled={dis}
                          onChange={(e) => {
                            const nextRail = e.target.value as 'FIAT' | 'CRYPTO_USDT';
                            updateCh(idx, {
                              rail: nextRail,
                              wire_currency: nextRail === 'CRYPTO_USDT' ? 'USD' : currency,
                            });
                          }}
                        >
                          <option value="FIAT">FIAT（法币）</option>
                          <option value="CRYPTO_USDT">CRYPTO_USDT</option>
                        </select>
                      </td>
                      <td>
                        <input
                          className="luka-input luka-mono"
                          style={{ width: 76 }}
                          value={ch.wire_currency}
                          disabled={dis}
                          onChange={(e) => updateCh(idx, { wire_currency: e.target.value.toUpperCase() })}
                        />
                      </td>
                      <td>
                        <input
                          className="luka-input luka-mono"
                          style={{ width: 105 }}
                          value={ch.min_credit_major}
                          disabled={dis}
                          onChange={(e) => updateCh(idx, { min_credit_major: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="luka-input luka-mono"
                          style={{ width: 115 }}
                          value={ch.max_credit_major}
                          disabled={dis}
                          onChange={(e) => updateCh(idx, { max_credit_major: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="luka-input luka-mono"
                          style={{ width: 80 }}
                          value={ch.cooldown_seconds}
                          disabled={dis}
                          onChange={(e) => updateCh(idx, { cooldown_seconds: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          checked={ch.enabled}
                          disabled={dis}
                          onChange={(e) => updateCh(idx, { enabled: e.target.checked })}
                        />
                      </td>
                      {editing && (
                        <td>
                          <button
                            type="button"
                            className="luka-btn sm danger-ghost"
                            onClick={() => removeCh(idx)}
                            disabled={d.channels.length <= 1}
                          >
                            删除
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      );
    }

    case 'FIRST_DEPOSIT': {
      const d = draft.data;
      const update = (patch: Partial<FirstDepositDraft>) =>
        onChange({ purpose: 'FIRST_DEPOSIT', data: { ...d, ...patch } });

      return (
        <div>
          <div className="luka-policy-subcard">
            <div className="luka-policy-subcard-head">
              <h3 className="luka-policy-subcard-title">首充解锁门槛（解锁赠金消费 & 藏品折现资格）</h3>
            </div>
            <div className="luka-form-grid luka-form-grid-3">
              <label className="luka-check-row">
                <input
                  type="checkbox"
                  checked={d.enabled}
                  disabled={dis}
                  onChange={(e) => update({ enabled: e.target.checked })}
                />
                <LabelWithTip
                  text="开启首充解锁策略"
                  tip="开启后，新玩家完成一笔达标首充将自动解锁 FREE_LOCKED 赠金并开通藏品折现权限。"
                />
              </label>
              <label>
                <LabelWithTip
                  text={`首充最低达标金额 (${symbol}${currency})`}
                  tip="单笔首充达到该正常本币金额（如 100.00）即触发首充解锁；后端自动按币种小数位转换为整数。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.min_qualifying_major}
                  disabled={dis}
                  onChange={(e) => update({ min_qualifying_major: e.target.value })}
                />
              </label>
              <label className="luka-check-row">
                <input
                  type="checkbox"
                  checked={d.show_top_banner_hint}
                  disabled={dis}
                  onChange={(e) => update({ show_top_banner_hint: e.target.checked })}
                />
                <LabelWithTip
                  text="前台顶栏展示首充礼遇提醒"
                  tip="开启后，未首充玩家在 C 端收银台/大厅顶部会看到首充礼遇引导提示条。"
                />
              </label>
            </div>
          </div>

          <div className="luka-policy-subcard">
            <div className="luka-policy-subcard-head">
              <h3 className="luka-policy-subcard-title">首充加赠与免邮券（可选营销礼遇）</h3>
            </div>
            <div className="luka-form-grid luka-form-grid-3">
              <label className="luka-check-row">
                <input
                  type="checkbox"
                  checked={d.bonus_enabled}
                  disabled={dis}
                  onChange={(e) => update({ bonus_enabled: e.target.checked })}
                />
                <LabelWithTip
                  text="启用首充加赠 / 免邮券"
                  tip="开启后，首充达标时从下方托管预算池扣款发放首充赠金或免邮券（需确保预算池余额充足）。"
                />
              </label>
              <label>
                <LabelWithTip
                  text="首充加赠比例 (%)"
                  tip="按首充金额额外赠送的百分比，支持两位小数（如 10.00 表示加赠 10%，上限 50%），自动转为 bps。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.bonus_percent}
                  disabled={dis}
                  onChange={(e) => update({ bonus_percent: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text={`单人加赠封顶 (${symbol}${currency})`}
                  tip="首充加赠的最高金额封顶（直接填正常金额，如 500.00）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.max_bonus_major}
                  disabled={dis}
                  onChange={(e) => update({ max_bonus_major: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="赠送免邮券张数 (0~3)"
                  tip="首充达标后额外赠送的免邮券数量，范围 0 ~ 3 张。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.bonus_shipping_vouchers}
                  disabled={dis}
                  onChange={(e) => update({ bonus_shipping_vouchers: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="免邮券有效期 (天)"
                  tip="免邮券自发放起的有效天数，范围 1 ~ 365 天。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.shipping_voucher_expire_days}
                  disabled={dis}
                  onChange={(e) => update({ shipping_voucher_expire_days: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="免邮券单张预算保底 (USD)"
                  tip="每张免邮券在营销托管池中预留的美元保底额度（直接填正常美元，如 5.00）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.shipping_voucher_guarantee_usd}
                  disabled={dis}
                  onChange={(e) => update({ shipping_voucher_guarantee_usd: e.target.value })}
                />
              </label>
              <label className="luka-span-full">
                <LabelWithTip
                  text="关联营销托管预算池编码 (escrow_pool_code)"
                  tip="开启加赠/免邮券时必填，对应「营销中心 -> 概览与托管预算池」中的预算池编码。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.escrow_pool_code}
                  disabled={dis}
                  placeholder="例如 TH_WELCOME_POOL"
                  onChange={(e) => update({ escrow_pool_code: e.target.value })}
                />
              </label>
            </div>
          </div>
        </div>
      );
    }

    case 'CASHOUT': {
      const d = draft.data;
      const update = (patch: Partial<CashoutDraft>) =>
        onChange({ purpose: 'CASHOUT', data: { ...d, ...patch } });
      const updateCh = (idx: number, patch: Partial<CashoutChannelDraft>) =>
        update({
          channels: d.channels.map((c, i) => (i === idx ? { ...c, ...patch } : c)),
        });
      const addCh = () =>
        update({
          channels: [
            ...d.channels,
            {
              channel_code: '',
              rail: 'FIAT',
              network: '',
              min_payout_major: '100.00',
              max_payout_major: '0.00',
              enabled: true,
            },
          ],
        });
      const removeCh = (idx: number) =>
        update({ channels: d.channels.filter((_, i) => i !== idx) });

      return (
        <div>
          <div className="luka-policy-subcard">
            <div className="luka-policy-subcard-head">
              <h3 className="luka-policy-subcard-title">
                1. 出金通道配置（按正常 {currency} 元输入，0 表示单笔不限上限）
              </h3>
              {editing && (
                <button type="button" className="luka-btn sm" onClick={addCh}>
                  + 添加出金通道
                </button>
              )}
            </div>
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>
                      <LabelWithTip text="通道编码" tip="如 TH_PROMPTPAY、TH_BANK、USDT_TRC20、USDT_BEP20。" />
                    </th>
                    <th>
                      <LabelWithTip text="资金轨道" tip="出金遵循 T0-3 同轨闭环原则，法币充值对应 FIAT 出金，USDT 充值对应 CRYPTO_USDT 出金。" />
                    </th>
                    <th>
                      <LabelWithTip text="链上网络" tip="仅 CRYPTO_USDT 通道需选择 TRC20 或 BEP20；法币通道保持空。" />
                    </th>
                    <th>
                      <LabelWithTip text={`起提额 (${symbol}${currency})`} tip="单笔折现扣费前最低毛额（直接填正常金额，如 100.00）。" />
                    </th>
                    <th>
                      <LabelWithTip text={`单笔上限 (${symbol}${currency})`} tip="单笔折现上限；填 0 表示不限制单笔上限。" />
                    </th>
                    <th>启用</th>
                    {editing && <th>操作</th>}
                  </tr>
                </thead>
                <tbody>
                  {d.channels.map((ch, idx) => (
                    <tr key={idx}>
                      <td>
                        <input
                          className="luka-input luka-mono"
                          style={{ minWidth: 128 }}
                          value={ch.channel_code}
                          disabled={dis}
                          onChange={(e) => updateCh(idx, { channel_code: e.target.value.toUpperCase() })}
                        />
                      </td>
                      <td>
                        <select
                          className="luka-select"
                          value={ch.rail}
                          disabled={dis}
                          onChange={(e) => {
                            const nextRail = e.target.value as 'FIAT' | 'CRYPTO_USDT';
                            updateCh(idx, {
                              rail: nextRail,
                              network: nextRail === 'CRYPTO_USDT' ? 'TRC20' : '',
                            });
                          }}
                        >
                          <option value="FIAT">FIAT（法币）</option>
                          <option value="CRYPTO_USDT">CRYPTO_USDT</option>
                        </select>
                      </td>
                      <td>
                        {ch.rail === 'CRYPTO_USDT' ? (
                          <select
                            className="luka-select"
                            value={ch.network || 'TRC20'}
                            disabled={dis}
                            onChange={(e) => updateCh(idx, { network: e.target.value as 'TRC20' | 'BEP20' })}
                          >
                            <option value="TRC20">TRC20</option>
                            <option value="BEP20">BEP20</option>
                          </select>
                        ) : (
                          <span className="luka-field-hint">—</span>
                        )}
                      </td>
                      <td>
                        <input
                          className="luka-input luka-mono"
                          style={{ width: 105 }}
                          value={ch.min_payout_major}
                          disabled={dis}
                          onChange={(e) => updateCh(idx, { min_payout_major: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          className="luka-input luka-mono"
                          style={{ width: 105 }}
                          value={ch.max_payout_major}
                          disabled={dis}
                          onChange={(e) => updateCh(idx, { max_payout_major: e.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          checked={ch.enabled}
                          disabled={dis}
                          onChange={(e) => updateCh(idx, { enabled: e.target.checked })}
                        />
                      </td>
                      {editing && (
                        <td>
                          <button
                            type="button"
                            className="luka-btn sm danger-ghost"
                            onClick={() => removeCh(idx)}
                            disabled={d.channels.length <= 1}
                          >
                            删除
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="luka-policy-subcard">
            <div className="luka-policy-subcard-head">
              <h3 className="luka-policy-subcard-title">
                2. 四档审批与风控阈值（全部直接输入正常美元 USD，自动换算 micro_usd）
              </h3>
            </div>
            <div className="luka-form-grid luka-form-grid-3">
              <label>
                <LabelWithTip
                  text="折现报价有效期（秒）"
                  tip="玩家获取折现试算报价后的锁价有效时间（60 ~ 1800 秒），默认 600 秒。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.quote_ttl_seconds}
                  disabled={dis}
                  onChange={(e) => update({ quote_ttl_seconds: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="单次批量折现上限（张）"
                  tip="玩家一次最多勾选多少张藏品合并折现（1 ~ 200 张），默认 50 张。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.max_batch_items}
                  disabled={dis}
                  onChange={(e) => update({ max_batch_items: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="全站单日净流出硬上限 (USD)"
                  tip="全站 24 小时累计出金超过此美元金额后，新折现将自动进入人工审核挂起，防止盗刷掏空金库。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.daily_net_outflow_cap_usd}
                  disabled={dis}
                  onChange={(e) => update({ daily_net_outflow_cap_usd: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="自动秒付 · 单笔上限 (USD)"
                  tip="折现金额 ≤ 此美元且未触及 24h 上限时，无需人工审批直接秒付（如 100.00）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.auto_single_max_usd}
                  disabled={dis}
                  onChange={(e) => update({ auto_single_max_usd: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="自动秒付 · 24h 单人上限 (USD)"
                  tip="同一玩家 24 小时内自动秒付累计美元上限，必须 ≥ 单笔上限（如 300.00）。超出后进入人工单签。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.auto_24h_user_max_usd}
                  disabled={dis}
                  onChange={(e) => update({ auto_24h_user_max_usd: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="自动秒付 · 24h 单收款账户上限 (USD)"
                  tip="同一收款银行卡/USDT 地址 24 小时内自动秒付累计美元上限，防止多号归集套现。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.auto_24h_dest_max_usd}
                  disabled={dis}
                  onChange={(e) => update({ auto_24h_dest_max_usd: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="2/2 异员双签 · 单笔起点 (USD)"
                  tip="单笔金额 ≥ 此美元强制要求两位不同管理员先后签核放款，必须大于自动秒付单笔上限（如 1000.00）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.cosign_single_min_usd}
                  disabled={dis}
                  onChange={(e) => update({ cosign_single_min_usd: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="2/2 异员双签 · 24h 单人起点 (USD)"
                  tip="同一玩家 24 小时累计出金达到此美元即升级为 2/2 双人双签（如 2000.00）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.cosign_24h_user_min_usd}
                  disabled={dis}
                  onChange={(e) => update({ cosign_24h_user_min_usd: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="2/2 异员双签 · 24h 单账户起点 (USD)"
                  tip="同一收款账户 24 小时累计出金达到此美元即升级为 2/2 双人双签（如 2000.00）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.cosign_24h_dest_min_usd}
                  disabled={dis}
                  onChange={(e) => update({ cosign_24h_dest_min_usd: e.target.value })}
                />
              </label>
            </div>
          </div>
        </div>
      );
    }

    case 'PACK_MARGIN': {
      const d = draft.data;
      const update = (patch: Partial<PackMarginDraft>) =>
        onChange({ purpose: 'PACK_MARGIN', data: { ...d, ...patch } });

      return (
        <div className="luka-policy-subcard">
          <div className="luka-policy-subcard-head">
            <h3 className="luka-policy-subcard-title">
              卡包精算毛利与履约参数（百分比支持 1 位小数，如 5.5 表示 5.5%）
            </h3>
          </div>
          <div className="luka-form-grid luka-form-grid-3">
            <label>
              <LabelWithTip
                text="最高充值通道费率 (%)"
                tip="用于精算编译时预扣的最高支付通道手续费比例（0% ~ 20%，推荐 3.0%），后端自动换算千分比。"
              />
              <input
                className="luka-input luka-mono"
                value={d.max_deposit_fee_percent}
                disabled={dis}
                onChange={(e) => update({ max_deposit_fee_percent: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text={`单笔固定通道附加费 (${symbol}${currency})`}
                tip="每笔充值的固定渠道附加费（正常金额，多数渠道填 0.00）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.max_deposit_fee_fixed_major}
                disabled={dis}
                onChange={(e) => update({ max_deposit_fee_fixed_major: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text="营销返利信封 (%)"
                tip="为邀请返佣、周签、优惠券等营销成本预留的毛利缓冲比例（0% ~ 20%，推荐 2.4%）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.rebate_envelope_percent}
                disabled={dis}
                onChange={(e) => update({ rebate_envelope_percent: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text="最低目标毛利硬地板 (%)"
                tip="T0-5 内核强制红线：任何卡包编译发布时净毛利率不得低于此值（硬底线 ≥ 5.5%，上限 50%）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.min_target_margin_percent}
                disabled={dis}
                onChange={(e) => update({ min_target_margin_percent: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text="藏品折现比例上限 (%)"
                tip="玩家将藏品折现为现金时按 FMV 折算的比例上限（50% ~ 100%，推荐 90.0%）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.cashout_rate_percent}
                disabled={dis}
                onChange={(e) => update({ cashout_rate_percent: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text="藏品卖回余额比例上限 (%)"
                tip="玩家将藏品卖回平台换取余额时按 FMV 折算的比例上限（50% ~ 100%，推荐 93.0%）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.sellback_rate_percent}
                disabled={dis}
                onChange={(e) => update({ sellback_rate_percent: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text="藏品申请发货期限（天）"
                tip="玩家抽中藏品后在藏品库中免费保留并可发起实体发货的天数窗口（1 ~ 30 天，默认 7 天）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.ship_deadline_days}
                disabled={dis}
                onChange={(e) => update({ ship_deadline_days: e.target.value })}
              />
            </label>
          </div>
        </div>
      );
    }

    case 'ANTI_ABUSE': {
      const d = draft.data;
      const update = (patch: Partial<AntiAbuseDraft>) =>
        onChange({ purpose: 'ANTI_ABUSE', data: { ...d, ...patch } });

      return (
        <div>
          <div className="luka-policy-subcard">
            <div className="luka-policy-subcard-head">
              <h3 className="luka-policy-subcard-title">1. 写前手机强验门禁与 OTP 频控</h3>
            </div>
            <div className="luka-form-grid luka-form-grid-3">
              <label className="luka-check-row">
                <input
                  type="checkbox"
                  checked={d.phone_verify_gate_enabled}
                  disabled={dis}
                  onChange={(e) => update({ phone_verify_gate_enabled: e.target.checked })}
                />
                <LabelWithTip
                  text="开启写操作前强制手机验证"
                  tip="开启后，未绑定唯一手机号的账号将被禁止领券、兑换口令、充值、开包、折现和发货（Luka 级防羊毛）。"
                />
              </label>
              <label>
                <LabelWithTip
                  text="手机 OTP 发送通道"
                  tip="选择发送验证码的外部通道：WhatsApp OTP 或传统短信 SMS OTP。"
                />
                <select
                  className="luka-select"
                  value={d.phone_otp_channel}
                  disabled={dis}
                  onChange={(e) =>
                    update({ phone_otp_channel: e.target.value as 'WHATSAPP_OTP' | 'PHONE_SMS_OTP' })
                  }
                >
                  <option value="WHATSAPP_OTP">WHATSAPP_OTP（推荐）</option>
                  <option value="PHONE_SMS_OTP">PHONE_SMS_OTP（短信）</option>
                </select>
              </label>
              <label>
                <LabelWithTip
                  text="允许的国际区号（逗号分隔）"
                  tip="仅允许白名单国家区号绑定，如泰国站填 +66，多国可填 +66, +60。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.allowed_calling_codes}
                  disabled={dis}
                  onChange={(e) => update({ allowed_calling_codes: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="绑卡/改卡二次复验窗口（分钟）"
                  tip="玩家新增或修改收款账户时，必须在此分钟内完成过手机验证，否则强制重新验码（默认 30 分钟）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.phone_reauth_payout_minutes}
                  disabled={dis}
                  onChange={(e) => update({ phone_reauth_payout_minutes: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="OTP 发送冷却间隔（秒）"
                  tip="同一账号两次发送手机验证码的最短冷却时间（5 ~ 3600 秒，默认 60 秒）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.phone_cooldown_sec}
                  disabled={dis}
                  onChange={(e) => update({ phone_cooldown_sec: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="单账号 / 单手机号每日上限"
                  tip="防止短信轰炸刷费：左侧为单账号每日发送次数上限，右侧为单手机号每日接收次数上限。"
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="luka-input luka-mono"
                    value={d.phone_daily_user_cap}
                    disabled={dis}
                    placeholder="账号上限"
                    onChange={(e) => update({ phone_daily_user_cap: e.target.value })}
                  />
                  <input
                    className="luka-input luka-mono"
                    value={d.phone_daily_target_cap}
                    disabled={dis}
                    placeholder="号码上限"
                    onChange={(e) => update({ phone_daily_target_cap: e.target.value })}
                  />
                </div>
              </label>
            </div>
          </div>

          <div className="luka-policy-subcard">
            <div className="luka-policy-subcard-head">
              <h3 className="luka-policy-subcard-title">2. 一次性邮箱拦截与女巫多号聚类阈值</h3>
            </div>
            <div className="luka-form-grid luka-form-grid-3">
              <label className="luka-check-row">
                <input
                  type="checkbox"
                  checked={d.block_disposable_email}
                  disabled={dis}
                  onChange={(e) => update({ block_disposable_email: e.target.checked })}
                />
                <LabelWithTip
                  text="拦截内置一次性临时邮箱"
                  tip="注册/登录时自动拦截 mailinator、guerrillamail 等高危临时邮箱域名。"
                />
              </label>
              <label className="luka-check-row">
                <input
                  type="checkbox"
                  checked={d.sybil_auto_restrict_enabled}
                  disabled={dis}
                  onChange={(e) => update({ sybil_auto_restrict_enabled: e.target.checked })}
                />
                <LabelWithTip
                  text="拥挤设备自动留主限小"
                  tip="女巫聚类扫描发现同设备多号时，自动保留最早主号并限制其余小号参与营销补贴活动。"
                />
              </label>
              <label>
                <LabelWithTip
                  text="女巫标红评分阈值 (10~500)"
                  tip="综合风险分达到此阈值将标红进入「防羊毛与反作弊中心」待人工复核队列（默认 40）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.sybil_flag_threshold}
                  disabled={dis}
                  onChange={(e) => update({ sybil_flag_threshold: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="同设备聚集账号上限"
                  tip="同一设备指纹登录超过该数量账号触发高危加分（默认 5）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.sybil_device_crowd_limit}
                  disabled={dis}
                  onChange={(e) => update({ sybil_device_crowd_limit: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="同设备邀请账号上限"
                  tip="同一设备下发生超过该数量的邀请关系将判定疑似自邀刷佣（默认 3）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.sybil_device_referral_limit}
                  disabled={dis}
                  onChange={(e) => update({ sybil_device_referral_limit: e.target.value })}
                />
              </label>
              <label>
                <LabelWithTip
                  text="单账号切换设备上限"
                  tip="单一账号频繁更换超过该数量设备触发群控风险加分（默认 5）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.sybil_many_devices_limit}
                  disabled={dis}
                  onChange={(e) => update({ sybil_many_devices_limit: e.target.value })}
                />
              </label>
              <label className="luka-span-full">
                <LabelWithTip
                  text="额外自定义黑名单邮箱域名（逗号分隔，可留空）"
                  tip="除系统内置临时邮箱库外，可追加自定义禁止注册的域名（如 badmail.xyz, temp.org）。"
                />
                <input
                  className="luka-input luka-mono"
                  value={d.blocked_email_domains}
                  disabled={dis}
                  placeholder="可留空，多个域名用逗号分隔"
                  onChange={(e) => update({ blocked_email_domains: e.target.value })}
                />
              </label>
            </div>
          </div>
        </div>
      );
    }

    case 'SHIPPING': {
      const d = draft.data;
      const update = (patch: Partial<ShippingPolicyDraft>) =>
        onChange({ purpose: 'SHIPPING', data: { ...d, ...patch } });

      return (
        <div className="luka-policy-subcard">
          <div className="luka-policy-subcard-head">
            <h3 className="luka-policy-subcard-title">
              发货总控参数（邮编运区费率请在左侧「履约与采购 → 邮编运区与运费」配置）
            </h3>
          </div>
          <div className="luka-form-grid luka-form-grid-2">
            <label className="luka-check-row">
              <input
                type="checkbox"
                checked={d.enabled}
                disabled={dis}
                onChange={(e) => update({ enabled: e.target.checked })}
              />
              <LabelWithTip
                text="开放本站实体发货申请"
                tip="关闭后，C 端藏品库将暂停提交新的实体发货包裹申请（已发货单据不受影响）。"
              />
            </label>
            <label>
              <LabelWithTip
                text="运费支付报价有效期（秒）"
                tip="玩家试算运费后锁定报价与支付单的有效倒计时，默认 900 秒。"
              />
              <input
                className="luka-input luka-mono"
                value={d.quote_ttl_seconds}
                disabled={dis}
                onChange={(e) => update({ quote_ttl_seconds: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text="单包裹最大件数"
                tip="单个实体包裹一次允许合单申请发货的藏品件数上限（1 ~ 200）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.max_items_per_parcel}
                disabled={dis}
                onChange={(e) => update({ max_items_per_parcel: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text="单包裹最多使用免邮券（张）"
                tip="每次发起发货最多允许核销的免邮券数量（默认 1 张）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.max_vouchers_per_parcel}
                disabled={dis}
                onChange={(e) => update({ max_vouchers_per_parcel: e.target.value })}
              />
            </label>
            <label className="luka-span-full">
              <LabelWithTip
                text="运营备注（可选）"
                tip="用于记录本次发货策略调整原因或节假日物流停发说明，写入不可变历史版本。"
              />
              <input
                className="luka-input"
                value={d.note}
                disabled={dis}
                placeholder="例如：泰国泼水节期间顺延 2 日出库"
                onChange={(e) => update({ note: e.target.value })}
              />
            </label>
          </div>
        </div>
      );
    }

    case 'WRITEOFF': {
      const d = draft.data;
      const update = (patch: Partial<WriteoffPolicyDraft>) =>
        onChange({ purpose: 'WRITEOFF', data: { ...d, ...patch } });

      return (
        <div className="luka-policy-subcard">
          <div className="luka-policy-subcard-head">
            <h3 className="luka-policy-subcard-title">缺货赔付与异常单核销策略</h3>
          </div>
          <div className="luka-form-grid luka-form-grid-2">
            <label className="luka-check-row">
              <input
                type="checkbox"
                checked={d.enabled}
                disabled={dis}
                onChange={(e) => update({ enabled: e.target.checked })}
              />
              <LabelWithTip
                text="启用缺货赔付 / 核销流程"
                tip="开启后，当期货卡采购缺货时允许按策略生成赔付或退款核销单。"
              />
            </label>
            <label>
              <LabelWithTip
                text="缺货赔付倍率 (%)"
                tip="按藏品 FMV 赔付给玩家的比例（如 110.0 表示 110% FMV 赔付，自动换算千分比）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.shortage_comp_rate_percent}
                disabled={dis}
                onChange={(e) => update({ shortage_comp_rate_percent: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text="人工复核门槛 (USD)"
                tip="单笔核销/缺货赔付金额超过该美元金额时需人工审批确认（正常美元输入，如 200.00）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.manual_review_threshold_usd}
                disabled={dis}
                onChange={(e) => update({ manual_review_threshold_usd: e.target.value })}
              />
            </label>
            <label>
              <LabelWithTip
                text="单日核销总额上限 (USD)"
                tip="单站点每日允许核销赔付的最高美元总额（正常美元输入，如 5000.00）。"
              />
              <input
                className="luka-input luka-mono"
                value={d.daily_writeoff_cap_usd}
                disabled={dis}
                onChange={(e) => update({ daily_writeoff_cap_usd: e.target.value })}
              />
            </label>
            <label className="luka-span-full">
              <LabelWithTip
                text="核销策略备注（可选）"
                tip="记录本次调整原因，便于审计回溯。"
              />
              <input
                className="luka-input"
                value={d.note}
                disabled={dis}
                placeholder="例如：常规缺货 110% FMV 现金赔付"
                onChange={(e) => update({ note: e.target.value })}
              />
            </label>
          </div>
        </div>
      );
    }
  }
}
