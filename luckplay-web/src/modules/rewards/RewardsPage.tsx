import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  ApiError,
  formatMinorAmount,
  webApi,
  type PlayerWeeklyDayDTO,
  type RedeemCodeClaimDTO,
  type UserVoucherDTO,
} from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { notifyFriendlyError } from '../../shared/errorHandler';
import { appMessage } from '../../shared/message';
import {
  computeWeeklyProgressPct,
  filterVouchers,
  formatBpsPercent,
  resolveWeeklyDayLabel,
} from './rewardsUtils';
import { InviteSection } from '../invite/InviteSection';

export function RewardsPage() {
  const {
    bootstrap,
    locale,
    user,
    rewardsHub,
    accountEpoch,
    openAuthModal,
    refreshWalletAndTopups,
    refreshRewardsHub,
  } = useApp();
  const navigate = useNavigate();

  const [vouchers, setVouchers] = useState<UserVoucherDTO[]>([]);
  const [redeemHistory, setRedeemHistory] = useState<RedeemCodeClaimDTO[]>([]);
  const [domainFilter, setDomainFilter] = useState<'ALL' | 'SHIPPING' | 'TOPUP'>('ALL');
  const [onlyAvailable, setOnlyAvailable] = useState(false);

  const [codeInput, setCodeInput] = useState('');
  const [claimingDay, setClaimingDay] = useState<number | null>(null);
  const [redeeming, setRedeeming] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const decimals = rewardsHub?.display_decimals ?? bootstrap?.display_decimals ?? 2;
  const symbol = rewardsHub?.display_symbol ?? bootstrap?.display_symbol ?? '฿';
  const currency = rewardsHub?.currency ?? bootstrap?.currency ?? 'THB';

  const loadPersonalData = useCallback(async () => {
    if (!user) {
      setVouchers([]);
      setRedeemHistory([]);
      return;
    }
    try {
      const [vRes, rRes] = await Promise.all([
        webApi.listMyVouchers({ limit: 50 }),
        webApi.listRedeemHistory(undefined, 20),
      ]);
      setVouchers(vRes.items ?? []);
      setRedeemHistory(rRes.items ?? []);
    } catch {
      // keep existing UI state if transient error
    }
  }, [user]);

  useEffect(() => {
    setCodeInput('');
    setNotice(null);
    void refreshRewardsHub();
    void loadPersonalData();
  }, [accountEpoch, user, refreshRewardsHub, loadPersonalData]);

  const filteredVouchers = useMemo(
    () => filterVouchers(vouchers, domainFilter, onlyAvailable),
    [vouchers, domainFilter, onlyAvailable],
  );

  const handleClaimDay = async (day: PlayerWeeklyDayDTO) => {
    if (!user) {
      openAuthModal();
      return;
    }
    if (!rewardsHub?.weekly_checkin.week_start_date || claimingDay !== null) return;
    setClaimingDay(day.day_no);
    setNotice(null);
    try {
      await webApi.claimWeeklyCheckin({
        expected_week_start: rewardsHub.weekly_checkin.week_start_date,
        expected_day_no: day.day_no,
        expected_reward_type: day.reward_type,
      });
      const okMsg = t(locale, 'rewards.claimSuccess', { day: String(day.day_no) });
      setNotice({ kind: 'ok', text: okMsg });
      appMessage.success(okMsg);
      await Promise.all([refreshRewardsHub(), refreshWalletAndTopups(), loadPersonalData()]);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'DAY_CHANGED') {
        const msg = t(locale, 'rewards.dayChanged');
        appMessage.warning(msg);
        setNotice({ kind: 'err', text: msg });
        await refreshRewardsHub();
      } else {
        const msg = notifyFriendlyError(err, locale);
        if (msg) setNotice({ kind: 'err', text: msg });
      }
    } finally {
      setClaimingDay(null);
    }
  };

  const handleRedeem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      appMessage.info(t(locale, 'msg.loginToContinue'));
      openAuthModal();
      return;
    }
    const clean = codeInput.trim();
    if (!clean || redeeming) return;
    setRedeeming(true);
    setNotice(null);
    try {
      const res = await webApi.redeemPromoCode(clean);
      setCodeInput('');
      const okMsg = t(locale, 'rewards.redeemSuccess', {
        amount: formatMinorAmount(res.reward_minor, decimals, symbol, res.currency || currency),
      });
      setNotice({ kind: 'ok', text: okMsg });
      appMessage.success(okMsg);
      await Promise.all([refreshWalletAndTopups(), refreshRewardsHub(), loadPersonalData()]);
    } catch (err) {
      const msg = notifyFriendlyError(err, locale);
      if (msg) setNotice({ kind: 'err', text: msg });
    } finally {
      setRedeeming(false);
    }
  };

  const wk = rewardsHub?.weekly_checkin;
  const fd = rewardsHub?.first_deposit;
  const promo = rewardsHub?.active_topup_period;
  const progressPct = wk ? computeWeeklyProgressPct(wk.qualifying_topup_minor, wk.min_topup_minor) : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <section className="lp-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div>
            <h1 style={{ margin: '0 0 4px', fontSize: 24 }}>{t(locale, 'rewards.title')}</h1>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-muted)' }}>{t(locale, 'rewards.subtitle')}</p>
          </div>
          {!user && (
            <button type="button" className="lp-btn-primary" onClick={openAuthModal}>
              {t(locale, 'auth.signIn')}
            </button>
          )}
        </div>

        {notice && (
          <div className={notice.kind === 'ok' ? 'lp-banner-ok' : 'lp-banner-err'} style={{ marginTop: 14 }}>
            {notice.text}
          </div>
        )}

        {/* Active Incentives Strip: First Deposit & Limited-Time Top-up Bonus */}
        {(fd?.configured && fd.eligible) || promo?.active ? (
          <div className="lp-grid-2" style={{ gap: 14, marginTop: 16 }}>
            {fd?.configured && fd.eligible && (
              <div
                style={{
                  padding: 16,
                  borderRadius: 14,
                  border: '1px solid rgba(212, 175, 55, 0.45)',
                  background: 'linear-gradient(135deg, rgba(212,175,55,0.14), rgba(212,175,55,0.03))',
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  {t(locale, 'rewards.firstDepositBanner', {
                    pct: formatBpsPercent(fd.bonus_bps),
                    min: formatMinorAmount(fd.min_qualifying_minor, decimals, symbol, currency),
                    max: formatMinorAmount(fd.max_bonus_minor, decimals, symbol, currency),
                  })}
                  {fd.bonus_shipping_vouchers > 0
                    ? t(locale, 'rewards.firstDepositBannerShip', { count: String(fd.bonus_shipping_vouchers) })
                    : ''}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginBottom: 10 }}>
                  {t(locale, 'cashier.bestOfRuleNote')}
                </div>
                <button type="button" className="lp-btn-primary" onClick={() => navigate('/cashier')}>
                  {t(locale, 'rewards.goTopup')}
                </button>
              </div>
            )}

            {promo?.active && (
              <div
                style={{
                  padding: 16,
                  borderRadius: 14,
                  border: '1px solid var(--border-strong)',
                  background: 'var(--bg-tile)',
                }}
              >
                <div style={{ fontWeight: 700, marginBottom: 6 }}>
                  {promo.title || t(locale, 'rewards.activePromoTitle')}
                </div>
                <div style={{ fontSize: 13, color: 'var(--ink-muted)', marginBottom: 10 }}>
                  {t(locale, 'rewards.activePromoDesc', {
                    min: formatMinorAmount(promo.min_topup_minor ?? 0, decimals, symbol, currency),
                    pct: formatBpsPercent(promo.bonus_bps ?? 0),
                    max: formatMinorAmount(promo.max_bonus_minor ?? 0, decimals, symbol, currency),
                    used: String(promo.my_used_count ?? 0),
                    limit: String(promo.max_uses_per_user ?? 1),
                  })}
                </div>
                <button type="button" className="lp-btn-primary" onClick={() => navigate('/cashier')}>
                  {t(locale, 'rewards.goTopup')}
                </button>
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* Weekly 7-Day Non-Consecutive Check-in */}
      <section className="lp-card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 style={{ margin: '0 0 4px', fontSize: 18 }}>{t(locale, 'rewards.weeklyTitle')}</h2>
            {wk?.active && (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
                {t(locale, 'rewards.weeklySub', { week: wk.week_start_date ?? '' })}
              </p>
            )}
          </div>
          {wk?.active && (
            <div style={{ fontSize: 13, fontWeight: 600 }}>
              {wk.min_topup_minor <= 0
                ? t(locale, 'rewards.weeklyFreeWeek')
                : t(locale, 'rewards.weeklyProgress', {
                    current: formatMinorAmount(wk.qualifying_topup_minor, decimals, symbol, currency),
                    target: formatMinorAmount(wk.min_topup_minor, decimals, symbol, currency),
                  })}
            </div>
          )}
        </div>

        {!wk?.active ? (
          <p style={{ color: 'var(--ink-muted)', marginTop: 12 }}>{t(locale, 'rewards.weeklyInactive')}</p>
        ) : (
          <>
            {wk.min_topup_minor > 0 && (
              <div
                style={{
                  height: 8,
                  borderRadius: 999,
                  background: 'var(--bg-tile)',
                  overflow: 'hidden',
                  marginTop: 12,
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div
                  style={{
                    width: `${progressPct}%`,
                    height: '100%',
                    background: wk.qualified ? 'var(--ok-ink)' : 'var(--accent)',
                    transition: 'width 0.25s ease',
                  }}
                />
              </div>
            )}

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))',
                gap: 10,
                marginTop: 14,
              }}
            >
              {(wk.days ?? []).map((d) => {
                const isToday = d.day_no === wk.today_day_no;
                const isClaimable = d.state === 'CLAIMABLE';
                const rewardText =
                  d.reward_type === 'CREDITS'
                    ? formatMinorAmount(d.amount_minor, decimals, symbol, currency)
                    : resolveWeeklyDayLabel(d, locale);

                return (
                  <div
                    key={d.day_no}
                    style={{
                      padding: 12,
                      borderRadius: 12,
                      background: isToday ? 'var(--bg-elevated, var(--bg-tile))' : 'var(--bg-tile)',
                      border: isClaimable
                        ? '1.5px solid var(--accent)'
                        : d.is_grand_prize
                          ? '1px solid rgba(212,175,55,0.5)'
                          : '1px solid var(--border-subtle)',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 8,
                      opacity: d.state === 'MISSED' ? 0.65 : 1,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                      <strong style={{ fontSize: 13 }}>{t(locale, 'rewards.dayLabel', { day: String(d.day_no) })}</strong>
                      {d.is_grand_prize && (
                        <span className="lp-badge lp-badge-warn" style={{ fontSize: 10 }}>
                          {t(locale, 'rewards.grandPrize')}
                        </span>
                      )}
                    </div>
                    <div className="num" style={{ fontSize: 15, fontWeight: 700 }}>
                      {rewardText}
                    </div>
                    {isClaimable ? (
                      <button
                        type="button"
                        className="lp-btn-primary"
                        style={{ padding: '6px 10px', fontSize: 12 }}
                        disabled={claimingDay !== null}
                        onClick={() => void handleClaimDay(d)}
                      >
                        {claimingDay === d.day_no ? '...' : t(locale, 'rewards.stateClaimable')}
                      </button>
                    ) : d.state === 'LOCKED_THRESHOLD' && isToday ? (
                      <button
                        type="button"
                        className="lp-pill"
                        style={{ fontSize: 11 }}
                        onClick={() => (user ? navigate('/cashier') : openAuthModal())}
                      >
                        {t(locale, 'rewards.stateLocked')}
                      </button>
                    ) : (
                      <span
                        className={
                          d.state === 'CLAIMED'
                            ? 'lp-badge lp-badge-ok'
                            : d.state === 'MISSED'
                              ? 'lp-badge lp-badge-err'
                              : 'lp-badge'
                        }
                        style={{ textAlign: 'center', fontSize: 11 }}
                      >
                        {d.state === 'CLAIMED'
                          ? t(locale, 'rewards.stateClaimed')
                          : d.state === 'MISSED'
                            ? t(locale, 'rewards.stateMissed')
                            : t(locale, 'rewards.stateUpcoming')}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      {/* Single-Tier Friend Invite & Monthly Rebate Claim (S7.2) */}
      <InviteSection />

      {/* Redeem Code + My Vouchers */}
      <div className="lp-grid-2" style={{ gap: 20, alignItems: 'start' }}>
        <section className="lp-card">
          <h2 style={{ margin: '0 0 12px', fontSize: 18 }}>{t(locale, 'rewards.redeemTitle')}</h2>
          <form onSubmit={handleRedeem} style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              className="lp-input mono"
              value={codeInput}
              onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
              placeholder={t(locale, 'rewards.redeemPlaceholder')}
              maxLength={32}
              disabled={redeeming}
              style={{ flex: 1 }}
            />
            <button type="submit" className="lp-btn-primary" disabled={redeeming || !codeInput.trim()}>
              {redeeming ? '...' : t(locale, 'rewards.redeemBtn')}
            </button>
          </form>

          <div style={{ marginTop: 18 }}>
            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>{t(locale, 'rewards.redeemHistoryTitle')}</div>
            {!user ? (
              <p style={{ fontSize: 13, color: 'var(--ink-muted)' }}>{t(locale, 'rewards.signInToClaim')}</p>
            ) : redeemHistory.length === 0 ? (
              <p style={{ fontSize: 13, color: 'var(--ink-muted)' }}>{t(locale, 'rewards.redeemHistoryEmpty')}</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {redeemHistory.map((h) => (
                  <div
                    key={h.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'var(--bg-tile)',
                      fontSize: 13,
                    }}
                  >
                    <div>
                      <strong className="mono">{h.code_mask}</strong>
                      <div style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {new Date(h.claimed_at).toLocaleString()}
                      </div>
                    </div>
                    <strong className="num" style={{ color: 'var(--ok-ink)' }}>
                      +{formatMinorAmount(h.reward_minor, decimals, symbol, h.currency || currency)}
                    </strong>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="lp-card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>{t(locale, 'rewards.vouchersTitle')}</h2>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {(['ALL', 'SHIPPING', 'TOPUP'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={`lp-pill ${domainFilter === f ? 'active' : ''}`}
                  onClick={() => setDomainFilter(f)}
                >
                  {f === 'ALL'
                    ? t(locale, 'rewards.filterAll')
                    : f === 'SHIPPING'
                      ? t(locale, 'rewards.filterShipping')
                      : t(locale, 'rewards.filterTopup')}
                </button>
              ))}
              <label style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={onlyAvailable}
                  onChange={(e) => setOnlyAvailable(e.target.checked)}
                />
                {t(locale, 'rewards.filterAvailable')}
              </label>
            </div>
          </div>

          {!user ? (
            <p style={{ fontSize: 13, color: 'var(--ink-muted)' }}>{t(locale, 'rewards.signInToClaim')}</p>
          ) : filteredVouchers.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--ink-muted)' }}>{t(locale, 'rewards.vouchersEmpty')}</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {filteredVouchers.map((v) => (
                <div
                  key={v.id}
                  style={{
                    padding: 12,
                    borderRadius: 12,
                    background: 'var(--bg-tile)',
                    border: v.status === 'AVAILABLE' ? '1px solid var(--border-strong)' : '1px solid var(--border-subtle)',
                    opacity: v.status === 'AVAILABLE' || v.status === 'LOCKED' ? 1 : 0.65,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 10,
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{v.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 2 }}>
                      <span className="mono">{v.voucher_no}</span> ·{' '}
                      {t(locale, 'rewards.voucherExpires', {
                        date: new Date(v.expires_at).toLocaleDateString(),
                      })}
                    </div>
                  </div>
                  <span
                    className={
                      v.status === 'AVAILABLE'
                        ? 'lp-badge lp-badge-ok'
                        : v.status === 'LOCKED'
                          ? 'lp-badge lp-badge-warn'
                          : 'lp-badge'
                    }
                  >
                    {v.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
