import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import {
  formatMinorAmount,
  webApi,
  type PublicPackSummary,
  type VaultItemDTO,
} from '../../app/api';
import { invalidateAfterVaultMutation } from '../../app/dataCache';
import { useApp } from '../../app/store';
import { t, type WebLocale } from '../../i18n';
import { notifyFriendlyError } from '../../shared/errorHandler';
import { appMessage } from '../../shared/message';
import {
  getTierKey,
  getTierTiming,
  progress,
  resolveUnboxContainer,
  sampleUnboxTimeline,
  SlabCardView,
  type UnboxController,
  type UnboxRarityTier,
  type UnboxTierKey,
} from '../../shared/renderKit';
import { CardInspectModal } from '../../shared/CardInspectModal';
import { resolveTierRank } from '../fairness/verify';
import {
  fadeOutAudio,
  isAudioMuted,
  playBeat,
  playConfirm,
  playFlip,
  playFoilCharge,
  playRise,
  playShatter,
  playTierAmbient,
  playTierChord,
  playTierReveal,
  playValueTick,
  setAudioMuted,
  unlockAudio,
} from './audio';
import { getCollectorCardBackUri } from './cardBackDataUri';

export interface RevealStageProps {
  open: boolean;
  pack: PublicPackSummary;
  items: VaultItemDTO[];
  drawId?: string | null;
  orderNo?: string | null;
  isDemo: boolean;
  currency: string;
  displaySymbol: string;
  displayDecimals: number;
  onClose: () => void;
  onOpenFairness?: (drawId: string) => void;
  onDrawAgain?: () => void;
}

const GUARD_MS = 450;

function rollMinorAmount(targetMinor: number, p: number): number {
  if (p >= 1) return targetMinor;
  if (p <= 0) return 0;
  const target = targetMinor / 100;
  let val: number;
  if (target < 50) {
    val = target * (1 - Math.pow(1 - p, 2.4));
  } else {
    const waypoint = Math.min(target * 0.14, 99);
    if (p > 0.3) {
      val = target - (target - waypoint) * Math.pow((1 - p) / 0.7, 2.8);
    } else {
      const slope = (1.2 * (target - waypoint)) / Math.max(1, waypoint);
      const x = p / 0.3;
      const exp = Math.max(1.2, Math.min(8, (slope - 1.3) / 0.35));
      val = waypoint * (0.65 * x * x + 0.35 * Math.pow(x, exp));
    }
  }
  return Math.max(0, Math.min(targetMinor, Math.floor(val * 100)));
}

function extractYear(item: VaultItemDTO): string {
  const attrs = item.snapshot?.attributes;
  if (attrs && typeof attrs === 'object') {
    for (const key of ['year', 'release_year', 'releaseYear', 'card_year', 'print_year']) {
      const raw = attrs[key];
      const num = Number(raw);
      if (Number.isFinite(num) && num > 1990 && num < 2100) return String(Math.trunc(num));
    }
  }
  const sources = [item.sku_name, item.snapshot?.set_code, item.sku_code];
  for (const s of sources) {
    if (!s) continue;
    const m = String(s).match(/\b(199\d|20[0-3]\d)\b/);
    if (m) return m[1];
  }
  return '';
}

function extractCardRarity(item: VaultItemDTO): string {
  const attrs = item.snapshot?.attributes;
  if (attrs && typeof attrs === 'object') {
    for (const key of ['card_rarity', 'cardRarity', 'rarity']) {
      const raw = attrs[key];
      if (typeof raw === 'string' && raw.trim()) return raw.trim();
    }
  }
  const m = item.sku_name.match(/\b(SAR|SIR|CSR|CHR|UR|HR|SR|AR|SEC|SP|L|AA|Alt Art|Manga|Promo|VMAX|VSTAR)\b/i);
  return m ? m[1] : '';
}

function formatGradeText(item: VaultItemDTO, locale: WebLocale): { short: string; long: string } {
  const snap = item.snapshot;
  if (snap?.grade_entity) {
    let scoreStr = '';
    if (snap.grade_score !== undefined && snap.grade_score !== null) {
      const n = Number(snap.grade_score);
      const formatted = Number.isFinite(n) && n > 10 && n <= 100 ? (n / 10).toFixed(n % 10 === 0 ? 0 : 1) : String(snap.grade_score);
      scoreStr = ` ${formatted}`;
    }
    const short = `${snap.grade_entity}${scoreStr}`.trim();
    const long = snap.grade_label ? `${short} · ${snap.grade_label}` : short;
    return { short, long };
  }
  if (item.sku_type === 'RAW_CARD') {
    const raw = t(locale, 'reveal.rawCondition');
    return { short: raw.split(' · ')[0] || raw, long: raw };
  }
  const fallback = t(locale, `skuType.${item.sku_type}`);
  return { short: fallback, long: fallback };
}

function getTierDisplayLabel(tierKey: UnboxTierKey, locale: WebLocale): string {
  return t(locale, `reveal.tier_${tierKey}`);
}

const SOUND_ON_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M19.1 5a9.8 9.8 0 0 1 0 14" />
  </svg>
);

const SOUND_OFF_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
    <line x1="22" y1="9" x2="16" y2="15" />
    <line x1="16" y1="9" x2="22" y2="15" />
  </svg>
);

const SKIP_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 5 8 7-8 7V5Z" />
    <path d="M19 5v14" />
  </svg>
);

const CLOSE_ICON = (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </svg>
);

