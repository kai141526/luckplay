import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { webApi, type PublicPopupDTO } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import { isGuestPopupDismissed, markGuestPopupDismissed, sanitizeInternalRoute } from './notificationUtils';

export function AnnouncementPopupModal() {
  const { user, authChecked, bootstrap, locale } = useApp();
  const navigate = useNavigate();

  const [queue, setQueue] = useState<PublicPopupDTO[]>([]);
  const [siteLocalDate, setSiteLocalDate] = useState('');
  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!authChecked || !bootstrap) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = user ? await webApi.listUserPopups(locale) : await webApi.listPublicPopups(locale);
        if (cancelled) return;
        const localDate = res.site_local_date || '';
        const list = (res.items ?? []).filter((p) => {
          if (user) return true;
          return !isGuestPopupDismissed(bootstrap.site_code, p, localDate);
        });
        setSiteLocalDate(localDate);
        setQueue(list);
        setIdx(0);
      } catch {
        // never block storefront on popup fetch failure
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [authChecked, user?.id, bootstrap?.site_code, locale]);

  if (!bootstrap || queue.length === 0 || idx >= queue.length) {
    return null;
  }

  const current = queue[idx];
  const hasNext = idx + 1 < queue.length;
  const safeRoute = sanitizeInternalRoute(current.redirect_route);

  async function recordDismiss(p: PublicPopupDTO) {
    if (user) {
      try {
        await webApi.dismissPopup(p.id);
      } catch {
        // ignore transient dismiss errors
      }
    } else if (bootstrap) {
      markGuestPopupDismissed(bootstrap.site_code, p, siteLocalDate);
    }
  }

  async function handleDismiss() {
    setBusy(true);
    try {
      await recordDismiss(current);
      setIdx((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  async function handleCTA() {
    setBusy(true);
    try {
      await recordDismiss(current);
      setQueue([]);
      if (safeRoute) {
        navigate(safeRoute);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lp-popup-backdrop" role="dialog" aria-modal="true" aria-label={current.title} onClick={() => void handleDismiss()}>
      <div className="lp-popup-card" onClick={(e) => e.stopPropagation()}>
        {current.image_url && (
          <div className="lp-popup-hero">
            <img src={current.image_url} alt={current.title} />
          </div>
        )}
        <div className="lp-popup-body">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, color: 'var(--ink-muted)' }}>
            <span>
              {current.popup_code} · {idx + 1}/{queue.length}
            </span>
            <span>
              {current.display_frequency === 'DAILY_ONCE'
                ? t(locale, 'notif.popupDailyHint')
                : t(locale, 'notif.popupOnceHint')}
            </span>
          </div>
          <h3 style={{ margin: '6px 0 4px', fontSize: 18 }}>{current.title}</h3>
          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, color: 'var(--ink-muted)', whiteSpace: 'pre-line' }}>
            {current.body}
          </p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 14, flexWrap: 'wrap' }}>
            <button type="button" className="lp-pill" disabled={busy} onClick={() => void handleDismiss()}>
              {hasNext ? t(locale, 'notif.popupNext') : t(locale, 'notif.popupGotIt')}
            </button>
            {safeRoute && current.cta_label && (
              <button type="button" className="lp-btn-primary" disabled={busy} onClick={() => void handleCTA()}>
                {current.cta_label}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
