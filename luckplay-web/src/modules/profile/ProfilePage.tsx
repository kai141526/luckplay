import React, { useCallback, useEffect, useState } from 'react';
import { ApiError, webApi, type PlayerProfileDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { PIXEL_AVATAR_PRESETS, renderPixelAvatarDataURI } from './pixelAvatars';

export function ProfilePage() {
  const { locale, user, accountEpoch, openAuthModal, verificationStatus, openPhoneVerifyModal, refreshProfile } = useApp();

  const [profile, setProfile] = useState<PlayerProfileDTO | null>(null);
  const [nickname, setNickname] = useState('');
  const [avatarKind, setAvatarKind] = useState<'PRESET' | 'UPLOAD'>('PRESET');
  const [selectedPreset, setSelectedPreset] = useState('px-01');
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Two-step email change state (wiped completely on accountEpoch switch)
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [currentEmail, setCurrentEmail] = useState('');
  const [oldCode, setOldCode] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [changeToken, setChangeToken] = useState('');
  const [newCode, setNewCode] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailNotice, setEmailNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const loadProfile = useCallback(async () => {
    if (!user) {
      setProfile(null);
      return;
    }
    try {
      const p = await webApi.getProfile();
      setProfile(p);
      setNickname(p.nickname ?? '');
      setAvatarKind(p.avatar_kind === 'UPLOAD' ? 'UPLOAD' : 'PRESET');
      setSelectedPreset(p.avatar_preset_id || 'px-01');
    } catch {
      // ignore
    }
  }, [user]);

  useEffect(() => {
    setProfile(null);
    setNickname('');
    setNotice(null);
    setStep(1);
    setCurrentEmail('');
    setOldCode('');
    setNewEmail('');
    setChangeToken('');
    setNewCode('');
    setEmailNotice(null);
    void loadProfile();
  }, [accountEpoch, user, loadProfile]);

  if (!user) {
    return (
      <section className="lp-card" style={{ maxWidth: 640, margin: '0 auto', textAlign: 'center' }}>
        <h1 style={{ marginTop: 0 }}>{t(locale, 'profile.title')}</h1>
        <p style={{ color: 'var(--ink-muted)' }}>{t(locale, 'profile.subtitle')}</p>
        <button type="button" className="lp-btn-primary" onClick={openAuthModal}>
          {t(locale, 'auth.signIn')}
        </button>
      </section>
    );
  }

  const avatarSrc =
    avatarKind === 'UPLOAD' && profile?.avatar_media_url
      ? profile.avatar_media_url
      : renderPixelAvatarDataURI(selectedPreset);

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setNotice(null);
    try {
      const payload =
        avatarKind === 'PRESET'
          ? { nickname, avatar_kind: 'PRESET' as const, avatar_preset_id: selectedPreset }
          : { nickname };
      const updated = await webApi.updateProfile(payload);
      setProfile(updated);
      setAvatarKind(updated.avatar_kind === 'UPLOAD' ? 'UPLOAD' : 'PRESET');
      setNotice({ kind: 'ok', text: t(locale, 'profile.savedNotice') });
      void refreshProfile();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof ApiError ? err.message : t(locale, 'err.generic') });
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || uploading) return;
    setUploading(true);
    setNotice(null);
    try {
      const updated = await webApi.uploadProfileAvatar(file);
      setProfile(updated);
      setAvatarKind('UPLOAD');
      setNotice({ kind: 'ok', text: t(locale, 'profile.savedNotice') });
      void refreshProfile();
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof ApiError ? err.message : t(locale, 'err.generic') });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  }

  async function handleStartEmail(e: React.FormEvent) {
    e.preventDefault();
    if (emailBusy) return;
    setEmailBusy(true);
    setEmailNotice(null);
    try {
      await webApi.startEmailChange(currentEmail.trim(), locale);
      setStep(2);
    } catch (err) {
      setEmailNotice({ kind: 'err', text: err instanceof ApiError ? err.message : t(locale, 'err.generic') });
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleVerifyOld(e: React.FormEvent) {
    e.preventDefault();
    if (emailBusy) return;
    setEmailBusy(true);
    setEmailNotice(null);
    try {
      const res = await webApi.verifyOldEmailChange({
        current_email: currentEmail.trim(),
        old_code: oldCode.trim(),
        new_email: newEmail.trim(),
        locale,
      });
      setChangeToken(res.change_token);
      setStep(3);
    } catch (err) {
      setEmailNotice({ kind: 'err', text: err instanceof ApiError ? err.message : t(locale, 'err.generic') });
    } finally {
      setEmailBusy(false);
    }
  }

  async function handleVerifyNew(e: React.FormEvent) {
    e.preventDefault();
    if (emailBusy) return;
    setEmailBusy(true);
    setEmailNotice(null);
    try {
      await webApi.verifyNewEmailChange({
        change_token: changeToken,
        new_email: newEmail.trim(),
        new_code: newCode.trim(),
      });
      setEmailNotice({ kind: 'ok', text: t(locale, 'profile.emailChangedOk') });
      setStep(1);
      setCurrentEmail('');
      setOldCode('');
      setNewEmail('');
      setNewCode('');
      setChangeToken('');
    } catch (err) {
      setEmailNotice({ kind: 'err', text: err instanceof ApiError ? err.message : t(locale, 'err.generic') });
    } finally {
      setEmailBusy(false);
    }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <section className="lp-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <img
            src={avatarSrc}
            alt="Avatar"
            style={{ width: 64, height: 64, borderRadius: 14, border: '1px solid var(--border-strong)', objectFit: 'cover' }}
          />
          <div>
            <h1 style={{ margin: '0 0 4px', fontSize: 22 }}>{profile?.display_name ?? user.public_uid}</h1>
            <div className="mono" style={{ fontSize: 13, color: 'var(--ink-muted)' }}>
              UID: {user.public_uid} · {user.site_code}
            </div>
          </div>
        </div>

        {profile?.nickname_hidden && (
          <div className="lp-banner-warn" style={{ marginTop: 14 }}>
            {t(locale, 'profile.nicknameHiddenWarn', { reason: profile.nickname_hidden_reason || 'Policy' })}
          </div>
        )}
        {notice && (
          <div className={notice.kind === 'ok' ? 'lp-banner-ok' : 'lp-banner-err'} style={{ marginTop: 14 }}>
            {notice.text}
          </div>
        )}

        <form onSubmit={handleSaveProfile} style={{ marginTop: 18, display: 'grid', gap: 16 }}>
          <div className="lp-field" style={{ maxWidth: 420 }}>
            <label htmlFor="lp-prof-nick">{t(locale, 'profile.nicknameLabel')}</label>
            <input
              id="lp-prof-nick"
              className="lp-input"
              maxLength={32}
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder={t(locale, 'profile.nicknamePlaceholder')}
            />
          </div>

          <div>
            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>{t(locale, 'profile.avatarTitle')}</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(56px, 1fr))', gap: 8 }}>
              {PIXEL_AVATAR_PRESETS.map((p) => {
                const active = selectedPreset === p.id && avatarKind !== 'UPLOAD';
                return (
                  <button
                    key={p.id}
                    type="button"
                    title={p.label}
                    onClick={() => {
                      setSelectedPreset(p.id);
                      setAvatarKind('PRESET');
                    }}
                    style={{
                      padding: 4,
                      borderRadius: 10,
                      border: active ? '2px solid var(--accent)' : '1px solid var(--border-subtle)',
                      background: 'var(--bg-tile)',
                      cursor: 'pointer',
                    }}
                  >
                    <img
                      src={renderPixelAvatarDataURI(p.id)}
                      alt={p.label}
                      style={{ width: '100%', aspectRatio: '1/1', borderRadius: 6, display: 'block' }}
                    />
                  </button>
                );
              })}
            </div>
            <div style={{ marginTop: 10 }}>
              <label className="lp-pill" style={{ cursor: 'pointer', display: 'inline-block' }}>
                {uploading ? '...' : t(locale, 'profile.uploadAvatar')}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleAvatarUpload}
                  style={{ display: 'none' }}
                />
              </label>
            </div>
          </div>

          <div>
            <button type="submit" className="lp-btn-primary" disabled={saving}>
              {saving ? '...' : t(locale, 'profile.saveBtn')}
            </button>
          </div>
        </form>
      </section>

      {/* Two-Step Email Change */}
      <section className="lp-card">
        <h2 style={{ margin: '0 0 10px', fontSize: 18 }}>{t(locale, 'profile.emailTitle')}</h2>
        {profile?.has_inflight_cashout && (
          <div className="lp-banner-warn" style={{ marginBottom: 12 }}>
            {t(locale, 'profile.emailLockedCashout')}
          </div>
        )}
        {emailNotice && (
          <div className={emailNotice.kind === 'ok' ? 'lp-banner-ok' : 'lp-banner-err'} style={{ marginBottom: 12 }}>
            {emailNotice.text}
          </div>
        )}

        {step === 1 && (
          <form onSubmit={handleStartEmail} style={{ display: 'grid', gap: 12, maxWidth: 420 }}>
            <div className="lp-field">
              <label htmlFor="lp-chg-cur">{t(locale, 'profile.currentEmailLabel')}</label>
              <input
                id="lp-chg-cur"
                type="email"
                className="lp-input"
                required
                disabled={emailBusy || Boolean(profile?.has_inflight_cashout)}
                value={currentEmail}
                onChange={(e) => setCurrentEmail(e.target.value)}
              />
            </div>
            <button type="submit" className="lp-btn-primary" disabled={emailBusy || Boolean(profile?.has_inflight_cashout)}>
              {emailBusy ? '...' : t(locale, 'profile.sendOldOtp')}
            </button>
          </form>
        )}

        {step === 2 && (
          <form onSubmit={handleVerifyOld} style={{ display: 'grid', gap: 12, maxWidth: 420 }}>
            <div className="lp-field">
              <label htmlFor="lp-chg-oldotp">{t(locale, 'profile.oldOtpLabel')}</label>
              <input
                id="lp-chg-oldotp"
                className="lp-input mono"
                required
                maxLength={6}
                value={oldCode}
                onChange={(e) => setOldCode(e.target.value)}
              />
            </div>
            <div className="lp-field">
              <label htmlFor="lp-chg-new">{t(locale, 'profile.newEmailLabel')}</label>
              <input
                id="lp-chg-new"
                type="email"
                className="lp-input"
                required
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
              />
            </div>
            <button type="submit" className="lp-btn-primary" disabled={emailBusy}>
              {emailBusy ? '...' : t(locale, 'profile.verifyOldBtn')}
            </button>
          </form>
        )}

        {step === 3 && (
          <form onSubmit={handleVerifyNew} style={{ display: 'grid', gap: 12, maxWidth: 420 }}>
            <div className="lp-field">
              <label htmlFor="lp-chg-newotp">{t(locale, 'profile.newOtpLabel')}</label>
              <input
                id="lp-chg-newotp"
                className="lp-input mono"
                required
                maxLength={6}
                value={newCode}
                onChange={(e) => setNewCode(e.target.value)}
              />
            </div>
            <button type="submit" className="lp-btn-primary" disabled={emailBusy}>
              {emailBusy ? '...' : t(locale, 'profile.completeEmailBtn')}
            </button>
          </form>
        )}
      </section>

      <section className="lp-card" style={{ marginTop: 18 }}>
        <h2 style={{ marginTop: 0, fontSize: 18 }}>{t(locale, 'phone.profileSectionTitle')}</h2>
        <p style={{ color: 'var(--ink-muted)', fontSize: 13, marginTop: 4 }}>
          {t(locale, 'phone.profileSectionDesc')}
        </p>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ fontSize: 14 }}>
            {verificationStatus?.phone_verified ? (
              <span>
                ✅ <strong>{verificationStatus.phone_masked || '+** Verified'}</strong>
              </span>
            ) : (
              <span style={{ color: '#f59e0b' }}>
                ⚠️ {t(locale, 'phone.unverifiedStatus')}
              </span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="lp-btn-primary"
              onClick={() => openPhoneVerifyModal(verificationStatus?.phone_verified ? 'reauth' : 'bind')}
            >
              {verificationStatus?.phone_verified ? t(locale, 'phone.reauthBtn') : t(locale, 'phone.verifyNowBtn')}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