export function RevealStageModal({
  open,
  pack,
  items,
  drawId,
  orderNo,
  isDemo,
  currency,
  displaySymbol,
  displayDecimals,
  onClose,
  onOpenFairness,
  onDrawAgain,
}: RevealStageProps) {
  const { locale, refreshWalletAndTopups, refreshVaultCount, resolveIpLabel } = useApp();
  const navigate = useNavigate();

  const [cardIdx, setCardIdx] = useState(0);
  const [step, setStep] = useState<0 | 1 | 2 | 3 | 4 | 5 | 'sum'>(1);
  const [muted, setMuted] = useState(() => isAudioMuted());
  const [guardLocked, setGuardLocked] = useState(false);
  const [decisions, setDecisions] = useState<Record<string, 'buyback' | 'vault'>>({});
  const [stampingKind, setStampingKind] = useState<'buyback' | 'vault' | null>(null);
  const [sellingBusy, setSellingBusy] = useState<string | null>(null);
  const [sellMsg, setSellMsg] = useState<string | null>(null);
  const [sellErr, setSellErr] = useState<string | null>(null);
  const [inspectSummaryItem, setInspectSummaryItem] = useState<VaultItemDTO | null>(null);

  // DOM refs for 60fps imperative GPU+DOM frame synchronization (zero React re-render overhead per frame)
  const theaterRef = useRef<HTMLDivElement | null>(null);
  const glHostRef = useRef<HTMLDivElement | null>(null);
  const rigRef = useRef<HTMLDivElement | null>(null);
  const card3dRef = useRef<HTMLDivElement | null>(null);
  const faceRef = useRef<HTMLDivElement | null>(null);
  const reverseRef = useRef<HTMLDivElement | null>(null);
  const holoRef = useRef<HTMLDivElement | null>(null);
  const beatBoxRef = useRef<HTMLDivElement | null>(null);
  const beatLblRef = useRef<HTMLSpanElement | null>(null);
  const beatValRef = useRef<HTMLElement | null>(null);
  const valueNumRef = useRef<HTMLElement | null>(null);

  const controllerRef = useRef<UnboxController | null>(null);
  const rafRef = useRef<number>(0);
  const advanceTimerRef = useRef<number>(0);
  const guardTimerRef = useRef<number>(0);

  // Per-card playback state ref
  const animRef = useRef({
    idx: 0,
    tierRank: 0 as UnboxRarityTier,
    tierKey: 'base' as UnboxTierKey,
    length: 10.8,
    origin: 0,
    elapsed: 0,
    previous: -1,
    lastTick: -1,
    beat: -1,
    front: false,
    step: 0 as 0 | 1 | 2 | 3 | 4 | 5,
    frozen: false,
    exposed: false,
    fields: [
      ['', ''],
      ['', ''],
      ['', ''],
    ] as [string, string][],
    fmvMinor: 0,
  });

  const reducedMotion = useMemo(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }, []);

  const topTierRank = useMemo<UnboxRarityTier>(() => {
    let best: UnboxRarityTier = 0;
    for (const it of items) {
      const r = resolveTierRank(it.tier_code);
      if (r > best) best = r;
    }
    return best;
  }, [items]);

  const totalFmvMinor = useMemo(
    () => items.reduce((sum, it) => sum + (it.frozen_fmv_minor || 0), 0),
    [items],
  );

  const packConfig = useMemo(
    () => ({
      templateCode: pack.template_code,
      customMediaUrl: pack.cover_image_url || undefined,
      title: pack.display_name,
      showTitleOnCover: false,
      layers: pack.cover_config_json?.layers ?? [],
    }),
    [pack],
  );

  const packConfigKey = useMemo(
    () =>
      JSON.stringify({
        type: pack.unbox_container_type || 'FOIL_POUCH',
        templateCode: packConfig.templateCode,
        customMediaUrl: packConfig.customMediaUrl ?? '',
        layers: packConfig.layers,
      }),
    [pack.unbox_container_type, packConfig],
  );

  const collectorBackUri = useMemo(() => getCollectorCardBackUri(), []);

  const currentItem = items[cardIdx] ?? items[0];
  const currentRank: UnboxRarityTier = currentItem ? resolveTierRank(currentItem.tier_code) : 0;
  const currentTierKey: UnboxTierKey = getTierKey(currentRank);
  const isBareCard = currentItem ? currentItem.snapshot.card_render_mode === 'DIRECT_PHOTO' : false;

  const unsoldRealItems = useMemo(
    () => (isDemo ? [] : items.filter((it) => decisions[it.id] !== 'buyback')),
    [isDemo, items, decisions],
  );
  const unsoldCreditTotal = useMemo(
    () => unsoldRealItems.reduce((acc, it) => acc + it.compiled_max_credit_minor, 0),
    [unsoldRealItems],
  );

  const stopLoop = useCallback(() => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (advanceTimerRef.current) {
      window.clearTimeout(advanceTimerRef.current);
      advanceTimerRef.current = 0;
    }
    if (guardTimerRef.current) {
      window.clearTimeout(guardTimerRef.current);
      guardTimerRef.current = 0;
    }
  }, []);

  const renderFrameAt = useCallback(
    (now: number) => {
      rafRef.current = 0;
      const rootEl = theaterRef.current;
      const rigEl = rigRef.current;
      const cardEl = card3dRef.current;
      const faceEl = faceRef.current;
      const reverseEl = reverseRef.current;
      const holoEl = holoRef.current;
      const beatBoxEl = beatBoxRef.current;
      const beatLblEl = beatLblRef.current;
      const beatValEl = beatValRef.current;
      const valNumEl = valueNumRef.current;
      const ctrl = controllerRef.current;
      const A = animRef.current;

      if (!rootEl || !rigEl || !cardEl || !faceEl || !reverseEl) return;

      // Wait briefly while WebGL pack cover texture decodes on t === 0
      if (!A.frozen && ctrl?.loading && A.elapsed === 0) {
        A.origin = now;
        rafRef.current = window.requestAnimationFrame(renderFrameAt);
        return;
      }

      if (!A.frozen) {
        A.elapsed = Math.max(0, (now - A.origin) / 1000);
      }

      const done = reducedMotion || A.elapsed >= A.length - 0.000001;
      const seconds = reducedMotion ? A.length : A.elapsed;
      const s = sampleUnboxTimeline(seconds, A.tierRank, reducedMotion);

      if (reducedMotion) {
        s.slabAlpha = 1;
        s.flip = 1;
        s.beat = 0;
        s.beatAlpha = 0;
        s.spotAmt = 0.85;
        s.tierMix = 1;
        s.holo = 0;
        s.boltAmt = 0;
        s.waveT = -1;
        s.confettiT = -1;
      }

      // Beat 1 (Year/Set) -> Beat 2 (Grade) -> Beat 3 (Prize Tier)
      if (A.beat !== s.beat) {
        A.beat = s.beat;
        const field = A.fields[s.beat - 1] ?? ['', ''];
        if (beatLblEl) beatLblEl.textContent = field[0];
        if (beatValEl) beatValEl.textContent = field[1];
        if (beatBoxEl) beatBoxEl.dataset.n = String(s.beat);
      }
      if (beatBoxEl) {
        const field = A.fields[s.beat - 1] ?? ['', ''];
        beatBoxEl.style.opacity = field[0] || field[1] ? String(s.beatAlpha) : '0';
      }

      // Synchronize WebGL floor reflection, scrim & release slit with exact DOM card geometry
      const h = Math.max(1, rootEl.clientHeight);
      const cardH = rigEl.offsetHeight || h * 0.39;
      const cardW = rigEl.offsetWidth || cardH * 0.6;
      s.captionHalf = s.beat && beatBoxEl ? beatBoxEl.offsetWidth / (2 * h) : 0;
      const pedestal = Math.min(0.72, 1 - (cardH / 2 + 92) / h);
      const center = pedestal + (0.45 - pedestal) * s.flip;
      const edgeOn = Math.sin(Math.PI * s.flip);
      const lift = 1 + 0.07 * edgeOn;
      s.cardHalf = [(cardW * lift) / (2 * h), (cardH * lift) / (2 * h)];
      s.floorY = center + s.cardHalf[1] + 0.024;
      s.valueAlpha = progress(s.rollAt - 0.22, s.rollAt, seconds);

      if (!reducedMotion && ctrl) {
        ctrl.renderFrame(s);
      }

      // 3D Card Rig position, fade & 180-deg flip
      rigEl.style.top = `${100 * center}%`;
      rigEl.style.opacity = String(s.slabAlpha);
      const angle = 180 * (1 - s.flip);
      cardEl.style.transform = `scale3d(${lift}, ${lift}, ${lift}) rotateY(${angle}deg)`;
      cardEl.style.setProperty('--edge-flash', String(Math.max(0, 1 - Math.abs(angle - 90) / 15)));

      if (holoEl) {
        holoEl.style.opacity = String(s.holo);
        holoEl.style.backgroundPosition = `${210 - 340 * progress(s.rollAt - 0.2, s.rollAt + 0.66, seconds)}% 0`;
      }

      const front = s.flip >= 0.5;
      const exposure = front ? s.release : 0;
      if (exposure > 0 || A.exposed) {
        faceEl.style.setProperty('--release', String(0.81 * exposure));
        faceEl.style.setProperty('--focus', exposure > 0.02 ? `blur(${(exposure * 3.8).toFixed(2)}px)` : 'none');
        A.exposed = exposure > 0;
      }

      if (A.front !== front) {
        A.front = front;
        rootEl.classList.toggle('front-up', front);
        faceEl.setAttribute('aria-hidden', String(!front));
        reverseEl.setAttribute('aria-hidden', String(front));
      }

      // Odometer roll
      const rollP = reducedMotion ? 1 : progress(s.rollAt, A.length, seconds);
      rootEl.classList.toggle('rolling', seconds >= s.rollAt);
      if (valNumEl) {
        const displayMinor = rollMinorAmount(A.fmvMinor, rollP);
        valNumEl.textContent = formatMinorAmount(displayMinor, displayDecimals, displaySymbol, currency);
      }

      // Synchronized procedural Web Audio timeline cues
      if (!A.frozen && !reducedMotion) {
        const prev = A.previous;
        const tr = A.tierKey;
        const crossed = (v: number) => prev < v && s.t >= v && s.t - v < 0.55;
        if (crossed(0)) playFoilCharge(2.45);
        if (crossed(2.5)) playShatter();
        if (crossed(4.5)) playRise();
        if (crossed(4.85)) playBeat(1);
        if (crossed(6.35) || (A.tierRank === 3 && crossed(7.85))) playBeat(2);
        if (crossed(s.beat3)) {
          playBeat(3);
          playTierChord(tr);
          playTierAmbient(tr, 1, 0);
        }
        if (crossed(s.flipAt)) {
          playFlip();
          playTierReveal(tr);
        }
        if (rollP > 0 && rollP < 1 && now - A.lastTick >= 46) {
          playValueTick(rollP, false, tr);
          A.lastTick = now;
        }
        if (crossed(A.length)) {
          playValueTick(1, true, tr);
        }
      }
      A.previous = seconds;

      const nextStep: 1 | 2 | 3 | 4 | 5 = done ? 5 : s.step;
      if (nextStep !== A.step) {
        A.step = nextStep;
        rootEl.dataset.step = String(nextStep);
        rootEl.classList.toggle('is-locked', done);
        setStep(nextStep);
        if (done) {
          setGuardLocked(true);
          if (guardTimerRef.current) window.clearTimeout(guardTimerRef.current);
          guardTimerRef.current = window.setTimeout(() => {
            setGuardLocked(false);
          }, GUARD_MS);
        }
      }

      // Continue rendering subtle confetti & ambient spotlight for 2s after lock
      if (!A.frozen && (!done || (!reducedMotion && seconds < A.length + 2.4))) {
        rafRef.current = window.requestAnimationFrame(renderFrameAt);
      }
    },
    [currency, displayDecimals, displaySymbol, reducedMotion],
  );

  // Lock body scroll & mount single persistent WebGL2 scene while modal is open
  useEffect(() => {
    if (!open || items.length === 0) return;
    document.body.classList.add('lp-theater-open');

    const host = glHostRef.current;
    let ctrl: UnboxController | null = null;
    if (host && !reducedMotion) {
      const desc = resolveUnboxContainer(pack.unbox_container_type || 'FOIL_POUCH');
      if (desc.mount) {
        ctrl = desc.mount(host, {
          packConfig,
          onResize: () => {
            if (!rafRef.current && animRef.current.step !== 0) {
              renderFrameAt(performance.now());
            }
          },
        });
        controllerRef.current = ctrl;
      }
    }

    return () => {
      stopLoop();
      fadeOutAudio();
      ctrl?.destroy();
      if (controllerRef.current === ctrl) controllerRef.current = null;
      document.body.classList.remove('lp-theater-open');
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, packConfigKey, reducedMotion]);

  const startCardPlayback = useCallback(
    (idx: number, batch: VaultItemDTO[]) => {
      const item = batch[idx];
      if (!item) return;

      stopLoop();
      fadeOutAudio();
      setStampingKind(null);
      setGuardLocked(false);

      const tierRank = resolveTierRank(item.tier_code);
      const tierKey = getTierKey(tierRank);
      const timing = getTierTiming(tierKey);
      const yearStr = extractYear(item);
      const grade = formatGradeText(item, locale);
      const cardRarity = extractCardRarity(item);
      const tierLbl = getTierDisplayLabel(tierKey, locale);
      const tierBeatVal =
        cardRarity && cardRarity.length <= 14 && cardRarity.toLowerCase() !== tierLbl.toLowerCase()
          ? `${tierLbl} · ${cardRarity}`
          : tierLbl;

      const beat1: [string, string] = yearStr
        ? [t(locale, 'reveal.beatYear'), yearStr]
        : item.snapshot?.set_code
          ? [t(locale, 'reveal.beatSet'), item.snapshot.set_code]
          : [t(locale, 'reveal.beatSeries'), resolveIpLabel(item.ip_code)];

      const A = animRef.current;
      A.idx = idx;
      A.tierRank = tierRank;
      A.tierKey = tierKey;
      A.length = timing.length;
      A.origin = performance.now();
      A.elapsed = 0;
      A.previous = -1;
      A.lastTick = -1;
      A.beat = -1;
      A.front = false;
      A.step = 0;
      A.frozen = false;
      A.exposed = false;
      A.fmvMinor = item.frozen_fmv_minor || 0;
      A.fields = [beat1, [t(locale, 'reveal.beatGrade'), grade.long], [t(locale, 'reveal.beatTier'), tierBeatVal]];

      // Imperatively reset DOM visuals immediately so 2nd/3rd plays start cleanly at Step 1
      if (theaterRef.current) {
        theaterRef.current.dataset.tier = tierKey;
        theaterRef.current.dataset.step = '1';
        theaterRef.current.classList.remove('front-up', 'rolling', 'is-locked');
      }
      if (rigRef.current) {
        rigRef.current.style.opacity = '0';
        rigRef.current.style.top = '72%';
      }
      if (beatBoxRef.current) {
        beatBoxRef.current.style.opacity = '0';
        beatBoxRef.current.dataset.n = '0';
      }
      if (holoRef.current) {
        holoRef.current.style.opacity = '0';
      }
      if (faceRef.current) {
        faceRef.current.style.setProperty('--release', '0');
        faceRef.current.style.setProperty('--focus', 'none');
      }

      setStep(1);
      rafRef.current = window.requestAnimationFrame(renderFrameAt);
    },
    [locale, renderFrameAt, resolveIpLabel, stopLoop],
  );

  // Start a brand-new ceremony session unconditionally whenever `open` becomes true or `items` changes
  useEffect(() => {
    if (!open || items.length === 0) {
      stopLoop();
      return;
    }
    setCardIdx(0);
    setDecisions({});
    setStampingKind(null);
    setSellingBusy(null);
    setSellMsg(null);
    setSellErr(null);
    setInspectSummaryItem(null);

    startCardPlayback(0, items);
    return () => {
      stopLoop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, items]);

  const advanceToCard = useCallback(
    (nextIdx: number) => {
      setCardIdx(nextIdx);
      startCardPlayback(nextIdx, items);
    },
    [items, startCardPlayback],
  );

  const openSummarySheet = useCallback(() => {
    stopLoop();
    fadeOutAudio();
    setStep('sum');
    if (theaterRef.current) {
      theaterRef.current.dataset.step = 'sum';
      theaterRef.current.dataset.tier = getTierKey(topTierRank);
    }
  }, [stopLoop, topTierRank]);

  const skipCurrentCard = useCallback(() => {
    if (step === 'sum' || stampingKind) return;
    const A = animRef.current;
    if (A.step < 5) {
      stopLoop();
      fadeOutAudio();
      A.frozen = true;
      A.elapsed = A.length;
      A.previous = A.length;
      renderFrameAt(performance.now());
      playValueTick(1, true, A.tierKey);
      return;
    }
    if (A.step === 5 && !guardLocked) {
      if (cardIdx + 1 < items.length) {
        advanceToCard(cardIdx + 1);
      } else {
        openSummarySheet();
      }
    }
  }, [advanceToCard, cardIdx, guardLocked, items.length, openSummarySheet, renderFrameAt, stampingKind, step, stopLoop]);

  // Keyboard shortcuts: Escape closes, Space skips/advances
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (inspectSummaryItem) {
          setInspectSummaryItem(null);
        } else {
          fadeOutAudio();
          onClose();
        }
      } else if ((e.key === ' ' || e.code === 'Space') && !inspectSummaryItem) {
        if (target?.tagName === 'BUTTON') return;
        e.preventDefault();
        skipCurrentCard();
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [inspectSummaryItem, onClose, open, skipCurrentCard]);

  async function handleQuickSellback(targets: VaultItemDTO[], busyTag: string, advanceAfter = false) {
    if (isDemo || targets.length === 0 || sellingBusy) return;
    setSellingBusy(busyTag);
    setSellErr(null);
    setSellMsg(null);
    try {
      const totalCredit = targets.reduce((acc, it) => acc + it.compiled_max_credit_minor, 0);
      const bytes = new Uint8Array(8);
      crypto.getRandomValues(bytes);
      const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
      const receipt = await webApi.sellBackItems(
        targets.map((it) => it.id),
        totalCredit,
        `sbk-rev-${Date.now()}-${hex}`,
      );
      setDecisions((prev) => {
        const next = { ...prev };
        for (const id of receipt.sold_vault_item_ids) next[id] = 'buyback';
        return next;
      });
      const okMsg = t(locale, 'vault.sellbackSuccess', {
        count: String(receipt.order.item_count),
        amount: formatMinorAmount(receipt.order.total_credit_minor, displayDecimals, displaySymbol, currency),
        orderNo: receipt.order.order_no,
      });
      setSellMsg(okMsg);
      appMessage.success(okMsg);
      invalidateAfterVaultMutation();
      void refreshWalletAndTopups().catch(() => {});
      void refreshVaultCount().catch(() => {});

      if (advanceAfter) {
        setStampingKind('buyback');
        playConfirm();
        advanceTimerRef.current = window.setTimeout(() => {
          if (cardIdx + 1 < items.length) {
            advanceToCard(cardIdx + 1);
          } else {
            openSummarySheet();
          }
        }, reducedMotion ? 360 : 980);
      } else {
        playConfirm();
      }
    } catch (err) {
      const msg = notifyFriendlyError(err, locale);
      if (msg) setSellErr(msg);
    } finally {
      setSellingBusy(null);
    }
  }

  function handleKeepCurrentCard() {
    if (!currentItem || guardLocked || stampingKind || sellingBusy) return;
    setDecisions((prev) => ({ ...prev, [currentItem.id]: 'vault' }));
    setStampingKind('vault');
    playConfirm();
    advanceTimerRef.current = window.setTimeout(() => {
      if (cardIdx + 1 < items.length) {
        advanceToCard(cardIdx + 1);
      } else {
        openSummarySheet();
      }
    }, reducedMotion ? 360 : 920);
  }

  function toggleMute() {
    const nextMuted = !muted;
    setMuted(nextMuted);
    setAudioMuted(nextMuted);
    if (!nextMuted && step !== 'sum') {
      const A = animRef.current;
      const timing = getTierTiming(A.tierKey);
      const offset = (performance.now() - A.origin) / 1000 - timing.beat3;
      if (!A.frozen && !reducedMotion && offset >= 0 && A.previous >= timing.beat3) {
        playTierAmbient(A.tierKey, 1, offset);
      }
    }
  }

  if (!open || items.length === 0 || !currentItem) return null;

  const leftCount = Math.max(1, items.length - cardIdx);
  const yearStr = extractYear(currentItem);
  const grade = formatGradeText(currentItem, locale);
  const cardRarity = extractCardRarity(currentItem);
  const metaSegs = [yearStr, grade.short, cardRarity].filter(Boolean);
  const resolvedBackImg = currentItem.snapshot.back_image_url || collectorBackUri;

  return (
    <div className="lp-theater-root" role="dialog" aria-modal="true" aria-label={pack.display_name}>
      <div
        ref={theaterRef}
        className={`bt${reducedMotion ? ' reduced' : ''}`}
        data-step={String(step)}
        data-tier={step === 'sum' ? getTierKey(topTierRank) : currentTierKey}
        tabIndex={-1}
      >
        {/* Full-viewport persistent WebGL2 canvas host */}
        <div ref={glHostRef} className="bt-gl-host" aria-hidden="true" />

        {/* Stage layer: remaining pack pile + 3D flipping card rig */}
        <div className="bt-stage">
          <div className={`bt-stack${items.length > 1 ? ' has-more' : ''}`}>
            <span className="bt-stack-pile">
              {Array.from({ length: Math.min(5, leftCount) }, (_, idx) => (
                <i key={idx} />
              ))}
            </span>
            <b>×{leftCount}</b>
          </div>

          <div
            ref={rigRef}
            className={`bt-rig${isBareCard ? ' is-bare-rig' : ''}`}
            key={`${currentItem.id}-${cardIdx}`}
          >
            <div ref={card3dRef} className="bt-card-3d">
              {/* Front face (revealed at flip >= 0.5) */}
              <div
                ref={faceRef}
                className={`bt-face${stampingKind ? ' is-stamped' : ''}`}
                aria-hidden="true"
              >
                <div className="bt-art">
                  <SlabCardView
                    frontImageUrl={currentItem.snapshot.front_image_url}
                    renderMode={currentItem.snapshot.card_render_mode}
                    gradeEntity={currentItem.snapshot.grade_entity}
                    gradeScore={currentItem.snapshot.grade_score}
                    gradeLabel={currentItem.snapshot.grade_label}
                    title={currentItem.sku_name}
                    year={yearStr}
                    series={currentItem.snapshot.set_code}
                    printing={currentItem.snapshot.print_lang}
                    size="hero"
                    allowFlip={false}
                  />
                </div>
                <div ref={holoRef} className="bt-holo" aria-hidden="true" />
                {stampingKind && (
                  <div
                    className={`bt-outcome-ribbon is-on ${stampingKind === 'buyback' ? 'is-buyback' : 'is-vault'}`}
                    aria-live="polite"
                  >
                    <div className="bt-outcome-track">
                      {Array.from({ length: 6 }, (_, idx) => (
                        <span key={idx}>
                          {stampingKind === 'buyback'
                            ? t(locale, 'reveal.ribSold')
                            : t(locale, 'reveal.ribVault')}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Collector card reverse (shown during Beats 1-3 before 180-deg flip) */}
              <div ref={reverseRef} className="bt-reverse" aria-hidden="false">
                <SlabCardView
                  frontImageUrl={currentItem.snapshot.front_image_url}
                  backImageUrl={resolvedBackImg}
                  showBack
                  renderMode={currentItem.snapshot.card_render_mode}
                  gradeEntity={currentItem.snapshot.grade_entity}
                  gradeScore={currentItem.snapshot.grade_score}
                  gradeLabel={currentItem.snapshot.grade_label}
                  title={currentItem.sku_name}
                  year={yearStr}
                  series={currentItem.snapshot.set_code}
                  printing={currentItem.snapshot.print_lang}
                  size="hero"
                  allowFlip={false}
                />
              </div>

              {/* 3D acrylic / card thickness edges */}
              <i className="bt-edge left" />
              <i className="bt-edge right" />
              <i className="bt-edge top" />
              <i className="bt-edge bottom" />
            </div>
          </div>
        </div>

        {/* Progressive 3-Beat Suspense Caption: Year -> Grade -> Prize Tier */}
        <div ref={beatBoxRef} className="bt-beat" aria-live="polite">
          <span ref={beatLblRef} className="bt-beat-lbl" />
          <strong ref={beatValRef} className="bt-beat-val" />
        </div>

        {/* Top Breadcrumb (fades in as card flips face-up) */}
        <div className="bt-top-crumb bt-card-meta">
          <span className={`lp-tier-chip bt-tier-chip is-${currentTierKey}`}>
            {getTierDisplayLabel(currentTierKey, locale)}
          </span>
          {metaSegs.map((seg, i) => (
            <span key={i}>
              {i > 0 ? ' · ' : ''}
              {seg}
            </span>
          ))}
        </div>

        {/* Bottom Card Name + Rolling FMV Odometer */}
        <div className="bt-value">
          <strong className="bt-card-title">{currentItem.sku_name}</strong>
          <strong ref={valueNumRef} className="bt-value-num num">
            {formatMinorAmount(currentItem.frozen_fmv_minor, displayDecimals, displaySymbol, currency)}
          </strong>
          <span className="bt-value-lbl">
            FMV
            {!isDemo && currentItem.ticket_no
              ? ` · #${currentItem.ticket_no.toLocaleString()} · n=${currentItem.draw_nonce}`
              : ''}
          </span>
        </div>

        {/* Floating Obsidian Glass HUD */}
        <div className="bt-hud">
          <div className="bt-hud-l">
            <button
              type="button"
              className="bt-pill bt-ibtn bt-x"
              onClick={() => {
                fadeOutAudio();
                onClose();
              }}
              aria-label={t(locale, 'common.close')}
            >
              {CLOSE_ICON}
            </button>
            <button
              type="button"
              className="bt-pill bt-ibtn"
              aria-pressed={!muted}
              onClick={toggleMute}
              aria-label={muted ? t(locale, 'reveal.soundOff') : t(locale, 'reveal.soundOn')}
              title={muted ? t(locale, 'reveal.soundOff') : t(locale, 'reveal.soundOn')}
            >
              {muted ? SOUND_OFF_ICON : SOUND_ON_ICON}
            </button>
            <span className={`bt-pill bt-count${!isDemo && items.length <= 1 ? ' is-quiet' : ''}`}>
              {isDemo
                ? `${t(locale, 'reveal.demoShort')}${items.length > 1 ? ` · ${cardIdx + 1}/${items.length}` : ''}`
                : t(locale, 'reveal.packOf', { i: String(cardIdx + 1), n: String(items.length) })}
            </span>
            {!isDemo && orderNo && <span className="bt-pill bt-order-pill mono">{orderNo}</span>}
          </div>
          <div className="bt-hud-r">
            {items.length > 1 && step === 5 && (
              <button type="button" className="bt-pill bt-hud-skipall" onClick={openSummarySheet}>
                {t(locale, 'reveal.skipAll')}
              </button>
            )}
          </div>
        </div>

        {/* Steps 1-4 Centered Bottom Skip Thumb Controls */}
        {step !== 5 && step !== 'sum' && (
          <div className={`bt-corner ${items.length > 1 ? 'is-multi' : 'is-single'}`}>
            {items.length > 1 && (
              <button type="button" className="bt-cbtn is-sub" onClick={openSummarySheet}>
                {t(locale, 'reveal.skipAll')}
              </button>
            )}
            <button type="button" className="bt-cbtn is-pri" onClick={skipCurrentCard}>
              <span>{items.length > 1 ? t(locale, 'reveal.skipOne') : t(locale, 'reveal.skipAnim')}</span>
              {SKIP_ICON}
            </button>
          </div>
        )}

        {/* Step 5 Decision Dock (with 450ms anti-misclick guard bar) */}
        <div className={`bt-dock${guardLocked ? ' is-guard-locked' : ''}`}>
          {step === 5 && !isDemo && (
            <>
              {sellErr && <p className="bt-note">{sellErr}</p>}
              <button
                type="button"
                className="bt-btn is-glass"
                disabled={guardLocked || Boolean(stampingKind) || sellingBusy !== null}
                onClick={handleKeepCurrentCard}
              >
                {stampingKind === 'vault' ? (
                  <span className="bt-btn-dots" aria-hidden="true">
                    <i /><i /><i /><i />
                  </span>
                ) : (
                  <>
                    <span>{t(locale, 'reveal.storeLater')}</span>
                    <small>{cardIdx + 1 < items.length ? t(locale, 'reveal.nextPack') : t(locale, 'reveal.inVaultSub')}</small>
                  </>
                )}
              </button>
              <button
                type="button"
                className="bt-btn is-cobalt"
                disabled={guardLocked || Boolean(stampingKind) || sellingBusy !== null}
                onClick={() => void handleQuickSellback([currentItem], currentItem.id, true)}
              >
                {stampingKind === 'buyback' || sellingBusy === currentItem.id ? (
                  <span className="bt-btn-dots" aria-hidden="true">
                    <i /><i /><i /><i />
                  </span>
                ) : (
                  <>
                    <span>{t(locale, 'reveal.sellBackNow')}</span>
                    <small>
                      +{formatMinorAmount(currentItem.compiled_max_credit_minor, displayDecimals, displaySymbol, currency)}
                    </small>
                  </>
                )}
              </button>
            </>
          )}

          {step === 5 && isDemo && (
            <>
              <button
                type="button"
                className="bt-btn is-glass"
                disabled={guardLocked}
                onClick={() => {
                  if (cardIdx + 1 < items.length) {
                    advanceToCard(cardIdx + 1);
                  } else {
                    openSummarySheet();
                  }
                }}
              >
                <span>
                  {cardIdx + 1 < items.length
                    ? t(locale, 'reveal.nextPack')
                    : t(locale, 'reveal.viewSummary')}
                </span>
              </button>
              <button
                type="button"
                className="bt-btn is-cobalt"
                disabled={guardLocked}
                onClick={() => {
                  unlockAudio();
                  if (onDrawAgain) onDrawAgain();
                }}
              >
                <span>{t(locale, 'reveal.tryAgainDemo')}</span>
              </button>
            </>
          )}
        </div>

        {/* Summary Sheet Overlay (Step = 'sum') */}
        <div
          className="bt-over"
          hidden={step !== 'sum'}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              fadeOutAudio();
              onClose();
            }
          }}
        >
          {step === 'sum' && (
            <div className="bt-panel" role="dialog" aria-modal="true">
              <div className="bt-panel-head">
                <h2>
                  <span>{isDemo ? t(locale, 'reveal.demoSummaryTitle') : t(locale, 'reveal.summaryTitle')}</span>
                  <span className="bt-chip">{items.length}</span>
                  <span className="bt-chip is-basket num">
                    {t(locale, 'reveal.totalFmv')}{' '}
                    {formatMinorAmount(totalFmvMinor, displayDecimals, displaySymbol, currency)}
                  </span>
                </h2>
                <button
                  type="button"
                  className="bt-pill bt-ibtn bt-panel-x"
                  onClick={() => {
                    fadeOutAudio();
                    onClose();
                  }}
                  aria-label={t(locale, 'common.close')}
                >
                  {CLOSE_ICON}
                </button>
              </div>

              <p className="bt-panel-hint">
                {isDemo ? t(locale, 'reveal.demoNoChargeNotice') : t(locale, 'reveal.savedToVaultNotice')}
              </p>

              {sellMsg && <div className="bt-panel-banner is-ok">{sellMsg}</div>}
              {sellErr && <div className="bt-panel-banner is-err">{sellErr}</div>}

              <div className="bt-grid">
                {items.map((it, idx) => {
                  const r = resolveTierRank(it.tier_code);
                  const tk = getTierKey(r);
                  const isSold = decisions[it.id] === 'buyback';
                  return (
                    <div
                      key={it.id}
                      className={`bt-cell${isSold ? ' is-settled' : ''}`}
                      data-tier={tk}
                      style={{ animationDelay: `${idx * 45}ms` }}
                    >
                      <button
                        type="button"
                        className="bt-cell-media"
                        onClick={() => setInspectSummaryItem(it)}
                        title={it.sku_name}
                      >
                        <SlabCardView
                          frontImageUrl={it.snapshot.front_image_url}
                          backImageUrl={it.snapshot.back_image_url || undefined}
                          renderMode={it.snapshot.card_render_mode}
                          gradeEntity={it.snapshot.grade_entity}
                          gradeScore={it.snapshot.grade_score}
                          gradeLabel={it.snapshot.grade_label}
                          title={it.sku_name}
                          size="grid"
                          allowFlip={false}
                        />
                        {!isDemo && (
                          <div
                            className={`bt-cell-ribbon ${isSold ? 'is-buyback' : 'is-vault'}`}
                            style={{ animationDelay: `${120 + idx * 60}ms` }}
                          >
                            <span>{isSold ? t(locale, 'reveal.ribSold') : t(locale, 'reveal.ribVault')}</span>
                            <span>{isSold ? t(locale, 'reveal.ribSold') : t(locale, 'reveal.ribVault')}</span>
                          </div>
                        )}
                      </button>

                      <span className={`lp-tier-chip bt-tier-chip is-${tk}`}>
                        {getTierDisplayLabel(tk, locale)}
                      </span>
                      <div className="bt-cell-t">{it.sku_name}</div>
                      <div className="bt-cell-v num">
                        <small>FMV</small>{' '}
                        {formatMinorAmount(it.frozen_fmv_minor, displayDecimals, displaySymbol, currency)}
                      </div>

                      {!isDemo && !isSold && (
                        <button
                          type="button"
                          className="bt-cell-sell-btn"
                          disabled={sellingBusy !== null}
                          onClick={() => void handleQuickSellback([it], it.id, false)}
                        >
                          {sellingBusy === it.id
                            ? '...'
                            : `${t(locale, 'reveal.sellBackNow')} +${formatMinorAmount(
                                it.compiled_max_credit_minor,
                                displayDecimals,
                                displaySymbol,
                                currency,
                              )}`}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="bt-foot">
                {!isDemo && unsoldRealItems.length > 1 && (
                  <button
                    type="button"
                    className="bt-btn is-wide"
                    disabled={sellingBusy !== null}
                    onClick={() => void handleQuickSellback(unsoldRealItems, 'ALL', false)}
                  >
                    <span>
                      {sellingBusy === 'ALL'
                        ? '...'
                        : t(locale, 'reveal.sellAllBtn', {
                            amount: formatMinorAmount(unsoldCreditTotal, displayDecimals, displaySymbol, currency),
                          })}
                    </span>
                  </button>
                )}

                {!isDemo ? (
                  <button
                    type="button"
                    className="bt-btn is-glass"
                    onClick={() => {
                      fadeOutAudio();
                      onClose();
                      navigate('/vault');
                    }}
                  >
                    <span>{t(locale, 'reveal.goVault')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="bt-btn is-glass"
                    onClick={() => {
                      fadeOutAudio();
                      onClose();
                    }}
                  >
                    <span>{t(locale, 'reveal.backToPack')}</span>
                  </button>
                )}

                {onDrawAgain ? (
                  <button
                    type="button"
                    className="bt-btn is-cobalt"
                    onClick={() => {
                      unlockAudio();
                      onDrawAgain();
                    }}
                  >
                    <span>{isDemo ? t(locale, 'reveal.tryAgainDemo') : t(locale, 'reveal.drawAgain')}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="bt-btn is-cobalt"
                    onClick={() => {
                      fadeOutAudio();
                      onClose();
                    }}
                  >
                    <span>{t(locale, 'reveal.backToPack')}</span>
                  </button>
                )}

                {!isDemo && drawId && onOpenFairness && (
                  <button
                    type="button"
                    className="bt-btn is-wide"
                    onClick={() => onOpenFairness(drawId)}
                  >
                    <span>🛡 {t(locale, 'reveal.verifyFairness')}</span>
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Summary Card Quick 3D Inspector */}
        {inspectSummaryItem && (
          <CardInspectModal
            open
            onClose={() => setInspectSummaryItem(null)}
            title={inspectSummaryItem.sku_name}
            frontImageUrl={inspectSummaryItem.snapshot.front_image_url}
            backImageUrl={inspectSummaryItem.snapshot.back_image_url || collectorBackUri}
            renderMode={inspectSummaryItem.snapshot.card_render_mode}
            gradeEntity={inspectSummaryItem.snapshot.grade_entity}
            gradeScore={inspectSummaryItem.snapshot.grade_score}
            gradeLabel={inspectSummaryItem.snapshot.grade_label}
            tierKey={getTierKey(resolveTierRank(inspectSummaryItem.tier_code))}
            year={extractYear(inspectSummaryItem)}
            series={inspectSummaryItem.snapshot.set_code}
            printing={inspectSummaryItem.snapshot.print_lang}
            tags={[
              { label: getTierDisplayLabel(getTierKey(resolveTierRank(inspectSummaryItem.tier_code)), locale), highlight: true },
              { label: formatGradeText(inspectSummaryItem, locale).short },
              ...(inspectSummaryItem.ticket_no ? [{ label: `#${inspectSummaryItem.ticket_no.toLocaleString()}`, mono: true }] : []),
            ]}
            fmvText={formatMinorAmount(
              inspectSummaryItem.frozen_fmv_minor,
              displayDecimals,
              displaySymbol,
              currency,
            )}
          />
        )}
      </div>
    </div>
  );
}
