import { GiftHint, UnlockHint, useReferralOffer } from './OfferHints';
import { inviteLink } from './inviteRules';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  formatMinorAmount,
  webApi,
  type ReferralFriendDTO,
  type ReferralSummaryDTO,
} from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { formatBpsPercent } from '../rewards/rewardsUtils';

export function InviteSection() {
  const { bootstrap, locale, user, accountEpoch, openAuthModal, refreshWalletAndTopups } = useApp();

  const offer = useReferralOffer(true);
  const [summary, setSummary] = useState<ReferralSummaryDTO | null>(null);
  const [friends, setFriends] = useState<ReferralFriendDTO[]>([]);
  const [bindInput, setBindInput] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const requestID = useRef(0);
  const loadData = useCallback(async () => {
    const id = ++requestID.current;
    try {
      if (user) {
        const res = await webApi.getReferralSummary();
        if (id !== requestID.current) return;
        setSummary(res.summary);
        setFriends(res.friends ?? []);
      } else {
        setSummary(null);
        setFriends([]);

      }
    } catch {
      // ignore transient error
    }
  }, [user, bootstrap?.site_code]);

  useEffect(() => {
    setBindInput('');
    setNotice(null);
    setSummary(null);
    setFriends([]);
    void loadData();
    const reload=()=>void loadData();
    window.addEventListener('luckplay:referral-bound',reload);
    return () => { ++requestID.current; window.removeEventListener('luckplay:referral-bound', reload); };
  }, [accountEpoch, user, loadData, offer?.enabled]);

  const decimals = summary?.display_decimals ?? offer?.display_decimals ?? bootstrap?.display_decimals ?? 2;
  const symbol = summary?.display_symbol ?? offer?.display_symbol ?? bootstrap?.display_symbol ?? '';
  const currency = summary?.currency ?? offer?.currency ?? bootstrap?.currency ?? '';
  const enabled = !!offer?.enabled;
  const rebateBps = offer?.rebate_bps ?? 0;
  const monthlyCap = offer?.monthly_rebate_cap_minor ?? 0;

  async function handleBind(e: React.FormEvent) {
    e.preventDefault();
    if (!user) {
      openAuthModal();
      return;
    }
    if (!bindInput.trim() || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await webApi.bindReferralCode(bindInput.trim());
      setBindInput('');
      setNotice({ kind: 'ok', text: t(locale, 'invite.bindSuccess', { uid: res.inviter_uid }) });
      await loadData();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof ApiError ? err.message : t(locale, 'err.generic') });
    } finally {
      setBusy(false);
    }
  }

  async function handleClaim() {
    if (!user || busy || !summary || summary.month_claimable_minor <= 0) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await webApi.claimReferralRebates();
      setNotice({
        kind: 'ok',
        text: t(locale, 'invite.claimSuccess', {
          amount: formatMinorAmount(res.claimed_minor, decimals, symbol, res.currency || currency),
        }),
      });
      await Promise.all([loadData(), refreshWalletAndTopups()]);
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof ApiError ? err.message : t(locale, 'err.generic') });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="lp-card">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 style={{ margin: '0 0 4px', fontSize: 18 }}>{t(locale, 'invite.title')}</h2>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
            {enabled
              ? t(locale, 'invite.subtitle', {
                  pct: formatBpsPercent(rebateBps),
                  cap: formatMinorAmount(monthlyCap, decimals, symbol, currency),
                })
              : t(locale, 'invite.paused')}
          </p>
          <GiftHint offer={offer} />
          <UnlockHint autoRefresh={false} />
        </div>
        {enabled && summary && (
          <div style={{ display: 'flex', flexWrap:'wrap', alignItems: 'center', gap: 8 }}>
            <span className="lp-pill mono" style={{ fontWeight: 700 }}>
              {t(locale, 'invite.myCodeLabel')}: {summary.my_referral_code}
            </span>
            <button
              type="button"
              className="lp-btn-primary"
              style={{ padding: '6px 12px', fontSize: 12 }}
              onClick={async () => {
                try { await navigator.clipboard.writeText(summary.my_referral_code); }
                catch { window.prompt(t(locale,'invite.copyCode'),summary.my_referral_code);return; }
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1800);
              }}
            >
              {copied ? t(locale, 'invite.copied') : t(locale, 'invite.copyCode')}
            </button>
            <button type="button" className="lp-btn-secondary" onClick={async()=>{
              const link=inviteLink(window.location.origin,summary.my_referral_code);
              try { await navigator.clipboard.writeText(link); setNotice({kind:'ok',text:t(locale,'invite.copied')}); }
              catch { window.prompt(t(locale,'invite.copyLink'),link); }
            }}>{t(locale,'invite.copyLink')}</button>
          </div>
        )}
      </div>

      {notice && (
        <div className={notice.kind === 'ok' ? 'lp-banner-ok' : 'lp-banner-err'} style={{ marginTop: 12 }}>
          {notice.text}
        </div>
      )}

      {summary && (
        <div className="lp-grid-2" style={{ gap: 14, marginTop: 14 }}>
          <div style={{ padding: 14, borderRadius: 12, background: 'var(--bg-tile)', border: '1px solid var(--border-subtle)' }}>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              {t(locale, 'invite.claimableLabel', { month: summary.month_key })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 }}>
              <strong className="num" style={{ fontSize: 22 }}>
                {formatMinorAmount(summary.month_claimable_minor, decimals, symbol, currency)}
              </strong>
              <button
                type="button"
                className="lp-btn-primary"
                disabled={!enabled || busy || summary.month_claimable_minor <= 0}
                onClick={() => void handleClaim()}
              >
                {busy ? '...' : t(locale, 'invite.claimBtn')}
              </button>
            </div>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 8 }}>
              {t(locale, 'invite.monthlyQuota', {
                friends: String(summary.month_qualified_friends),
                friendCap: String(summary.monthly_friend_cap),
                claimed: formatMinorAmount(summary.month_claimed_rebate_minor, decimals, symbol, currency),
                rebateCap: formatMinorAmount(summary.monthly_rebate_cap_minor, decimals, symbol, currency),
              })}
            </div>
          </div>

          <div style={{ padding: 14, borderRadius: 12, background: 'var(--bg-tile)', border: '1px solid var(--border-subtle)' }}>
            {summary.bound_inviter_uid ? (
              <div style={{ fontSize: 13, fontWeight: 600 }}>
                {t(locale, 'invite.alreadyBound', { uid: summary.bound_inviter_uid })}
              </div>
            ) : (
              enabled && <form onSubmit={handleBind} style={{ display: 'grid', gap: 8 }}>
                <label style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{t(locale, 'invite.bindLabel')}</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="lp-input mono"
                    value={bindInput}
                    onChange={(e) => setBindInput(e.target.value.toUpperCase())}
                    placeholder={t(locale, 'invite.bindPlaceholder')}
                    maxLength={16}
                    disabled={!summary.can_bind_now || busy}
                    style={{ flex: 1 }}
                  />
                  <button type="submit" className="lp-btn-primary" disabled={!summary.can_bind_now || !bindInput.trim() || busy}>
                    {t(locale, 'invite.bindBtn')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {user && (
        <div style={{ marginTop: 14 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>
            {t(locale, 'invite.friendsTitle', { count: String(friends.length) })}
          </div>
          {friends.length === 0 ? (
            <p style={{ fontSize: 13, color: 'var(--ink-muted)', margin: 0 }}>{t(locale, 'invite.friendsEmpty')}</p>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {friends.map((f) => (
                <div
                  key={f.binding_id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '8px 12px',
                    borderRadius: 10,
                    background: 'var(--bg-tile)',
                    fontSize: 13,
                  }}
                >
                  <div>
                    <strong>{f.display_name}</strong> <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>({f.friend_public_uid})</span>
                  </div>
                  <div className="num" style={{ fontSize: 12 }}>
                    +{formatMinorAmount(f.month_claimed_rebate_minor + f.month_claimable_rebate_minor, decimals, symbol, currency)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
