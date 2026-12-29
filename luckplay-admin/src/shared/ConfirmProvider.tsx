import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

export type ConfirmTone = 'primary' | 'danger' | 'warning';

export interface ConfirmOptions {
  title?: string;
  message: string;
  detail?: string;
  confirmText?: string;
  cancelText?: string;
  tone?: ConfirmTone;
}

export type ToastKind = 'ok' | 'err' | 'info' | 'warn';

export interface FloatingToastItem {
  id: number;
  kind: ToastKind;
  text: string;
}

export type LeaveGuardFn = () => Promise<boolean>;

interface AdminFeedbackContextValue {
  confirm: (options: string | ConfirmOptions) => Promise<boolean>;
  notify: (kind: ToastKind, text: string, durationMs?: number) => void;
  setLeaveGuard: (guard: LeaveGuardFn | null) => void;
  checkLeaveGuard: () => Promise<boolean>;
}

const AdminFeedbackContext = createContext<AdminFeedbackContextValue | null>(null);

interface PendingConfirm {
  options: Required<Omit<ConfirmOptions, 'detail'>> & { detail?: string };
  resolve: (value: boolean) => void;
}

let globalNotifyBridge: ((kind: ToastKind, text: string, durationMs?: number) => void) | null = null;

/**
 * Global helper usable inside any Admin component or utility to surface an always-visible
 * top-center floating notification regardless of current page scroll position.
 */
export function pushAdminToast(kind: ToastKind, text: string, durationMs?: number) {
  if (globalNotifyBridge) {
    globalNotifyBridge(kind, text, durationMs);
  }
}

export function useAdminFeedback(): AdminFeedbackContextValue {
  const ctx = useContext(AdminFeedbackContext);
  if (!ctx) {
    throw new Error('useAdminFeedback must be used within AdminFeedbackProvider');
  }
  return ctx;
}

export function useConfirm() {
  return useAdminFeedback().confirm;
}

