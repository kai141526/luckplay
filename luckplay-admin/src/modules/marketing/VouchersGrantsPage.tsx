import { useCallback, useEffect, useState } from 'react';
import { hasPerm, type Operator, type Site } from '../../app/api';
import {
  formatBpsPercent,
  formatMicroUSD,
  formatMinorUnits,
  marketingAdminApi,
  voucherStatusLabel,
  voucherTypeLabel,
  type AdminGrantDTO,
  type AdminUserVoucherDTO,
  type EscrowPoolDTO,
  type TargetUserRowDTO,
  type VoucherTemplateDTO,
} from './marketingApi';
import { ConfirmActionModal, MarketingGuideModal, type PendingConfirmAction } from './MarketingModals';

interface Props {
  operator: Operator;
  perms: string[];
  sites: Site[];
  activeSite: string;
}

export function VouchersGrantsPage({ operator, perms, sites, activeSite }: Props) {
  const canTemplateWrite = hasPerm(operator, perms, 'marketing:voucher:write');
  const canVoucherVoid = hasPerm(operator, perms, 'marketing:voucher:void');
  const canGrantMake = hasPerm(operator, perms, 'marketing:grant:make');
  const canGrantApprove = hasPerm(operator, perms, 'marketing:grant:approve');

  const siteInfo = sites.find((s) => s.site_code === activeSite) ?? null;
  const decimals = siteInfo?.display_decimals ?? 2;
  const symbol = siteInfo?.display_symbol ?? '';

  const [subTab, setSubTab] = useState<'templates' | 'vouchers' | 'direct'>('templates');
  const [templates, setTemplates] = useState<VoucherTemplateDTO[]>([]);
  const [userVouchers, setUserVouchers] = useState<AdminUserVoucherDTO[]>([]);
  const [adminGrants, setAdminGrants] = useState<AdminGrantDTO[]>([]);
  const [pools, setPools] = useState<EscrowPoolDTO[]>([]);
  const [toast, setToast] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<PendingConfirmAction | null>(null);

  // Modal: Create/Edit Voucher Template (aligns strictly with backend UpsertVoucherTemplateRequest: name, voucher_type, etc.)
  const [tplModalOpen, setTplModalOpen] = useState(false);
  const [tplId, setTplId] = useState<string | undefined>(undefined);
  const [tplType, setTplType] = useState<'SHIPPING_1BOX_FREE' | 'TOPUP_BONUS'>('SHIPPING_1BOX_FREE');
  const [tplName, setTplName] = useState('');
  const [tplMinTopup, setTplMinTopup] = useState('10000');
  const [tplBonusBps, setTplBonusBps] = useState('1000');
  const [tplMaxBonus, setTplMaxBonus] = useState('30000');
  const [tplMaxDiscount, setTplMaxDiscount] = useState('0');
  const [tplExpireDays, setTplExpireDays] = useState('30');
  const [tplGuaranteeUsd, setTplGuaranteeUsd] = useState('5');
  const [tplPool, setTplPool] = useState('');
  const [tplStatus, setTplStatus] = useState<'DRAFT' | 'ACTIVE' | 'PAUSED'>('ACTIVE');

  // Modal: Create 2/2 Admin Grant (Targeted Voucher OR Direct Credit)
  const [grantModalMode, setGrantModalMode] = useState<'VOUCHER' | 'DIRECT_CREDIT' | null>(null);
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<TargetUserRowDTO[]>([]);
  const [selectedUser, setSelectedUser] = useState<TargetUserRowDTO | null>(null);
  const [ticketNo, setTicketNo] = useState('');
  const [grantTemplateId, setGrantTemplateId] = useState('');
  const [grantAmountMinor, setGrantAmountMinor] = useState('5000');
  const [grantPool, setGrantPool] = useState('');
  const [grantReason, setGrantReason] = useState('');

  const loadAll = useCallback(async () => {
    if (!activeSite) return;
    try {
      const [tRes, vRes, gRes, pRes] = await Promise.all([
        marketingAdminApi.listVoucherTemplates(activeSite),
        marketingAdminApi.listUserVouchers(activeSite),
        marketingAdminApi.listAdminGrants(activeSite),
        marketingAdminApi.listPools(activeSite),
      ]);
      setTemplates(tRes.items ?? []);
      setUserVouchers(vRes.items ?? []);
      setAdminGrants(gRes.items ?? []);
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

  function openNewTemplate() {
    setTplId(undefined);
    setTplType('SHIPPING_1BOX_FREE');
    setTplName('1 箱免运费券');
    setTplMinTopup('10000');
    setTplBonusBps('1000');
    setTplMaxBonus('30000');
    setTplMaxDiscount('0');
    setTplExpireDays('30');
    setTplGuaranteeUsd('5');
    setTplPool(pools[0]?.pool_code ?? '');
    setTplStatus('ACTIVE');
    setTplModalOpen(true);
  }

  function openEditTemplate(tpl: VoucherTemplateDTO) {
    setTplId(tpl.id);
    setTplType(tpl.voucher_type === 'TOPUP_BONUS' ? 'TOPUP_BONUS' : 'SHIPPING_1BOX_FREE');
    setTplName(tpl.name);
    setTplMinTopup(String(tpl.benefit_spec_json?.min_topup_minor ?? 10000));
    setTplBonusBps(String(tpl.benefit_spec_json?.bonus_bps ?? 1000));
    setTplMaxBonus(String(tpl.benefit_spec_json?.max_bonus_minor ?? 30000));
    setTplMaxDiscount(String(tpl.benefit_spec_json?.max_discount_minor ?? 0));
    setTplExpireDays(String(tpl.default_expire_days));
    setTplGuaranteeUsd(String((tpl.guarantee_micro_usd / 1_000_000).toFixed(2)));
    setTplPool(tpl.escrow_pool_code);
    setTplStatus((tpl.status === 'PAUSED' || tpl.status === 'DRAFT' ? tpl.status : 'ACTIVE') as 'DRAFT' | 'ACTIVE' | 'PAUSED');
    setTplModalOpen(true);
  }

  function submitTemplate() {
    if (!tplPool) {
      setToast({ kind: 'err', text: '请选择绑定托管预算池。' });
      return;
    }
    const guaranteeMicro = Math.round(Number(tplGuaranteeUsd) * 1_000_000);
    if (!Number.isFinite(guaranteeMicro) || guaranteeMicro <= 0) {
      setToast({ kind: 'err', text: '单张预留预算封顶必须大于 0。' });
      return;
    }
    const spec =
      tplType === 'SHIPPING_1BOX_FREE'
        ? { waive_boxes: 1, max_discount_minor: Math.max(0, Number(tplMaxDiscount) || 0) }
        : {
            min_topup_minor: Number(tplMinTopup) || 0,
            bonus_bps: Number(tplBonusBps) || 0,
            max_bonus_minor: Number(tplMaxBonus) || 0,
          };

    if (!tplName.trim()) {
      setToast({ kind: 'err', text: '请填写卡券模板名称。' });
      return;
    }
    setConfirmAction({
      title: tplId ? '二次确认：保存卡券模板修改' : '二次确认：创建卡券模板',
      description: '模板仅影响后续新发出的卡券，不影响已发放卡券的权益快照。',
      summary: [
        { label: '模板名称', value: tplName.trim() },
        { label: '卡券类型', value: voucherTypeLabel(tplType) },
        { label: '默认有效期', value: `${tplExpireDays} 天` },
        { label: '单张预留封顶', value: formatMicroUSD(guaranteeMicro) },
        { label: '绑定预算池', value: tplPool },
      ],
      confirmLabel: '确认保存模板',
      onConfirm: async () => {
        await marketingAdminApi.upsertVoucherTemplate({
          ...(tplId ? { id: tplId } : {}),
          site_code: activeSite,
          name: tplName.trim(),
          voucher_type: tplType,
          benefit_spec_json: spec,
          default_expire_days: Number(tplExpireDays) || 30,
          guarantee_micro_usd: guaranteeMicro,
          escrow_pool_code: tplPool,
          status: tplStatus,
        });
        setTplModalOpen(false);
        setToast({ kind: 'ok', text: `卡券模板「${tplName.trim()}」已保存。` });
        await loadAll();
      },
    });
  }

  function openGrantModal(mode: 'VOUCHER' | 'DIRECT_CREDIT') {
    setGrantModalMode(mode);
    setSearchQ('');
    setSearchResults([]);
    setSelectedUser(null);
    setTicketNo(`${mode === 'VOUCHER' ? 'VCH' : 'CRD'}-${Date.now().toString().slice(-6)}`);
    const activeTpls = templates.filter((t) => t.status === 'ACTIVE');
    setGrantTemplateId(activeTpls[0]?.id ?? '');
    setGrantAmountMinor('5000');
    setGrantPool(pools[0]?.pool_code ?? '');
    setGrantReason('');
  }

  async function runUserSearch() {
    if (searchQ.trim().length < 2) return;
    try {
      const res = await marketingAdminApi.searchUsers(activeSite, searchQ.trim());
      setSearchResults(res.items ?? []);
    } catch (err) {
      setToast({ kind: 'err', text: `搜索失败：${err instanceof Error ? err.message : String(err)}` });
    }
  }

  function submitAdminGrant() {
    if (!grantModalMode || !selectedUser) {
      setToast({ kind: 'err', text: '请先搜索并点选目标玩家编号。' });
      return;
    }
    if (selectedUser.is_frozen) {
      setToast({ kind: 'err', text: '冻结账号不可发起营销发放。' });
      return;
    }
    if (!grantReason.trim()) {
      setToast({ kind: 'err', text: '请填写发放原因。' });
      return;
    }
    const chosenTpl = templates.find((t) => t.id === grantTemplateId);
    if (grantModalMode === 'VOUCHER' && !chosenTpl) {
      setToast({ kind: 'err', text: '请选择已启用的卡券模板。' });
      return;
    }

    setConfirmAction({
      title: grantModalMode === 'VOUCHER' ? '二次确认：发起定向发券工单（1/2 签）' : '二次确认：发起后台直发赠金工单（1/2 签）',
      description: '本步骤为第 1 签发起，需另一名审核人员复核通过后才会实际发券/入账。',
      summary: [
        { label: '工单号', value: ticketNo.trim().toUpperCase() },
        { label: '目标玩家编号', value: selectedUser.public_uid },
        grantModalMode === 'VOUCHER'
          ? { label: '发放模板', value: `${chosenTpl?.name ?? ''} (${voucherTypeLabel(chosenTpl?.voucher_type ?? '')})` }
          : { label: '直发赠金', value: formatMinorUnits(Number(grantAmountMinor), decimals, symbol) },
        { label: '绑定预算池', value: grantModalMode === 'VOUCHER' ? chosenTpl?.escrow_pool_code ?? grantPool : grantPool },
        { label: '发放原因', value: grantReason.trim() },
      ],
      confirmLabel: '确认发起工单',
      onConfirm: async () => {
        await marketingAdminApi.createAdminGrant(
          grantModalMode === 'VOUCHER'
            ? {
                site_code: activeSite,
                ticket_no: ticketNo.trim().toUpperCase(),
                grant_type: 'VOUCHER',
                target_user_id: selectedUser.user_id,
                template_id: chosenTpl?.id,
                escrow_pool_code: chosenTpl?.escrow_pool_code,
                reason: grantReason.trim(),
              }
            : {
                site_code: activeSite,
                ticket_no: ticketNo.trim().toUpperCase(),
                grant_type: 'DIRECT_CREDIT',
                target_user_id: selectedUser.user_id,
                amount_minor: Number(grantAmountMinor),
                escrow_pool_code: grantPool,
                reason: grantReason.trim(),
              },
        );
        setGrantModalMode(null);
        setToast({ kind: 'ok', text: `双签工单 ${ticketNo.trim().toUpperCase()} 已发起，等待另一人复核。` });
        await loadAll();
      },
    });
  }

  const voucherGrants = adminGrants.filter((g) => g.grant_type === 'VOUCHER');
  const directGrants = adminGrants.filter((g) => g.grant_type === 'DIRECT_CREDIT');

  return (
    <div>
      <div className="luka-page-head">
        <div>
          <h1>卡券与定向直发（{activeSite}）</h1>
          <p>管理「1 箱免运费券 / 充值加赠券」模板、双签定向发券、可用券作废及客服补偿直发赠金。</p>
        </div>
        <div className="luka-actions-row">
          <button type="button" className="luka-btn" onClick={() => setGuideOpen(true)}>
            活动配置说明
          </button>
          {subTab === 'templates' && canTemplateWrite && (
            <button type="button" className="luka-btn primary" onClick={openNewTemplate}>
              + 新建卡券模板
            </button>
          )}
          {subTab === 'vouchers' && canGrantMake && (
            <button type="button" className="luka-btn primary" onClick={() => openGrantModal('VOUCHER')}>
              + 发起定向发券
            </button>
          )}
          {subTab === 'direct' && canGrantMake && (
            <button type="button" className="luka-btn primary" onClick={() => openGrantModal('DIRECT_CREDIT')}>
              + 发起直发赠金
            </button>
          )}
        </div>
      </div>

      {toast && <div className={`luka-toast ${toast.kind === 'ok' ? 'is-ok' : 'is-err'}`}>{toast.text}</div>}

      <div className="luka-tab-bar">
        <button type="button" className={`luka-tab-btn${subTab === 'templates' ? ' active' : ''}`} onClick={() => setSubTab('templates')}>
          卡券模板库（{templates.length}）
        </button>
        <button type="button" className={`luka-tab-btn${subTab === 'vouchers' ? ' active' : ''}`} onClick={() => setSubTab('vouchers')}>
          定向发券与玩家券包（{userVouchers.length}）
        </button>
        <button type="button" className={`luka-tab-btn${subTab === 'direct' ? ' active' : ''}`} onClick={() => setSubTab('direct')}>
          后台直发赠金（{directGrants.length}）
        </button>
      </div>

      {subTab === 'templates' && (
        <section className="luka-card">
          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>模板名称 / 编码</th>
                  <th>卡券类型</th>
                  <th>核心规则</th>
                  <th>默认有效期</th>
                  <th>单张预留封顶</th>
                  <th>预算池</th>
                  <th>状态</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {templates.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="luka-empty">
                      暂无卡券模板。
                    </td>
                  </tr>
                ) : (
                  templates.map((tpl) => (
                    <tr key={tpl.id}>
                      <td>
                        <strong>{tpl.name}</strong>
                        <div className="luka-field-hint luka-mono">{tpl.template_code}</div>
                      </td>
                      <td>
                        <span className="l-badge blue">{voucherTypeLabel(tpl.voucher_type)}</span>
                      </td>
                      <td style={{ fontSize: 12.5 }}>
                        {tpl.voucher_type === 'SHIPPING_1BOX_FREE'
                          ? `免 1 卡箱基础运费${tpl.benefit_spec_json?.max_discount_minor ? `（封顶 ${formatMinorUnits(tpl.benefit_spec_json.max_discount_minor, decimals, symbol)}）` : '（不封顶）'}`
                          : `满 ${formatMinorUnits(tpl.benefit_spec_json?.min_topup_minor ?? 0, decimals, symbol)} 赠 ${formatBpsPercent(tpl.benefit_spec_json?.bonus_bps ?? 0)}，封顶 ${formatMinorUnits(tpl.benefit_spec_json?.max_bonus_minor ?? 0, decimals, symbol)}`}
                      </td>
                      <td>{tpl.default_expire_days} 天</td>
                      <td className="luka-num-nowrap">{formatMicroUSD(tpl.guarantee_micro_usd)}</td>
                      <td className="luka-mono">{tpl.escrow_pool_code}</td>
                      <td>
                        <span className={`l-badge ${tpl.status === 'ACTIVE' ? 'green' : 'gray'}`}>
                          {tpl.status === 'ACTIVE' ? '已启用' : tpl.status}
                        </span>
                      </td>
                      <td>
                        {canTemplateWrite ? (
                          <button type="button" className="luka-btn sm" onClick={() => openEditTemplate(tpl)}>
                            编辑
                          </button>
                        ) : (
                          <span className="luka-field-hint">只读</span>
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

      {subTab === 'vouchers' && (
        <>
          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">定向发券双签工单（{voucherGrants.length}）</h2>
            </div>
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>工单号</th>
                    <th>玩家编号</th>
                    <th>预留封顶</th>
                    <th>预算池</th>
                    <th>原因</th>
                    <th>状态</th>
                    <th>复核操作</th>
                  </tr>
                </thead>
                <tbody>
                  {voucherGrants.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="luka-empty">
                        暂无定向发券工单。
                      </td>
                    </tr>
                  ) : (
                    voucherGrants.map((g) => {
                      const isSelf = g.maker_operator_id === operator.id;
                      return (
                        <tr key={g.id}>
                          <td className="luka-mono">{g.ticket_no}</td>
                          <td className="luka-mono">
                            <strong>{g.target_public_uid}</strong>
                          </td>
                          <td className="luka-num-nowrap">{formatMicroUSD(g.guarantee_micro_usd)}</td>
                          <td className="luka-mono">{g.escrow_pool_code}</td>
                          <td>{g.reason}</td>
                          <td>
                            <span className={`l-badge ${g.status === 'EXECUTED' ? 'green' : g.status === 'PENDING_APPROVAL' ? 'amber' : 'gray'}`}>
                              {g.status === 'PENDING_APPROVAL' ? '待复核' : g.status === 'EXECUTED' ? '已发放' : g.status}
                            </span>
                          </td>
                          <td className="luka-actions-row">
                            {g.status === 'PENDING_APPROVAL' && canGrantApprove ? (
                              <>
                                <button
                                  type="button"
                                  className="luka-btn sm primary"
                                  disabled={isSelf}
                                  onClick={() =>
                                    setConfirmAction({
                                      title: '二次确认：复核通过定向发券',
                                      description: '复核通过后将立即向目标玩家发放卡券并锁定托管池预留预算。',
                                      summary: [
                                        { label: '工单号', value: g.ticket_no },
                                        { label: '玩家编号', value: g.target_public_uid },
                                        { label: '预算池', value: g.escrow_pool_code },
                                      ],
                                      confirmLabel: '确认发券',
                                      onConfirm: async () => {
                                        await marketingAdminApi.approveAdminGrant(g.id);
                                        setToast({ kind: 'ok', text: `定向发券工单 ${g.ticket_no} 已复核发放。` });
                                        await loadAll();
                                      },
                                    })
                                  }
                                >
                                  {isSelf ? '待他人复核' : '复核通过'}
                                </button>
                                <button
                                  type="button"
                                  className="luka-btn sm"
                                  onClick={() =>
                                    setConfirmAction({
                                      title: '二次确认：驳回定向发券工单',
                                      description: '驳回后工单作废，不发券不扣预算。',
                                      summary: [{ label: '工单号', value: g.ticket_no }],
                                      confirmLabel: '确认驳回',
                                      danger: true,
                                      onConfirm: async () => {
                                        await marketingAdminApi.rejectAdminGrant(g.id, '审核驳回');
                                        setToast({ kind: 'ok', text: `工单 ${g.ticket_no} 已驳回。` });
                                        await loadAll();
                                      },
                                    })
                                  }
                                >
                                  驳回
                                </button>
                              </>
                            ) : (
                              <span className="luka-field-hint">—</span>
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

          <section className="luka-card">
            <div className="luka-card-head">
              <h2 className="luka-card-title">已发放玩家卡券（最近 {userVouchers.length} 张）</h2>
            </div>
            <div className="luka-table-wrap">
              <table className="luka-table">
                <thead>
                  <tr>
                    <th>券号</th>
                    <th>卡券名称</th>
                    <th>类型</th>
                    <th>预留预算</th>
                    <th>有效期至</th>
                    <th>状态</th>
                    <th>操作</th>
                  </tr>
                </thead>
                <tbody>
                  {userVouchers.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="luka-empty">
                        暂无已发放玩家卡券。
                      </td>
                    </tr>
                  ) : (
                    userVouchers.map((v) => {
                      const st = voucherStatusLabel(v.status);
                      return (
                        <tr key={v.id}>
                          <td className="luka-mono">{v.voucher_no}</td>
                          <td>{v.title}</td>
                          <td>{voucherTypeLabel(v.voucher_type)}</td>
                          <td className="luka-num-nowrap">{formatMicroUSD(v.guarantee_micro_usd)}</td>
                          <td>{new Date(v.expires_at).toLocaleString()}</td>
                          <td>
                            <span className={`l-badge ${st.tone}`}>{st.text}</span>
                          </td>
                          <td>
                            {v.status === 'AVAILABLE' && canVoucherVoid ? (
                              <button
                                type="button"
                                className="luka-btn sm"
                                onClick={() =>
                                  setConfirmAction({
                                    title: '二次确认：作废玩家可用卡券',
                                    description: '作废后玩家将无法使用本券，对应托管预算池预留额度将自动释放回可用余额。',
                                    summary: [
                                      { label: '券号', value: v.voucher_no },
                                      { label: '卡券名称', value: v.title },
                                      { label: '释放预留', value: formatMicroUSD(v.guarantee_micro_usd) },
                                    ],
                                    confirmLabel: '确认作废',
                                    danger: true,
                                    onConfirm: async () => {
                                      await marketingAdminApi.voidVoucher(v.id, '运营后台作废');
                                      setToast({ kind: 'ok', text: `卡券 ${v.voucher_no} 已作废并释放预算预留。` });
                                      await loadAll();
                                    },
                                  })
                                }
                              >
                                作废
                              </button>
                            ) : (
                              <span className="luka-field-hint">—</span>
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
        </>
      )}

      {subTab === 'direct' && (
        <section className="luka-card">
          <div className="luka-card-head">
            <h2 className="luka-card-title">后台直发赠金双签工单（{directGrants.length}）</h2>
          </div>
          <div className="luka-table-wrap">
            <table className="luka-table">
              <thead>
                <tr>
                  <th>工单号</th>
                  <th>玩家编号</th>
                  <th>赠金金额</th>
                  <th>预算池</th>
                  <th>发放原因</th>
                  <th>状态</th>
                  <th>复核操作</th>
                </tr>
              </thead>
              <tbody>
                {directGrants.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="luka-empty">
                      暂无直发赠金工单。
                    </td>
                  </tr>
                ) : (
                  directGrants.map((g) => {
                    const isSelf = g.maker_operator_id === operator.id;
                    return (
                      <tr key={g.id}>
                        <td className="luka-mono">{g.ticket_no}</td>
                        <td className="luka-mono">
                          <strong>{g.target_public_uid}</strong>
                        </td>
                        <td className="luka-num-nowrap">
                          <strong>{formatMinorUnits(g.amount_minor, decimals, symbol)}</strong>
                        </td>
                        <td className="luka-mono">{g.escrow_pool_code}</td>
                        <td>{g.reason}</td>
                        <td>
                          <span className={`l-badge ${g.status === 'EXECUTED' ? 'green' : g.status === 'PENDING_APPROVAL' ? 'amber' : 'gray'}`}>
                            {g.status === 'PENDING_APPROVAL' ? '待复核' : g.status === 'EXECUTED' ? '已入账' : g.status}
                          </span>
                        </td>
                        <td className="luka-actions-row">
                          {g.status === 'PENDING_APPROVAL' && canGrantApprove ? (
                            <>
                              <button
                                type="button"
                                className="luka-btn sm primary"
                                disabled={isSelf}
                                onClick={() =>
                                  setConfirmAction({
                                    title: '二次确认：复核通过直发赠金',
                                    description: '复核通过后赠金将立即入账玩家免费游戏余额，并扣减托管预算池余额。',
                                    summary: [
                                      { label: '工单号', value: g.ticket_no },
                                      { label: '玩家编号', value: g.target_public_uid },
                                      { label: '直发金额', value: formatMinorUnits(g.amount_minor, decimals, symbol) },
                                      { label: '预算池', value: g.escrow_pool_code },
                                    ],
                                    confirmLabel: '确认入账',
                                    onConfirm: async () => {
                                      await marketingAdminApi.approveAdminGrant(g.id);
                                      setToast({ kind: 'ok', text: `直发赠金工单 ${g.ticket_no} 已复核入账。` });
                                      await loadAll();
                                    },
                                  })
                                }
                              >
                                {isSelf ? '待他人复核' : '复核通过'}
                              </button>
                              <button
                                type="button"
                                className="luka-btn sm"
                                onClick={() =>
                                  setConfirmAction({
                                    title: '二次确认：驳回直发赠金工单',
                                    description: '驳回后本工单作废，不会向玩家入账。',
                                    summary: [{ label: '工单号', value: g.ticket_no }],
                                    confirmLabel: '确认驳回',
                                    danger: true,
                                    onConfirm: async () => {
                                      await marketingAdminApi.rejectAdminGrant(g.id, '审核驳回');
                                      setToast({ kind: 'ok', text: `工单 ${g.ticket_no} 已驳回。` });
                                      await loadAll();
                                    },
                                  })
                                }
                              >
                                驳回
                              </button>
                            </>
                          ) : (
                            <span className="luka-field-hint">—</span>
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
      )}

      {/* Modal: Create/Edit Voucher Template */}
      {tplModalOpen && (
        <div className="luka-dialog-backdrop" onClick={() => setTplModalOpen(false)}>
          <div className="luka-dialog" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>{tplId ? '编辑卡券模板' : '新建卡券模板'}</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setTplModalOpen(false)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body luka-form-grid luka-form-grid-2">
              <label>
                <span className="luka-label-row"><span>卡券展示名称</span><span className="luka-req">*</span></span>
                <input className="luka-input" value={tplName} onChange={(e) => setTplName(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>卡券类型</span><span className="luka-req">*</span></span>
                <select
                  className="luka-select"
                  value={tplType}
                  disabled={Boolean(tplId)}
                  onChange={(e) => setTplType(e.target.value as 'SHIPPING_1BOX_FREE' | 'TOPUP_BONUS')}
                  required
                >
                  <option value="SHIPPING_1BOX_FREE">1 箱免运费券</option>
                  <option value="TOPUP_BONUS">充值加赠券</option>
                </select>
              </label>

              {tplType === 'SHIPPING_1BOX_FREE' ? (
                <label className="luka-span-full">
                  <span className="luka-label-row"><span>单张最高抵扣上限（最小货币单位，填 0 表示免全额 1 箱卡箱运费）</span><span className="luka-req">*</span></span>
                  <input className="luka-input" type="number" min={0} value={tplMaxDiscount} onChange={(e) => setTplMaxDiscount(e.target.value)} required />
                </label>
              ) : (
                <>
                  <label>
                    <span className="luka-label-row"><span>最低充值金额（最小单位）</span><span className="luka-req">*</span></span>
                    <input className="luka-input" type="number" value={tplMinTopup} onChange={(e) => setTplMinTopup(e.target.value)} required />
                  </label>
                  <label>
                    <span className="luka-label-row"><span>加赠比例（万分比，1000=10%）</span><span className="luka-req">*</span></span>
                    <input className="luka-input" type="number" value={tplBonusBps} onChange={(e) => setTplBonusBps(e.target.value)} required />
                  </label>
                  <label className="luka-span-full">
                    <span className="luka-label-row"><span>单笔最高赠金（最小单位）</span><span className="luka-req">*</span></span>
                    <input className="luka-input" type="number" value={tplMaxBonus} onChange={(e) => setTplMaxBonus(e.target.value)} required />
                  </label>
                </>
              )}

              <label>
                <span className="luka-label-row"><span>默认有效期（天）</span><span className="luka-req">*</span></span>
                <input className="luka-input" type="number" min={1} max={365} value={tplExpireDays} onChange={(e) => setTplExpireDays(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>单张预留预算封顶（美元 USD）</span><span className="luka-req">*</span></span>
                <input className="luka-input" type="number" min={0.1} step="0.5" value={tplGuaranteeUsd} onChange={(e) => setTplGuaranteeUsd(e.target.value)} required />
              </label>
              <label>
                <span className="luka-label-row"><span>绑定托管预算池</span><span className="luka-req">*</span></span>
                <select className="luka-select" value={tplPool} onChange={(e) => setTplPool(e.target.value)} required>
                  <option value="">请选择预算池</option>
                  {pools.map((p) => (
                    <option key={p.pool_code} value={p.pool_code}>
                      {p.pool_code}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>状态</span>
                <select className="luka-select" value={tplStatus} onChange={(e) => setTplStatus(e.target.value as 'DRAFT' | 'ACTIVE' | 'PAUSED')}>
                  <option value="ACTIVE">已启用</option>
                  <option value="PAUSED">暂停</option>
                  <option value="DRAFT">草稿</option>
                </select>
              </label>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setTplModalOpen(false)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitTemplate}>
                下一步：核对确认
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Initiate 2/2 Targeted Voucher or Direct Credit */}
      {grantModalMode && (
        <div className="luka-dialog-backdrop" onClick={() => setGrantModalMode(null)}>
          <div className="luka-dialog" style={{ maxWidth: 560 }} onClick={(e) => e.stopPropagation()}>
            <div className="luka-sku-picker-head">
              <strong>{grantModalMode === 'VOUCHER' ? '发起定向发券（双人复核）' : '发起后台直发赠金（双人复核）'}</strong>
              <button type="button" className="luka-icon-btn" onClick={() => setGrantModalMode(null)}>
                ✕
              </button>
            </div>
            <div className="luka-sku-picker-body" style={{ display: 'grid', gap: 12 }}>
              <div>
                <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 4 }}>1. 按玩家编号搜索并点选目标账号</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="luka-input luka-mono"
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    placeholder="输入玩家编号片段（如 LP88）"
                    style={{ flex: 1 }}
                  />
                  <button type="button" className="luka-btn" onClick={() => void runUserSearch()}>
                    搜索
                  </button>
                </div>
                {searchResults.length > 0 && (
                  <div style={{ display: 'grid', gap: 6, marginTop: 8, maxHeight: 140, overflowY: 'auto' }}>
                    {searchResults.map((u) => (
                      <button
                        key={u.user_id}
                        type="button"
                        className={`luka-btn sm ${selectedUser?.user_id === u.user_id ? 'primary' : ''}`}
                        style={{ justifyContent: 'space-between' }}
                        disabled={u.is_frozen}
                        onClick={() => setSelectedUser(u)}
                      >
                        <span className="luka-mono">{u.public_uid}</span>
                        <span>
                          {u.is_frozen ? '已冻结（不可发）' : u.first_deposit_completed ? '已完成首充' : '未首充'}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {selectedUser && (
                  <div className="luka-field-hint" style={{ marginTop: 6 }}>
                    已选目标玩家：<strong className="luka-mono">{selectedUser.public_uid}</strong>
                  </div>
                )}
              </div>

              <div className="luka-form-grid luka-form-grid-2">
                <label>
                  <span>工单编号（唯一防重）</span>
                  <input className="luka-input luka-mono" value={ticketNo} onChange={(e) => setTicketNo(e.target.value.toUpperCase())} />
                </label>

                {grantModalMode === 'VOUCHER' ? (
                  <label>
                    <span>选择卡券模板</span>
                    <select className="luka-select" value={grantTemplateId} onChange={(e) => setGrantTemplateId(e.target.value)}>
                      <option value="">请选择模板</option>
                      {templates
                        .filter((t) => t.status === 'ACTIVE')
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} ({t.escrow_pool_code})
                          </option>
                        ))}
                    </select>
                  </label>
                ) : (
                  <>
                    <label>
                      <span>直发赠金（最小货币单位）</span>
                      <input className="luka-input" type="number" min={1} value={grantAmountMinor} onChange={(e) => setGrantAmountMinor(e.target.value)} />
                    </label>
                    <label className="luka-span-full">
                      <span>绑定托管预算池</span>
                      <select className="luka-select" value={grantPool} onChange={(e) => setGrantPool(e.target.value)}>
                        <option value="">请选择预算池</option>
                        {pools.map((p) => (
                          <option key={p.pool_code} value={p.pool_code}>
                            {p.pool_code}
                          </option>
                        ))}
                      </select>
                    </label>
                  </>
                )}

                <label className="luka-span-full">
                  <span>发放原因（必填，记入审计日志）</span>
                  <input className="luka-input" value={grantReason} onChange={(e) => setGrantReason(e.target.value)} placeholder="如：VIP 客诉关怀补偿" />
                </label>
              </div>
            </div>
            <div className="luka-sku-picker-foot">
              <button type="button" className="luka-btn" onClick={() => setGrantModalMode(null)}>
                取消
              </button>
              <button type="button" className="luka-btn primary" onClick={submitAdminGrant}>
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
