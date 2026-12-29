import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  getSessionSignKey,
  setSessionSignKey,
  setRequestLocale,
  webApi,
  type PaymentAttempt,
  type PlayerProfileDTO,
  type PlayerRewardsHubDTO,
  type PlayerUser,
  type PublicIPDTO,
  type SiteBootstrap,
  type VerificationStatusDTO,
  type VerifyOTPData,
  type WalletSummary,
} from './api';
import {
  getSupportedMenuLocales,
  normalizeLocale,
  urlLocale,
  persistLocale,
  resolveInitialLocale,
  t,
  type WebLocale,
} from '../i18n';
import { appMessage } from '../shared/message';
import { clearAccountCaches } from './dataCache';

export type ThemeMode = 'dark' | 'light' | 'auto';
export type ResolvedTheme = 'dark' | 'light';

const THEME_STORAGE_KEY = 'luckplay_web_theme';
const CASHIER_DRAFT_KEY = 'luckplay_cashier_draft_v1';

interface AppContextValue {
  bootstrap: SiteBootstrap | null;
  bootstrapLoading: boolean;
  bootstrapError: string | null;
  publicIPs: PublicIPDTO[];
  resolveIpLabel: (ipCode: string | undefined | null) => string;
  locale: WebLocale;
  menuLocales: WebLocale[];
  setLocale: (loc: WebLocale) => void;
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  setThemeMode: (mode: ThemeMode) => void;

  user: PlayerUser | null;
  profile: PlayerProfileDTO | null;
  vaultCount: number;
  authChecked: boolean;
  wallet: WalletSummary | null;
  rewardsHub: PlayerRewardsHubDTO | null;
  topups: PaymentAttempt[];
  topupNextCursor: string;
  activeCashierAttempt: PaymentAttempt | null;
  setActiveCashierAttempt: (att: PaymentAttempt | null) => void;
  accountEpoch: number;

  authModalOpen: boolean;
  openAuthModal: () => void;
  closeAuthModal: () => void;

  verificationStatus: VerificationStatusDTO | null;
  phoneModalMode: 'bind' | 'reauth' | null;
  openPhoneVerifyModal: (mode?: 'bind' | 'reauth') => void;
  closePhoneVerifyModal: () => void;
  refreshVerificationStatus: () => Promise<void>;

  handleAuthSuccess: (data: VerifyOTPData) => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshVaultCount: () => Promise<void>;
  refreshWalletAndTopups: () => Promise<void>;
  refreshRewardsHub: () => Promise<void>;
  loadMoreTopups: () => Promise<void>;
  logout: (allDevices?: boolean) => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

function readInitialThemeMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light' || saved === 'auto') {
      return saved;
    }
  } catch {
    // ignore
  }
  return 'dark';
}