export function AdminFeedbackProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [toasts, setToasts] = useState<FloatingToastItem[]>([]);
  const toastIdRef = useRef(1);
  const recentToastRef = useRef<Map<string, number>>(new Map());
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);
  const leaveGuardRef = useRef<LeaveGuardFn | null>(null);

  const setLeaveGuard = useCallback((guard: LeaveGuardFn | null) => {
    leaveGuardRef.current = guard;
  }, []);

  const checkLeaveGuard = useCallback(async (): Promise<boolean> => {
    if (!leaveGuardRef.current) return true;
    return leaveGuardRef.current();
  }, []);

  const notify = useCallback((kind: ToastKind, text: string, durationMs?: number) => {
    const clean = text.trim();
    if (!clean) return;
    const now = Date.now();
    const dedupKey = `${kind}::${clean}`;
    const prevTs = recentToastRef.current.get(dedupKey) ?? 0;
    if (now - prevTs < 1800) return;
    recentToastRef.current.set(dedupKey, now);

    const id = toastIdRef.current++;
    setToasts((prev) => {
      const filtered = prev.filter((item) => !(item.kind === kind && item.text === clean));
      return [...filtered.slice(-3), { id, kind, text: clean }];
    });
    const ttl = durationMs ?? 5000;
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, ttl);
  }, []);

  useEffect(() => {
    globalNotifyBridge = notify;
    return () => {
      if (globalNotifyBridge === notify) globalNotifyBridge = null;
    };
  }, [notify]);

  // Automatically mirror inline page-level .luka-toast / .luka-alert messages into
  // the 5-second auto-dismiss floating message stack — ONLY when the inline element
  // is outside the viewport (e.g. actions at the bottom of a long form whose toast
  // sits at the top). When the inline reminder is already on screen it is the single
  // prominent channel; mirroring it too would show the same message twice.
  useEffect(() => {
    const seenElText = new WeakMap<Element, string>();
    const inspectNode = (el: Element) => {
      if (el.closest('.luka-float-toast-stack') || el.closest('.luka-confirm-backdrop')) return;
      const isOk = el.matches('.luka-toast.is-ok, .luka-alert.success');
      const isErr = el.matches('.luka-toast.is-err, .luka-alert.error');
      if (!isOk && !isErr) return;
      const txt = (el.textContent ?? '').trim();
      if (!txt || seenElText.get(el) === txt) return;
      // 视口内可见 → 保留顶部提示这一唯一通道，不再弹浮层 message
      const rect = el.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < window.innerHeight) {
        seenElText.set(el, txt);
        return;
      }
      seenElText.set(el, txt);
      notify(isErr ? 'err' : 'ok', txt, 5000);
    };

    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList') {
          m.addedNodes.forEach((n) => {
            if (!(n instanceof Element)) return;
            inspectNode(n);
            n.querySelectorAll('.luka-toast.is-ok, .luka-toast.is-err, .luka-alert.success, .luka-alert.error').forEach(
              inspectNode,
            );
          });
        } else if (m.type === 'characterData' && m.target.parentElement) {
          const host = m.target.parentElement.closest(
            '.luka-toast.is-ok, .luka-toast.is-err, .luka-alert.success, .luka-alert.error',
          );
          if (host) inspectNode(host);
        }
      }
    });

    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [notify]);

  const confirm = useCallback((input: string | ConfirmOptions): Promise<boolean> => {
    const opts: ConfirmOptions = typeof input === 'string' ? { message: input } : input;
    const inferredDanger =
      opts.tone === 'danger' ||
      (!opts.tone && /删除|停用|退役|下架|驳回|清空|熔断|撤销/.test(`${opts.title ?? ''} ${opts.message}`));
    const tone: ConfirmTone = opts.tone ?? (inferredDanger ? 'danger' : 'primary');

    return new Promise<boolean>((resolve) => {
      setPending({
        options: {
          title: opts.title ?? (tone === 'danger' ? '高风险操作确认' : '操作二次确认'),
          message: opts.message.replace(/^二次确认[：:]\s*/, ''),
          detail: opts.detail,
          confirmText: opts.confirmText ?? (tone === 'danger' ? '确认执行' : '确认提交'),
          cancelText: opts.cancelText ?? '取消',
          tone,
        },
        resolve,
      });
    });
  }, []);

  const settle = useCallback((accepted: boolean) => {
    setPending((curr) => {
      if (curr) curr.resolve(accepted);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!pending) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        settle(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    window.requestAnimationFrame(() => confirmBtnRef.current?.focus());
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [pending, settle]);

  return (
    <AdminFeedbackContext.Provider value={{ confirm, notify, setLeaveGuard, checkLeaveGuard }}>
      {children}

      {/* Always-visible top-center floating toast viewport */}
      {typeof document !== 'undefined' &&
        toasts.length > 0 &&
        createPortal(
          <div className="luka-float-toast-stack" role="status" aria-live="polite">
            {toasts.map((item) => (
              <div key={item.id} className={`luka-float-toast is-${item.kind}`}>
                <span className="luka-float-toast-icon" aria-hidden="true">
                  {item.kind === 'ok' ? '✓' : item.kind === 'err' ? '!' : item.kind === 'warn' ? '⚠' : 'i'}
                </span>
                <span className="luka-float-toast-text">{item.text}</span>
                <button
                  type="button"
                  className="luka-float-toast-close"
                  aria-label="关闭提示"
                  onClick={() => setToasts((prev) => prev.filter((x) => x.id !== item.id))}
                >
                  ✕
                </button>
              </div>
            ))}
          </div>,
          document.body,
        )}

      {/* Unified styled secondary confirmation dialog */}
      {typeof document !== 'undefined' &&
        pending &&
        createPortal(
          <div
            className="luka-confirm-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="luka-confirm-title"
            onClick={(e) => {
              if (e.target === e.currentTarget) settle(false);
            }}
          >
            <div className={`luka-confirm-card is-${pending.options.tone}`}>
              <div className="luka-confirm-head">
                <div className={`luka-confirm-icon is-${pending.options.tone}`} aria-hidden="true">
                  {pending.options.tone === 'danger' ? '!' : pending.options.tone === 'warning' ? '⚠' : '?'}
                </div>
                <div className="luka-confirm-head-text">
                  <h3 id="luka-confirm-title" className="luka-confirm-title">
                    {pending.options.title}
                  </h3>
                  <p className="luka-confirm-msg">{pending.options.message}</p>
                  {pending.options.detail && <div className="luka-confirm-detail">{pending.options.detail}</div>}
                </div>
              </div>
              <div className="luka-confirm-foot">
                <button type="button" className="luka-btn" onClick={() => settle(false)}>
                  {pending.options.cancelText}
                </button>
                <button
                  ref={confirmBtnRef}
                  type="button"
                  className={`luka-btn ${pending.options.tone === 'danger' ? 'danger-solid' : 'primary'}`}
                  onClick={() => settle(true)}
                >
                  {pending.options.confirmText}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </AdminFeedbackContext.Provider>
  );
}
