// Pluggable captcha token provider (Architecture §2 & S1.4 §3).
// Phase 1 (VITE_TURNSTILE_SITE_KEY unset): returns deterministic mock token for Zone 3 Mock Captcha SPI.
// Phase 3 (VITE_TURNSTILE_SITE_KEY set): bridges to Cloudflare Turnstile without changing the login form.

declare global {
  interface Window {
    turnstile?: {
      execute?: (container: string | HTMLElement, opts?: Record<string, unknown>) => Promise<string> | string;
    };
  }
}

export async function getCaptchaToken(): Promise<string> {
  const siteKey = (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim();
  if (!siteKey) {
    return 'mock-pass';
  }
  if (typeof window !== 'undefined' && window.turnstile?.execute) {
    const token = await window.turnstile.execute('#lp-turnstile-slot', { sitekey: siteKey });
    if (typeof token === 'string' && token.trim() !== '') {
      return token.trim();
    }
  }
  return '';
}
