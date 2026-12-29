import { toFriendlyErrorMessage } from '../../shared/errorHandler';
import { GiftHint, useReferralOffer } from '../invite/OfferHints';
import { normalizedCode } from '../invite/inviteRules';
import { appMessage } from '../../shared/message';
import React, { useEffect, useState } from 'react';
import { ApiError, webApi } from '../../app/api';
import { serverNowMs } from '../../app/serverClock';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { getCaptchaToken } from './captcha';

export function AuthModal() {
  const { authModalOpen, closeAuthModal, locale, resolvedTheme, handleAuthSuccess, accountEpoch, authChecked, user, openAuthModal, verificationStatus } = useApp();

  const [invite, setInvite] = useState('');
  const [pending,setPending] = useState<{userID:string;code:string} | null>(null);
  const offer = useReferralOffer(authModalOpen);
  // Consume the URL only once, after the cookie probe. Never apply it to an existing session.
  useEffect(()=>{
    if(!authChecked) return;
    const url=new URL(window.location.href);
    if(!url.searchParams.has('ref')) return;
    const code=normalizedCode(url.searchParams.get('ref') ?? '');
    url.searchParams.delete('ref');
    window.history.replaceState(window.history.state,'',url.href);
    if(!user && code){setInvite(code);openAuthModal();}
  },[authChecked,user,openAuthModal]);
  // A gated bind may only resume for the same newly registered player.
  useEffect(()=>{
    if(!pending) return;
    if(user?.id!==pending.userID){setPending(null);return;}
    if(!verificationStatus?.phone_verified) return;
    setPending(null);
    void bind(pending.code,pending.userID,false);
  },[pending,user?.id,verificationStatus?.phone_verified]);

  async function bind(code:string,userID:string,allowPhone:boolean){
    try {
      const result=await webApi.bindReferralCode(code);
      appMessage.success(t(locale,'invite.bindSuccess',{uid:result.inviter_uid}));
      window.dispatchEvent(new Event('luckplay:referral-bound'));
    } catch(err) {
      if(allowPhone && err instanceof ApiError && err.code==='PHONE_VERIFICATION_REQUIRED'){
        setPending({code,userID});
        appMessage.warning(t(locale,'invite.phonePending'));
      } else appMessage.warning(t(locale,'invite.notBound'));
    }
  }
  const [step, setStep] = useState<'email' | 'otp'>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [cooldownUntilMs, setCooldownUntilMs] = useState<number>(0);
  const [cooldownLeftSec, setCooldownLeftSec] = useState<number>(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Clear modal draft whenever modal closes or account switches
  useEffect(() => {
    if (!authModalOpen) {
      setStep('email');
      setEmail('');
      setOtp('');
      setErrorMsg(null);
      setSubmitting(false);
    }
  }, [authModalOpen, accountEpoch]);

  // Server-anchored monotonic cooldown ticker (immune to local clock manipulation)
  useEffect(() => {
    if (cooldownUntilMs <= 0) {
      setCooldownLeftSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.ceil((cooldownUntilMs - serverNowMs()) / 1000);
      if (rem <= 0) {
        setCooldownLeftSec(0);
        setCooldownUntilMs(0);
      } else {
        setCooldownLeftSec(rem);
      }
    };
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [cooldownUntilMs]);

  if (!authModalOpen) return null;

  const mapError = (err: unknown): string => {
    if (err instanceof ApiError) {
      const key = `err.${err.code}`;
      const localized = t(locale, key);
      if (localized) return localized;
      return toFriendlyErrorMessage(err, locale);
    }
    return t(locale, 'err.generic');
  };

  const handleSendOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const trimmed = email.trim();
    if (!trimmed || !trimmed.includes('@')) {
      setErrorMsg(t(locale, 'err.invalidEmail'));
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const captchaToken = await getCaptchaToken();
      const res = await webApi.requestOTP(trimmed, locale, captchaToken);
      const cdSec = res.cooldown_sec > 0 ? res.cooldown_sec : 60;
      setCooldownUntilMs(serverNowMs() + cdSec * 1000);
      setStep('otp');
      setOtp('');
    } catch (err) {
      setErrorMsg(mapError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setErrorMsg(t(locale, 'err.invalidOtp'));
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const data = await webApi.verifyOTP(email.trim(), cleanOtp);
      const code=offer?.enabled ? normalizedCode(invite) : '';
      setInvite('');
      // handleAuthSuccess installs the new session key synchronously. Bind before background refreshes can race logout.
      void handleAuthSuccess(data);
      if (data.is_new_user && code) await bind(code,data.user.id,true);
      else if (invite && data.is_new_user) appMessage.warning(t(locale,'invite.notBound'));
    } catch (err) {
      setErrorMsg(mapError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const logoSrc =
    resolvedTheme === 'light' ? '/assets/brands/luckplay-lockup-light.svg' : '/assets/brands/luckplay-lockup-dark.svg';

  return (
    <div className="lp-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="lp-auth-heading">
      <div className="lp-auth-modal">
        <button type="button" className="lp-auth-close" onClick={()=>{setInvite('');closeAuthModal();}} aria-label="Close">
          ×
        </button>

        <div className="lp-auth-form-pane">
          <div style={{ marginBottom: 18 }}>
            <img src={logoSrc} alt="Luckplay" style={{ height: 28, marginBottom: 12 }} />
            <h2 id="lp-auth-heading" style={{ margin: '0 0 6px', fontSize: 23 }}>
              {t(locale, 'auth.title')}
            </h2>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--ink-muted)' }}>{t(locale, 'auth.subtitle')}</p>
          </div>

          {errorMsg && (
            <div className="lp-banner-err" style={{ marginBottom: 14 }}>
              {errorMsg}
            </div>
          )}

          {/* Reserved Cloudflare Turnstile mount slot for Phase 3 (zero form refactor) */}
          <div id="lp-turnstile-slot" />

          {step === 'email' ? (
            <form onSubmit={handleSendOTP}>
              {offer?.enabled && <div className="lp-field">
                <label htmlFor="lp-invite-code">{t(locale,'invite.optional')}</label>
                <input id="lp-invite-code" className="lp-input mono" autoComplete="off" value={invite}
                  maxLength={8} onChange={e=>setInvite(e.target.value.toUpperCase().trim())} />
                <GiftHint offer={offer}/>
              </div>}
              <div className="lp-field">
                <label htmlFor="lp-auth-email">{t(locale, 'auth.emailLabel')}</label>
                <input
                  id="lp-auth-email"
                  className="lp-input"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t(locale, 'auth.emailPlaceholder')}
                  disabled={submitting}
                />
              </div>

              <button
                type="submit"
                className="lp-btn-primary"
                style={{ width: '100%', height: 44 }}
                disabled={submitting || cooldownLeftSec > 0}
              >
                {submitting
                  ? t(locale, 'auth.sending')
                  : cooldownLeftSec > 0
                    ? t(locale, 'auth.resendIn', { seconds: cooldownLeftSec })
                    : t(locale, 'auth.sendCode')}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOTP}>
              <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--ink-secondary)' }}>
                {t(locale, 'auth.otpSentHint')} ({email.trim()})
              </p>

              <div className="lp-field">
                <label htmlFor="lp-auth-otp">{t(locale, 'auth.otpLabel')}</label>
                <input
                  id="lp-auth-otp"
                  className="lp-input lp-otp-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  required
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder={t(locale, 'auth.otpPlaceholder')}
                  disabled={submitting}
                />
              </div>

              <button
                type="submit"
                className="lp-btn-primary"
                style={{ width: '100%', height: 44 }}
                disabled={submitting}
              >
                {submitting ? t(locale, 'auth.verifying') : t(locale, 'auth.verifySignIn')}
              </button>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 12, gap: 8 }}>
                <button
                  type="button"
                  className="lp-btn-secondary"
                  style={{ flex: 1, height: 36, fontSize: 13 }}
                  disabled={submitting}
                  onClick={() => {
                    setStep('email');
                    setOtp('');
                    setErrorMsg(null);
                  }}
                >
                  {t(locale, 'auth.changeEmail')}
                </button>
                <button
                  type="button"
                  className="lp-btn-secondary"
                  style={{ flex: 1, height: 36, fontSize: 13 }}
                  disabled={submitting || cooldownLeftSec > 0}
                  onClick={handleSendOTP}
                >
                  {cooldownLeftSec > 0
                    ? t(locale, 'auth.resendIn', { seconds: cooldownLeftSec })
                    : t(locale, 'auth.sendCode')}
                </button>
              </div>
            </form>
          )}

          {/* Reserved multi-channel OAuth/OTP slots (S1.4 §1) */}
          <div style={{ marginTop: 18, paddingTop: 14, borderTop: '1px solid var(--border-hairline)' }}>
            <div style={{ fontSize: 12, color: 'var(--ink-muted)', textAlign: 'center' }}>
              {t(locale, 'auth.otherMethods')}
            </div>
            <div className="lp-oauth-slots">
              <button type="button" className="lp-btn-secondary" disabled style={{ fontSize: 13 }}>
                {t(locale, 'auth.whatsappSlot')}
              </button>
              <button type="button" className="lp-btn-secondary" disabled style={{ fontSize: 13 }}>
                {t(locale, 'auth.googleSlot')}
              </button>
            </div>
          </div>

          <p style={{ margin: '14px 0 0', fontSize: 12, color: 'var(--ink-muted)', lineHeight: 1.5 }}>
            {t(locale, 'auth.legalNote')}
          </p>
        </div>

        {/* Desktop muted brand film pane (hidden automatically on mobile <= 900px) */}
        <div className="lp-auth-film-pane" aria-hidden="true">
          <img src="/assets/brand-film/prism.jpg" alt="" />
          <video autoPlay muted loop playsInline poster="/assets/brand-film/prism.jpg">
            <source src="/assets/brand-film/prism.mp4" type="video/mp4" />
          </video>
        </div>
      </div>
    </div>
  );
}
