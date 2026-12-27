import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { SlabCardView, type CardRenderMode } from './renderKit';

export interface CardInspectTag {
  label: string;
  highlight?: boolean;
  mono?: boolean;
}

export interface CardInspectModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  frontImageUrl: string;
  backImageUrl?: string;
  renderMode: CardRenderMode;
  gradeEntity?: string;
  gradeScore?: number;
  gradeLabel?: string;
  tierKey?: 'base' | 'rare' | 'epic' | 'chase';
  year?: string;
  series?: string;
  printing?: string;
  tags?: CardInspectTag[];
  fmvLabel?: string;
  fmvText?: string;
  noteText?: string;
  hintText?: string;
  flipFrontLabel?: string;
  flipBackLabel?: string;
  footerAction?: ReactNode;
}

const FLIP_SVG = (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M6 8V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v8m0 5v1a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-6" />
    <path d="M3.7 9.4C2.6 10 2 10.8 2 11.6 2 14 6.5 16 12 16s10-2 10-4.4c0-.7-.5-1.4-1.3-2m-10 3.6 3 2.8-3 2.6" />
  </svg>
);

export function CardInspectModal({
  open,
  onClose,
  title,
  frontImageUrl,
  backImageUrl,
  renderMode,
  gradeEntity,
  gradeScore,
  gradeLabel,
  tierKey = 'base',
  year,
  series,
  printing,
  tags = [],
  fmvLabel = 'FMV',
  fmvText,
  noteText,
  hintText = '移动鼠标或拖动倾斜卡片',
  flipFrontLabel = '查看正面',
  flipBackLabel = '查看背面',
  footerAction,
}: CardInspectModalProps) {
  const [showBack, setShowBack] = useState(false);
  const [tiltUsed, setTiltUsed] = useState(false);
  const [tilting, setTilting] = useState(false);
  const rigRef = useRef<HTMLDivElement | null>(null);
  const uid = useId().replace(/:/g, '');

  const hasBack = Boolean(backImageUrl && backImageUrl.trim());
  const isRaw = renderMode === 'DIRECT_PHOTO';

  useEffect(() => {
    if (!open) return;
    setShowBack(false);
    setTilting(false);
    if (rigRef.current) {
      rigRef.current.style.setProperty('--prx', '0deg');
      rigRef.current.style.setProperty('--pry', '0deg');
      rigRef.current.style.setProperty('--pgx', '50%');
      rigRef.current.style.setProperty('--pgy', '50%');
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    }
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose, title]);

  if (!open) return null;

  function applyTilt(nx: number, ny: number) {
    const cx = Math.max(-1, Math.min(1, nx));
    const cy = Math.max(-1, Math.min(1, ny));
    const rig = rigRef.current;
    if (!rig) return;
    setTilting(true);
    if (!tiltUsed) setTiltUsed(true);
    rig.style.setProperty('--prx', `${(-cy * 15).toFixed(2)}deg`);
    rig.style.setProperty('--pry', `${(cx * 17).toFixed(2)}deg`);
    rig.style.setProperty('--pgx', `${Math.round(50 + cx * 42)}%`);
    rig.style.setProperty('--pgy', `${Math.round(50 + cy * 42)}%`);
  }

  function resetTilt() {
    setTilting(false);
    const rig = rigRef.current;
    if (!rig) return;
    rig.style.setProperty('--prx', '0deg');
    rig.style.setProperty('--pry', '0deg');
    rig.style.setProperty('--pgx', '50%');
    rig.style.setProperty('--pgy', '50%');
  }

  function handlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
    applyTilt(nx, ny);
  }

  const orbitId = `lp-vi-rim-${uid}`;

  return (
    <div
      className="lp-modal-backdrop lp-vi-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={onClose}
    >
      <div className="lp-vi-card" data-tier={tierKey} onClick={(e) => e.stopPropagation()}>
        <div className="lp-vi-head">
          <h3 className="lp-vi-title">{title}</h3>
          <button
            type="button"
            className="lp-vi-close"
            onClick={onClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        {tags.length > 0 && (
          <div className="lp-vi-sub">
            {tags.map((tg, i) => (
              <span
                key={i}
                className={`lp-vi-tag${tg.highlight ? ' is-graded' : ''}${tg.mono ? ' mono' : ''}`}
              >
                {tg.label}
              </span>
            ))}
          </div>
        )}

        <div className="lp-vi-view">
          <div
            className={`lp-vi-arena${tilting ? ' is-tilting' : ''}`}
            onPointerMove={handlePointerMove}
            onPointerLeave={resetTilt}
            onPointerCancel={resetTilt}
          >
            <div ref={rigRef} className={`lp-vi-rig${tilting ? ' is-active-tilt' : ''}`}>
              <div className="lp-vi-shadow" aria-hidden="true" />
              <div className="lp-vi-object">
                <span
                  className={`lp-optical-frame lp-vi-optical${isRaw ? ' is-raw-card' : ''}`}
                  data-finish={tierKey}
                >
                  <SlabCardView
                    frontImageUrl={frontImageUrl}
                    backImageUrl={backImageUrl}
                    showBack={showBack}
                    renderMode={renderMode}
                    gradeEntity={gradeEntity}
                    gradeScore={gradeScore}
                    gradeLabel={gradeLabel}
                    title={title}
                    year={year}
                    series={series}
                    printing={printing}
                    size="inspector"
                    allowFlip={false}
                  />
                  <span className="lp-optical-facet" aria-hidden="true" />
                  <svg className="lp-optical-orbit" aria-hidden="true" focusable="false">
                    <defs>
                      <rect id={orbitId} x="0" y="0" width="100%" height="100%" rx="10" ry="10" pathLength="100" />
                    </defs>
                    <g className="lp-optical-beam" strokeLinecap="round" fill="none">
                      <use href={`#${orbitId}`} stroke="var(--lp-ray)" strokeWidth="4" strokeOpacity="0.30" strokeDasharray="15 39 7 39" />
                      <use href={`#${orbitId}`} stroke="var(--lp-ray)" strokeWidth="2.4" strokeOpacity="0.62" strokeDasharray="10 42 5 43" />
                      <use href={`#${orbitId}`} stroke="white" strokeWidth="1.4" strokeOpacity="0.85" strokeDasharray="7 44 3 46" />
                      <use href={`#${orbitId}`} stroke="white" strokeWidth="2.2" strokeDasharray="3 97" />
                    </g>
                  </svg>
                </span>
                <div className="lp-vi-holo-sheen" aria-hidden="true" />
              </div>
            </div>

            {hintText && (
              <div className={`lp-vi-hint${tiltUsed ? ' is-used' : ''}`}>{hintText}</div>
            )}

            {hasBack && (
              <button
                type="button"
                className="lp-vi-turn"
                onClick={(e) => {
                  e.stopPropagation();
                  setShowBack((b) => !b);
                }}
                aria-label={showBack ? flipFrontLabel : flipBackLabel}
                title={showBack ? flipFrontLabel : flipBackLabel}
              >
                {FLIP_SVG}
              </button>
            )}
          </div>
        </div>

        {(fmvText || noteText || footerAction) && (
          <div className="lp-vi-info">
            {fmvText && (
              <div className="lp-vi-value-row">
                <span className="lp-vi-fmv-lbl">{fmvLabel}</span>
                <strong className={`lp-vi-fmv-val num${tierKey === 'chase' ? ' is-chase' : ''}`}>
                  {fmvText}
                </strong>
              </div>
            )}
            {(noteText || footerAction) && (
              <div className="lp-vi-foot-row">
                {noteText && <p className="lp-vi-note">{noteText}</p>}
                {footerAction && <div className="lp-vi-foot-action">{footerAction}</div>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
