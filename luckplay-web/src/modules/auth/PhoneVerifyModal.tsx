import { toFriendlyErrorMessage } from '../../shared/errorHandler';
import { LpSelect } from '../../shared/LpSelect';
import React, { useEffect, useState } from 'react';
import { ApiError, webApi } from '../../app/api';
import { serverNowMs } from '../../app/serverClock';
import { useApp } from '../../app/store';
import { t } from '../../i18n';

export function PhoneVerifyModal() {
  const {
    user,
    locale,
    accountEpoch,
    verificationStatus,
    phoneModalMode,
    closePhoneVerifyModal,
    refreshVerificationStatus,
  } = useApp();

  const callingCodes =
    verificationStatus?.allowed_calling_codes && verificationStatus.allowed_calling_codes.length > 0
      ? verificationStatus.allowed_calling_codes
      : ['+66'];
  const channelLabel =
    verificationStatus?.phone_otp_channel === 'PHONE_SMS_OTP' ? 'SMS OTP' : 'WhatsApp OTP';

  const [step, setStep] = useState<'phone' | 'otp'>('phone');
  const [callingCode, setCallingCode] = useState(callingCodes[0]);
  const [localNumber, setLocalNumber] = useState('');
  const [maskedSent, setMaskedSent] = useState('');
  const [otp, setOtp] = useState('');
  const [cooldownUntilMs, setCooldownUntilMs] = useState(0);
  const [cooldownLeftSec, setCooldownLeftSec] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!phoneModalMode) {
      setStep('phone');
      setLocalNumber('');
      setOtp('');
      setMaskedSent('');
      setErrorMsg(null);
      setSuccessMsg(null);
      setSubmitting(false);
    } else if (!callingCodes.includes(callingCode)) {
      setCallingCode(callingCodes[0]);
    }
  }, [phoneModalMode, accountEpoch, callingCodes, callingCode]);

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

  if (!user || !phoneModalMode) return null;

  const isReauth = phoneModalMode === 'reauth';
  const buildE164 = () => {
    const digits = localNumber.replace(/[^\d]/g, '').replace(/^0+/, '');
    return `${callingCode}${digits}`;
  };

  const mapError = (err: unknown): string => {
    if (err instanceof ApiError) {
      const localized = t(locale, `err.${err.code}`);
      if (localized && localized !== `err.${err.code}`) return localized;
      return toFriendlyErrorMessage(err, locale);
    }
    return t(locale, 'err.generic');
  };

  const handleRequestOTP = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const e164 = buildE164();
    if (!/^\+[1-9]\d{7,14}$/.test(e164)) {
      setErrorMsg(t(locale, 'phone.invalidNumber'));
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await webApi.requestPhoneVerificationOTP(e164, locale);
      const cdSec = res.cooldown_sec > 0 ? res.cooldown_sec : 60;
      setCooldownUntilMs(serverNowMs() + cdSec * 1000);
      setMaskedSent(res.phone_masked);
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
      await webApi.verifyPhoneOTP(buildE164(), cleanOtp);
      await refreshVerificationStatus();
      setSuccessMsg(t(locale, 'phone.verifiedSuccess'));
      window.setTimeout(() => {
        closePhoneVerifyModal();
      }, 650);
    } catch (err) {
      setErrorMsg(mapError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="lp-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="lp-phone-heading">
      <div className="lp-auth-modal" style={{ maxWidth: 460, gridTemplateColumns: '1fr' }}>
        <button type="button" className="lp-auth-close" onClick={closePhoneVerifyModal} aria-label="Close">
          ×
        </button>

        <div className="lp-auth-form-pane">
          <div style={{ marginBottom: 16 }}>
            <span
              style={{
                display: 'inline-block',
                fontSize: 11,
                fontWeight: 700,
                padding: '3px 8px',
                borderRadius: 999,
                background: 'rgba(245, 158, 11, 0.16)',
                color: '#f59e0b',
                marginBottom: 8,
              }}
            >
              {channelLabel} · {t(locale, 'phone.securityBadge')}
            </span>
            <h2 id="lp-phone-heading" style={{ margin: '0 0 6px', fontSize: 21 }}>
              {isReauth ? t(locale, 'phone.reauthTitle') : t(locale, 'phone.title')}
            </h2>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
              {isReauth ? t(locale, 'phone.reauthSubtitle') : t(locale, 'phone.subtitle')}
            </p>
          </div>

          {errorMsg && (
            <div className="lp-banner-err" style={{ marginBottom: 12 }}>
              {errorMsg}
            </div>
          )}
          {successMsg && (
            <div className="lp-banner-ok" style={{ marginBottom: 12 }}>
              {successMsg}
            </div>
          )}

          {step === 'phone' ? (
            <form onSubmit={handleRequestOTP} style={{ display: 'grid', gap: 12 }}>
              <div className="lp-field">
                <label htmlFor="lp-phone-input">{t(locale, 'phone.numberLabel')}</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <LpSelect
                    aria-label="Calling Code"
                    className="lp-select"
                    style={{ width: 96, flexShrink: 0 }}
                    value={callingCode}
                    onChange={(e) => setCallingCode(e.target.value)}
                    disabled={submitting}
                  >
                    {callingCodes.map((cc) => (
                      <option key={cc} value={cc}>
                        {cc}
                      </option>
                    ))}
                  </LpSelect>
                  <input
                    id="lp-phone-input"
                    className="lp-input mono"
                    type="tel"
                    inputMode="numeric"
                    required
                    placeholder="812345678"
                    value={localNumber}
                    onChange={(e) => setLocalNumber(e.target.value)}
                    disabled={submitting}
                  />
                </div>
                <span style={{ fontSize: 12, color: 'var(--ink-muted)', marginTop: 4 }}>
                  {t(locale, 'phone.privacyNote')}
                </span>
              </div>

              <button
                type="submit"
                className="lp-btn-primary"
                style={{ width: '100%', height: 42 }}
                disabled={submitting || cooldownLeftSec > 0}
              >
                {submitting
                  ? t(locale, 'auth.sending')
                  : cooldownLeftSec > 0
                    ? `${t(locale, 'phone.sendCodeBtn')} (${cooldownLeftSec}s)`
                    : t(locale, 'phone.sendCodeBtn')}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOTP} style={{ display: 'grid', gap: 12 }}>
              <div style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
                {t(locale, 'phone.codeSentHint', { phone: maskedSent || buildE164(), channel: channelLabel })}
              </div>
              <div className="lp-field">
                <label htmlFor="lp-phone-otp">{t(locale, 'phone.otpLabel')}</label>
                <input
                  id="lp-phone-otp"
                  className="lp-input mono"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  placeholder="000000"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  disabled={submitting}
                />
              </div>

              <button type="submit" className="lp-btn-primary" style={{ width: '100%', height: 42 }} disabled={submitting}>
                {submitting ? '...' : t(locale, 'phone.verifyBtn')}
              </button>

              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                <button
                  type="button"
                  className="lp-btn-ghost"
                  onClick={() => {
                    setStep('phone');
                    setErrorMsg(null);
                  }}
                >
                  {t(locale, 'phone.changeNumberBtn')}
                </button>
                <button
                  type="button"
                  className="lp-btn-ghost"
                  disabled={submitting || cooldownLeftSec > 0}
                  onClick={(e) => void handleRequestOTP(e)}
                >
                  {cooldownLeftSec > 0
                    ? `${t(locale, 'phone.resendBtn')} (${cooldownLeftSec}s)`
                    : t(locale, 'phone.resendBtn')}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
