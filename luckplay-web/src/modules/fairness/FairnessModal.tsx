import { useEffect, useState } from 'react';
import { ApiError, webApi, type DrawFairnessDTO, type SeedsResponse } from '../../app/api';
import { useApp } from '../../app/store';
import { t } from '../../i18n';
import {
  deriveProvablyFairTicket,
  FAIRNESS_ALGO_ID,
  resolveTicketInPool,
  sha256Hex,
} from './verify';

interface FairnessModalProps {
  open: boolean;
  initialDrawId?: string | null;
  onClose: () => void;
}

interface VerifiedHitRow {
  nonce: number;
  recordedTicket: number;
  computedTicket: number;
  recordedSku: string;
  computedSku: string;
  matched: boolean;
  hmacHex: string;
}

export function FairnessModal({ open, initialDrawId, onClose }: FairnessModalProps) {
  const { locale, user, openAuthModal } = useApp();
  const [tab, setTab] = useState<'seeds' | 'verify'>(initialDrawId ? 'verify' : 'seeds');
  const [seeds, setSeeds] = useState<SeedsResponse | null>(null);
  const [clientInput, setClientInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const [drawIdInput, setDrawIdInput] = useState(initialDrawId ?? '');
  const [fairnessData, setFairnessData] = useState<DrawFairnessDTO | null>(null);
  const [hashMatched, setHashMatched] = useState<boolean | null>(null);
  const [verifiedRows, setVerifiedRows] = useState<VerifiedHitRow[]>([]);

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    if (initialDrawId) {
      setTab('verify');
      setDrawIdInput(initialDrawId);
    } else {
      setTab('seeds');
    }
  }, [open, initialDrawId]);

  useEffect(() => {
    if (!open || !user) return;
    void loadSeeds();
    if (initialDrawId) {
      void loadDrawFairness(initialDrawId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, user, initialDrawId]);

  async function loadSeeds() {
    try {
      const res = await webApi.getFairnessSeeds();
      setSeeds(res);
      setClientInput(res.active.client_seed);
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof ApiError ? err.message : String(err) });
    }
  }

  async function loadDrawFairness(targetDrawId: string) {
    const cleanId = targetDrawId.trim();
    if (!cleanId) return;
    setBusy(true);
    setNotice(null);
    setHashMatched(null);
    setVerifiedRows([]);
    try {
      const dto = await webApi.getDrawFairness(cleanId);
      setFairnessData(dto);
      if (dto.seed_status === 'REVEALED' && dto.server_seed_plain) {
        await runOfflineVerify(dto);
      }
    } catch (err) {
      setFairnessData(null);
      setNotice({ kind: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function runOfflineVerify(dto: DrawFairnessDTO) {
    if (!dto.server_seed_plain) return;
    const computedHash = await sha256Hex(dto.server_seed_plain);
    setHashMatched(computedHash.toLowerCase() === dto.server_seed_hash.toLowerCase());

    const rows: VerifiedHitRow[] = [];
    for (const h of dto.hits) {
      const derived = await deriveProvablyFairTicket(dto.server_seed_plain, dto.client_seed, h.draw_nonce);
      const poolMatch = resolveTicketInPool(dto.pool_items, derived.ticket);
      const matched =
        derived.ticket === h.ticket_no &&
        poolMatch !== null &&
        poolMatch.sku_id === h.sku_id;
      rows.push({
        nonce: h.draw_nonce,
        recordedTicket: h.ticket_no,
        computedTicket: derived.ticket,
        recordedSku: h.sku_name,
        computedSku: poolMatch?.sku_name ?? '—',
        matched,
        hmacHex: derived.hmacHex,
      });
    }
    setVerifiedRows(rows);
  }

  async function handleSaveClientSeed() {
    if (!clientInput.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const updated = await webApi.updateClientSeed(clientInput.trim());
      setSeeds((prev) => (prev ? { ...prev, active: updated } : prev));
      setNotice({ kind: 'ok', text: t(locale, 'fairness.clientSeedSaved') });
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  async function handleRotateSeed() {
    setBusy(true);
    setNotice(null);
    try {
      const rot = await webApi.rotateFairnessSeed();
      setSeeds((prev) => ({
        algo_id: rot.algo_id,
        active: rot.active,
        history: [rot.revealed, ...(prev?.history ?? [])],
      }));
      setClientInput(rot.active.client_seed);
      setNotice({ kind: 'ok', text: t(locale, 'fairness.seedRotated') });
      if (drawIdInput.trim()) {
        await loadDrawFairness(drawIdInput.trim());
      }
    } catch (err) {
      setNotice({ kind: 'err', text: err instanceof ApiError ? err.message : String(err) });
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div className="lp-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="lp-fairness-modal" onClick={(e) => e.stopPropagation()}>
        <div className="lp-modal-head">
          <div>
            <h2>{t(locale, 'fairness.title')}</h2>
            <p className="lp-muted mono">{FAIRNESS_ALGO_ID}</p>
          </div>
          <button type="button" className="lp-icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        {!user ? (
          <div className="lp-empty-box">
            <p>{t(locale, 'fairness.loginHint')}</p>
            <button
              type="button"
              className="lp-btn lp-btn-primary"
              onClick={() => {
                onClose();
                openAuthModal();
              }}
            >
              {t(locale, 'auth.signIn')}
            </button>
          </div>
        ) : (
          <>
            <div className="lp-tabs-bar">
              <button
                type="button"
                className={`lp-tab-btn${tab === 'seeds' ? ' is-active' : ''}`}
                onClick={() => setTab('seeds')}
              >
                {t(locale, 'fairness.tabSeeds')}
              </button>
              <button
                type="button"
                className={`lp-tab-btn${tab === 'verify' ? ' is-active' : ''}`}
                onClick={() => setTab('verify')}
              >
                {t(locale, 'fairness.tabVerify')}
              </button>
            </div>

            {notice && (
              <div className={`lp-banner ${notice.kind === 'ok' ? 'is-ok' : 'is-err'}`}>
                {notice.text}
              </div>
            )}

            {tab === 'seeds' && seeds && (
              <div className="lp-fairness-body">
                <div className="lp-field-card">
                  <div className="lp-field-label">{t(locale, 'fairness.activeHash')}</div>
                  <div className="lp-code-box mono">{seeds.active.server_seed_hash}</div>
                  <div className="lp-field-meta">
                    <span>{t(locale, 'fairness.nextNonce')}: <strong className="num">{seeds.active.next_nonce}</strong></span>
                    <span className="lp-pill-ok">{t(locale, 'fairness.activeHidden')}</span>
                  </div>
                </div>

                <div className="lp-field-card">
                  <label className="lp-field-label" htmlFor="lp-client-seed-input">
                    {t(locale, 'fairness.clientSeed')}
                  </label>
                  <div className="lp-inline-form">
                    <input
                      id="lp-client-seed-input"
                      className="lp-input mono"
                      value={clientInput}
                      maxLength={64}
                      onChange={(e) => setClientInput(e.target.value)}
                    />
                    <button
                      type="button"
                      className="lp-btn lp-btn-secondary"
                      disabled={busy}
                      onClick={() => void handleSaveClientSeed()}
                    >
                      {t(locale, 'fairness.saveClientSeed')}
                    </button>
                  </div>
                </div>

                <div className="lp-rotate-box">
                  <p className="lp-muted">{t(locale, 'fairness.rotateDesc')}</p>
                  <button
                    type="button"
                    className="lp-btn lp-btn-primary"
                    disabled={busy}
                    onClick={() => void handleRotateSeed()}
                  >
                    {t(locale, 'fairness.rotateBtn')}
                  </button>
                </div>

                {seeds.history.length > 0 && (
                  <div className="lp-seed-history">
                    <h3>{t(locale, 'fairness.revealedHistory')}</h3>
                    {seeds.history.map((h) => (
                      <div key={h.id} className="lp-history-item">
                        <div className="lp-history-row">
                          <span className="lp-muted">{t(locale, 'fairness.serverPlain')}</span>
                          <code className="mono">{h.server_seed_plain}</code>
                        </div>
                        <div className="lp-history-row">
                          <span className="lp-muted">SHA-256</span>
                          <code className="mono">{h.server_seed_hash}</code>
                        </div>
                        <div className="lp-history-row">
                          <span className="lp-muted">{t(locale, 'fairness.totalNonces')}</span>
                          <span className="num">{h.next_nonce}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'verify' && (
              <div className="lp-fairness-body">
                <div className="lp-inline-form">
                  <input
                    className="lp-input mono"
                    placeholder={t(locale, 'fairness.drawIdPlaceholder')}
                    value={drawIdInput}
                    onChange={(e) => setDrawIdInput(e.target.value)}
                  />
                  <button
                    type="button"
                    className="lp-btn lp-btn-primary"
                    disabled={busy || !drawIdInput.trim()}
                    onClick={() => void loadDrawFairness(drawIdInput)}
                  >
                    {t(locale, 'fairness.verifyBtn')}
                  </button>
                </div>

                {fairnessData && (
                  <div className="lp-verify-card">
                    <div className="lp-verify-meta">
                      <div>
                        <span className="lp-muted">{t(locale, 'fairness.orderNo')}</span>
                        <strong className="mono">{fairnessData.order_no}</strong>
                      </div>
                      <div>
                        <span className="lp-muted">{t(locale, 'fairness.poolVersion')}</span>
                        <strong className="num">v{fairnessData.pool_version_no}</strong>
                      </div>
                      <div>
                        <span className="lp-muted">Pool SHA-256</span>
                        <code className="mono">{fairnessData.pool_hash.slice(0, 20)}…</code>
                      </div>
                    </div>

                    {fairnessData.seed_status !== 'REVEALED' || !fairnessData.server_seed_plain ? (
                      <div className="lp-banner is-warn">
                        <div>{t(locale, 'fairness.rotateToVerify')}</div>
                        <button
                          type="button"
                          className="lp-btn lp-btn-primary"
                          disabled={busy}
                          onClick={() => void handleRotateSeed()}
                        >
                          {t(locale, 'fairness.rotateNowBtn')}
                        </button>
                      </div>
                    ) : (
                      <>
                        <div className={`lp-banner ${hashMatched ? 'is-ok' : 'is-err'}`}>
                          {hashMatched ? t(locale, 'fairness.hashPass') : t(locale, 'fairness.hashFail')}
                        </div>
                        <div className="lp-verify-table-wrap">
                          <table className="lp-verify-table">
                            <thead>
                              <tr>
                                <th>Nonce</th>
                                <th>{t(locale, 'fairness.recordedTicket')}</th>
                                <th>{t(locale, 'fairness.computedTicket')}</th>
                                <th>{t(locale, 'fairness.cardResult')}</th>
                                <th>{t(locale, 'fairness.status')}</th>
                              </tr>
                            </thead>
                            <tbody>
                              {verifiedRows.map((row) => (
                                <tr key={row.nonce}>
                                  <td className="num">{row.nonce}</td>
                                  <td className="num">{row.recordedTicket.toLocaleString()}</td>
                                  <td className="num">{row.computedTicket.toLocaleString()}</td>
                                  <td>{row.computedSku}</td>
                                  <td>
                                    <span className={row.matched ? 'lp-pill-ok' : 'lp-pill-err'}>
                                      {row.matched ? t(locale, 'fairness.matchOk') : t(locale, 'fairness.matchFail')}
                                    </span>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
