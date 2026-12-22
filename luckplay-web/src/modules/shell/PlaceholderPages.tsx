import { useNavigate } from 'react-router';
import { useApp } from '../../app/store';
import { t } from '../../i18n';

function SectionPlaceholder({ titleKey, descKey }: { titleKey: string; descKey: string }) {
  const { locale, user, openAuthModal } = useApp();
  const navigate = useNavigate();

  return (
    <section className="lp-card" style={{ display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 760 }}>
      <h1 style={{ margin: 0, fontSize: 26 }}>{t(locale, titleKey)}</h1>
      <p style={{ margin: 0, color: 'var(--ink-muted)', lineHeight: 1.6 }}>{t(locale, descKey)}</p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
        <button type="button" className="lp-btn-primary" onClick={() => navigate('/cashier')}>
          {t(locale, 'shell.goCashier')}
        </button>
        {!user && (
          <button type="button" className="lp-btn-secondary" onClick={openAuthModal}>
            {t(locale, 'auth.signIn')}
          </button>
        )}
      </div>
    </section>
  );
}

export function PacksPlaceholderPage() {
  return <SectionPlaceholder titleKey="shell.packsTitle" descKey="shell.packsDesc" />;
}

export function VaultPlaceholderPage() {
  return <SectionPlaceholder titleKey="shell.vaultTitle" descKey="shell.vaultDesc" />;
}

export function RewardsPlaceholderPage() {
  return <SectionPlaceholder titleKey="shell.rewardsTitle" descKey="shell.rewardsDesc" />;
}