function resolveSystemTheme(mode: ThemeMode): ResolvedTheme {
  if (mode === 'dark' || mode === 'light') return mode;
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches) {
    return 'light';
  }
  return 'dark';
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [bootstrap, setBootstrap] = useState<SiteBootstrap | null>(null);
  const [bootstrapLoading, setBootstrapLoading] = useState(true);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [publicIPs, setPublicIPs] = useState<PublicIPDTO[]>([]);

  const [locale, setLocaleState] = useState<WebLocale>(() => resolveInitialLocale());
  const [themeMode, setThemeModeState] = useState<ThemeMode>(readInitialThemeMode);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => resolveSystemTheme(readInitialThemeMode()));

  const [user, setUser] = useState<PlayerUser | null>(null);
  const [profile, setProfile] = useState<PlayerProfileDTO | null>(null);
  const [vaultCount, setVaultCount] = useState<number>(0);
  const [authChecked, setAuthChecked] = useState(false);
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [rewardsHub, setRewardsHub] = useState<PlayerRewardsHubDTO | null>(null);
  const [topups, setTopups] = useState<PaymentAttempt[]>([]);
  const [topupNextCursor, setTopupNextCursor] = useState('');
  const [activeCashierAttempt, setActiveCashierAttempt] = useState<PaymentAttempt | null>(null);
  const [accountEpoch, setAccountEpoch] = useState(0);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [verificationStatus, setVerificationStatus] = useState<VerificationStatusDTO | null>(null);
  const [phoneModalMode, setPhoneModalMode] = useState<'bind' | 'reauth' | null>(null);

  // Sync theme attribute on <html> and subscribe to OS scheme changes when in 'auto' mode
  useEffect(() => {
    const apply = () => {
      const next = resolveSystemTheme(themeMode);
      setResolvedTheme(next);
      document.documentElement.dataset.theme = next;
    };
    apply();
    try {
      localStorage.setItem(THEME_STORAGE_KEY, themeMode);
    } catch {
      // ignore
    }
    if (themeMode !== 'auto' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: light)');
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [themeMode]);

  const sessionEpoch = useRef(0);
  const languageEpoch = useRef(0);
  const guestChoice = useRef<WebLocale | null>(null);
  const languageWrites = useRef(Promise.resolve());
  const applyLocale = useCallback((loc: WebLocale) => {
    setRequestLocale(loc);
    setLocaleState(loc);
    document.documentElement.lang = loc;
  }, []);

  const saveLanguage = useCallback((loc: WebLocale) => {
    const epoch = languageEpoch.current;
    languageWrites.current = languageWrites.current.then(async () => {
      if (epoch !== languageEpoch.current) return;
      try {
        await webApi.updateProfile({ preferred_locale: loc });
        if (epoch === languageEpoch.current) {
          setProfile((p) => p && { ...p, preferred_locale: loc });
        }
      } catch {
        if (epoch === languageEpoch.current) appMessage.warning(t(loc, 'msg.localeSaveFailed'));
      }
    });
  }, []);

  const setLocale = useCallback((loc: WebLocale) => {
    applyLocale(loc);
    persistLocale(loc);
    if (user) {
      languageEpoch.current++;
      saveLanguage(loc);
    } else {
      guestChoice.current = loc;
    }
  }, [applyLocale, saveLanguage, user]);

  const restoreLanguage = useCallback((p: PlayerProfileDTO, epoch: number, languages?: string[]) => {
    if (epoch !== languageEpoch.current) return;
    const choice = guestChoice.current;
    guestChoice.current = null;
    const loc = choice ?? urlLocale() ?? normalizeLocale(p.preferred_locale) ?? 'en';
    const allowed = getSupportedMenuLocales(languages);
    applyLocale(allowed.includes(loc) ? loc : 'en');
    if (choice && allowed.includes(choice)) saveLanguage(choice);
  }, [applyLocale, saveLanguage]);

  const setThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
  }, []);

  // Zero-residue account cleanup on logout or account switch (§S1.4)
  const wipeAccountClientState = useCallback(() => {
    sessionEpoch.current++;
    languageEpoch.current++;
    clearAccountCaches();
    setSessionSignKey(null);
    setUser(null);
    setProfile(null);
    setVaultCount(0);
    setWallet(null);
    setRewardsHub(null);
    setTopups([]);
    setTopupNextCursor('');
    setActiveCashierAttempt(null);
    setVerificationStatus(null);
    setPhoneModalMode(null);
    setAccountEpoch((prev) => prev + 1);
    try {
      sessionStorage.removeItem(CASHIER_DRAFT_KEY);
    } catch {
      // ignore
    }
  }, []);

  const refreshProfile = useCallback(async () => {
    try {
      const p = await webApi.getProfile();
      setProfile(p);
    } catch {
      // ignore if guest or transient failure
    }
  }, []);

  const refreshVaultCount = useCallback(async () => {
    try {
      const res = await webApi.listVaultItems({ status: 'KEPT', limit: 1 });
      setVaultCount(res.summary?.kept_count ?? 0);
    } catch {
      // ignore if guest or transient failure
    }
  }, []);

  const refreshWalletAndTopups = useCallback(async () => {
    const [w, list] = await Promise.all([webApi.getWalletSummary(), webApi.listTopups(undefined, 20)]);
    const items = list.items ?? [];
    setWallet(w);
    setTopups(items);
    setTopupNextCursor(list.next_cursor ?? '');
    setActiveCashierAttempt((prev) => {
      if (!prev) return null;
      const matched = items.find((it) => it.id === prev.id || it.attempt_no === prev.attempt_no);
      return matched ?? prev;
    });
  }, []);

  const refreshRewardsHub = useCallback(async () => {
    try {
      const hub = user
        ? await webApi.getPlayerRewardsHub()
        : await webApi.getPublicRewardsHub(bootstrap?.site_code);
      setRewardsHub(hub);
    } catch {
      // ignore non-fatal rewards hub fetch failures
    }
  }, [user, bootstrap?.site_code]);

  // Bootstrap site config + probe existing authenticated Cookie session on initial load
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let languages: string[] | undefined;
      try {
        const [boot, ipsRes] = await Promise.all([
          webApi.getSiteBootstrap(),
          webApi.listPublicIPs().catch(() => ({ items: [] as PublicIPDTO[] })),
        ]);
        if (cancelled) return;
        languages = boot.languages;
        setBootstrap(boot);
        setPublicIPs(ipsRes.items ?? []);
        setBootstrapError(null);
        applyLocale(resolveInitialLocale(boot.languages));
      } catch (err) {
        if (cancelled) return;
        setBootstrap(null);
        setBootstrapError(err instanceof ApiError ? err.code : 'SITE_UNAVAILABLE');
      } finally {
        if (!cancelled) setBootstrapLoading(false);
      }

      try {
        const me = await webApi.getMe();
        if (cancelled) return;
        const epoch = languageEpoch.current;
        const session = sessionEpoch.current;
        setUser(me.user);
        const [w, list, hub, prof, vaultRes] = await Promise.all([
          webApi.getWalletSummary(),
          webApi.listTopups(undefined, 20),
          webApi.getPlayerRewardsHub().catch(() => null),
          webApi.getProfile().then((p) => {
            if (!cancelled) restoreLanguage(p, epoch, languages);
            return p;
          }).catch(() => null),
          webApi.listVaultItems({ status: 'KEPT', limit: 1 }).catch(() => null),
        ]);
        if (cancelled || session !== sessionEpoch.current) return;
        setWallet(w);
        setTopups(list.items ?? []);
        setTopupNextCursor(list.next_cursor ?? '');
        if (hub) setRewardsHub(hub);
        if (prof) setProfile(prof);
        if (vaultRes) setVaultCount(vaultRes.summary?.kept_count ?? 0);
      } catch {
        if (!cancelled) {
          setUser(null);
          setWallet(null);
          setTopups([]);
          webApi.getPublicRewardsHub().then((h) => !cancelled && setRewardsHub(h)).catch(() => {});
        }
      } finally {
        if (!cancelled) setAuthChecked(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAuthSuccess = useCallback(
    async (data: VerifyOTPData) => {
      // Strictly wipe any previous account cache BEFORE binding new user state
      wipeAccountClientState();
      setSessionSignKey(data.session_sign_key);
      setUser(data.user);
      setAuthModalOpen(false);
      appMessage.success(t(locale, 'msg.loginSuccess'));
      try {
        const epoch = languageEpoch.current;
        const session = sessionEpoch.current;
        const loadLanguage = webApi.getProfile().then((p) => {
          if (session !== sessionEpoch.current) return;
          setProfile(p);
          restoreLanguage(p, epoch, bootstrap?.languages);
        });
        await Promise.all([refreshWalletAndTopups(), loadLanguage, refreshVaultCount(), refreshRewardsHub()]);
      } catch {
        // wallet summary will still refresh on next interaction
      }
    },
    [locale, bootstrap, restoreLanguage, refreshWalletAndTopups, refreshVaultCount, refreshRewardsHub, wipeAccountClientState],
  );

  const refreshVerificationStatus = useCallback(async () => {
    try {
      const st = await webApi.getVerificationStatus();
      setVerificationStatus(st);
    } catch {
      // ignore if guest
    }
  }, []);

  // Automatically intercept 401 / SIGN_KEY_MISSING across all authenticated operations:
  // clear stale ghost session, show friendly warning toast, and open the Login Modal immediately.
  useEffect(() => {
    const onAuthRequired = () => {
      wipeAccountClientState();
      appMessage.warning(t(locale, 'msg.authRequired'));
      setAuthModalOpen(true);
    };
    window.addEventListener('luckplay:auth-required', onAuthRequired);
    return () => window.removeEventListener('luckplay:auth-required', onAuthRequired);
  }, [locale, wipeAccountClientState]);

  // Automatically intercept 403 PHONE_VERIFICATION_REQUIRED / PHONE_REAUTH_REQUIRED across all write calls
  useEffect(() => {
    const onGateRequired = (ev: Event) => {
      const detail = (ev as CustomEvent<{ code?: string }>).detail;
      const mode: 'bind' | 'reauth' = detail?.code === 'PHONE_REAUTH_REQUIRED' ? 'reauth' : 'bind';
      void refreshVerificationStatus();
      setPhoneModalMode(mode);
    };
    window.addEventListener('luckplay:phone-verify-required', onGateRequired);
    return () => window.removeEventListener('luckplay:phone-verify-required', onGateRequired);
  }, [refreshVerificationStatus]);

  useEffect(() => {
    if (user) {
      void refreshVerificationStatus();
    } else {
      setVerificationStatus(null);
      setPhoneModalMode(null);
    }
  }, [user, refreshVerificationStatus]);

  const loadMoreTopups = useCallback(async () => {
    if (!topupNextCursor) return;
    const res = await webApi.listTopups(topupNextCursor, 20);
    setTopups((prev) => [...prev, ...(res.items ?? [])]);
    setTopupNextCursor(res.next_cursor ?? '');
  }, [topupNextCursor]);

  const logout = useCallback(
    async (allDevices = false) => {
      try {
        if (getSessionSignKey()) {
          if (allDevices) {
            await webApi.logoutAll();
          } else {
            await webApi.logout();
          }
        }
      } catch {
        // Even if session already expired or sign key cleared on another tab, always wipe local client state
      } finally {
        wipeAccountClientState();
      }
    },
    [wipeAccountClientState],
  );

  const menuLocales = useMemo(() => getSupportedMenuLocales(bootstrap?.languages), [bootstrap?.languages]);

  const resolveIpLabel = useCallback(
    (ipCode: string | undefined | null): string => {
      const code = (ipCode ?? '').trim().toUpperCase();
      if (!code) return '';
      const matched = publicIPs.find((it) => it.ip_code.toUpperCase() === code);
      if (!matched) return code;
      const localized = matched.name_i18n?.[locale]?.trim();
      return localized || matched.name_en?.trim() || matched.ip_code;
    },
    [publicIPs, locale],
  );

  const value = useMemo<AppContextValue>(
    () => ({
      bootstrap,
      bootstrapLoading,
      bootstrapError,
      publicIPs,
      resolveIpLabel,
      locale,
      menuLocales,
      setLocale,
      themeMode,
      resolvedTheme,
      setThemeMode,
      user,
      profile,
      vaultCount,
      authChecked,
      wallet,
      rewardsHub,
      topups,
      topupNextCursor,
      activeCashierAttempt,
      setActiveCashierAttempt,
      accountEpoch,
      authModalOpen,
      openAuthModal: () => setAuthModalOpen(true),
      closeAuthModal: () => setAuthModalOpen(false),
      verificationStatus,
      phoneModalMode,
      openPhoneVerifyModal: (mode: 'bind' | 'reauth' = 'bind') => {
        void refreshVerificationStatus();
        setPhoneModalMode(mode);
      },
      closePhoneVerifyModal: () => setPhoneModalMode(null),
      refreshVerificationStatus,
      handleAuthSuccess,
      refreshProfile,
      refreshVaultCount,
      refreshWalletAndTopups,
      refreshRewardsHub,
      loadMoreTopups,
      logout,
    }),
    [
      bootstrap,
      bootstrapLoading,
      bootstrapError,
      publicIPs,
      resolveIpLabel,
      locale,
      menuLocales,
      setLocale,
      themeMode,
      resolvedTheme,
      setThemeMode,
      user,
      profile,
      vaultCount,
      authChecked,
      wallet,
      rewardsHub,
      topups,
      topupNextCursor,
      activeCashierAttempt,
      accountEpoch,
      authModalOpen,
      verificationStatus,
      phoneModalMode,
      refreshVerificationStatus,
      handleAuthSuccess,
      refreshProfile,
      refreshVaultCount,
      refreshWalletAndTopups,
      refreshRewardsHub,
      loadMoreTopups,
      logout,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
