import { ApiError } from '../app/api';
import { t, type WebLocale } from '../i18n';
import { appMessage, type MessageType } from './message';

const AUTH_ERROR_CODES = new Set([
  'SIGN_KEY_MISSING',
  'AUTH_REQUIRED',
  'UNAUTHORIZED',
  'SESSION_EXPIRED',
  'SESSION_REVOKED',
  'SESSION_NOT_FOUND',
  'INVALID_SIGNATURE',
  'SIGNATURE_INVALID',
  'SIGNATURE_MISSING',
  'NONCE_REPLAYED',
  'TIMESTAMP_OUT_OF_WINDOW',
]);

const TECHNICAL_PATTERNS = [
  /signing\s*key/i,
  /failed to fetch/i,
  /network\s*error/i,
  /load failed/i,
  /unexpected token/i,
  /json/i,
  /sql:/i,
  /mysql/i,
  /dial tcp/i,
  /connection refused/i,
  /context deadline/i,
  /internal server error/i,
  /nil pointer/i,
  /runtime error/i,
  /typeerror/i,
  /syntaxerror/i,
  /referenceerror/i,
  /abort/i,
  /x-signature/i,
  /hmac/i,
  /http_error/i,
  /bad gateway/i,
  /gateway timeout/i,
];

export function isAuthRequiredError(err: unknown): boolean {
  if (err instanceof ApiError) {
    if (err.status === 401) return true;
    if (AUTH_ERROR_CODES.has(err.code.toUpperCase())) return true;
    if (/signing\s*key/i.test(err.message)) return true;
  }
  if (err instanceof Error && /signing\s*key/i.test(err.message)) {
    return true;
  }
  return false;
}

function isTechnicalText(text: string): boolean {
  const s = text.trim();
  if (!s) return true;
  if (/^[A-Z0-9_]+$/.test(s)) return true;
  return TECHNICAL_PATTERNS.some((re) => re.test(s));
}

export function toFriendlyErrorMessage(err: unknown, locale: WebLocale): string {
  if (isAuthRequiredError(err)) {
    return t(locale, 'msg.authRequired');
  }

  if (err instanceof ApiError) {
    const code = err.code.toUpperCase();
    switch (code) {
      case 'NETWORK_ERROR':
        return t(locale, 'msg.networkError');
      case 'INSUFFICIENT_BALANCE':
        return t(locale, 'pack.insufficientBalance');
      case 'FREE_LOCKED_NO_MIX':
        return t(locale, 'pack.freeLockedNoMix');
      case 'PRICE_CHANGED':
      case 'POOL_VERSION_MISMATCH':
      case 'POOL_HALTED':
      case 'POOL_OUT_OF_STOCK':
        return t(locale, 'pack.versionOrPriceChanged');
      case 'SOLVENCY_GUARD_HOLD':
        return t(locale, 'pack.solvencyHold');
      case 'RATE_LIMITED':
        return t(locale, 'msg.rateLimited');
      case 'OVERLOADED':
      case 'SERVICE_OVERLOADED':
      case 'DB_POOL_CIRCUIT_OPEN':
      case 'MEMORY_CIRCUIT_OPEN':
        return t(locale, 'msg.serviceBusy');
      case 'ACCOUNT_FROZEN':
        return t(locale, 'msg.accountFrozen');
      case 'OTP_INVALID':
        return t(locale, 'msg.otpInvalid');
      case 'OTP_EXPIRED':
        return t(locale, 'msg.otpExpired');
      case 'OTP_MAX_ATTEMPTS':
        return t(locale, 'msg.otpMaxAttempts');
      case 'PHONE_VERIFICATION_REQUIRED':
      case 'PHONE_REAUTH_REQUIRED':
        return t(locale, 'msg.phoneVerifyRequired');
      case 'INTERNAL_ERROR':
      case 'HTTP_ERROR':
        return t(locale, 'msg.operationFailed');
      default:
        break;
    }

    if (err.status >= 500 || err.status === 0) {
      return err.status === 0 ? t(locale, 'msg.networkError') : t(locale, 'msg.operationFailed');
    }
    if (err.status === 429) {
      return t(locale, 'msg.rateLimited');
    }
    if (err.message && !isTechnicalText(err.message)) {
      return err.message;
    }
    return t(locale, 'msg.operationFailed');
  }

  if (err instanceof Error) {
    if (/failed to fetch|network/i.test(err.message)) {
      return t(locale, 'msg.networkError');
    }
    if (!isTechnicalText(err.message)) {
      return err.message;
    }
  }

  return t(locale, 'msg.operationFailed');
}

/**
 * Globally handles an API/action exception:
 * - Auth errors are already routed to the Login Modal + warning toast by the global interceptor.
 * - All other errors are sanitized (zero raw technical jargon) and popped via `appMessage`.
 */
export function notifyFriendlyError(
  err: unknown,
  locale: WebLocale,
  kind: Extract<MessageType, 'warning' | 'error'> = 'error',
): string {
  if (isAuthRequiredError(err)) {
    return '';
  }
  const msg = toFriendlyErrorMessage(err, locale);
  if (kind === 'warning') {
    appMessage.warning(msg);
  } else {
    appMessage.error(msg);
  }
  return msg;
}
