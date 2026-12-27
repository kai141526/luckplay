import { useEffect, useState } from 'react';

export type MessageType = 'success' | 'info' | 'warning' | 'error';

export interface MessageEntry {
  id: number;
  type: MessageType;
  content: string;
  durationMs: number;
  leaving?: boolean;
}

type Listener = (entries: MessageEntry[]) => void;

const MAX_VISIBLE = 4;
const DEDUPE_WINDOW_MS = 1500;
const LEAVE_ANIM_MS = 180;

let nextId = 1;
let entries: MessageEntry[] = [];
const listeners = new Set<Listener>();
const timers = new Map<number, number>();
const lastShownMap = new Map<string, number>();

function emit(): void {
  const snapshot = [...entries];
  listeners.forEach((fn) => fn(snapshot));
}

function clearTimer(id: number): void {
  const t = timers.get(id);
  if (t !== undefined) {
    window.clearTimeout(t);
    timers.delete(id);
  }
}

function removeEntry(id: number): void {
  clearTimer(id);
  const exists = entries.some((e) => e.id === id);
  if (!exists) return;
  entries = entries.map((e) => (e.id === id ? { ...e, leaving: true } : e));
  emit();
  window.setTimeout(() => {
    entries = entries.filter((e) => e.id !== id);
    emit();
  }, LEAVE_ANIM_MS);
}

function scheduleDismiss(id: number, durationMs: number): void {
  clearTimer(id);
  if (durationMs <= 0) return;
  const timer = window.setTimeout(() => removeEntry(id), durationMs);
  timers.set(id, timer);
}

function pushMessage(type: MessageType, content: string, durationMs?: number): number {
  const text = String(content ?? '').trim();
  if (!text) return 0;

  const now = Date.now();
  const dedupeKey = `${type}:${text}`;
  const prevTs = lastShownMap.get(dedupeKey) ?? 0;
  if (now - prevTs < DEDUPE_WINDOW_MS) {
    return 0;
  }
  lastShownMap.set(dedupeKey, now);

  const ms = durationMs ?? (type === 'error' ? 4200 : type === 'warning' ? 3800 : 3200);
  const id = nextId++;
  entries = [...entries.slice(-(MAX_VISIBLE - 1)), { id, type, content: text, durationMs: ms }];
  emit();
  if (typeof window !== 'undefined') {
    scheduleDismiss(id, ms);
  }
  return id;
}

export const appMessage = {
  success(content: string, durationMs?: number): number {
    return pushMessage('success', content, durationMs);
  },
  info(content: string, durationMs?: number): number {
    return pushMessage('info', content, durationMs);
  },
  warning(content: string, durationMs?: number): number {
    return pushMessage('warning', content, durationMs);
  },
  error(content: string, durationMs?: number): number {
    return pushMessage('error', content, durationMs);
  },
  dismiss(id: number): void {
    removeEntry(id);
  },
  destroy(): void {
    timers.forEach((t) => window.clearTimeout(t));
    timers.clear();
    entries = [];
    emit();
  },
};

function MessageIcon({ type }: { type: MessageType }) {
  if (type === 'success') {
    return (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <path d="m8.5 12.5 2.4 2.4 4.8-5.2" />
      </svg>
    );
  }
  if (type === 'warning') {
    return (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
        <line x1="12" y1="9" x2="12" y2="13" />
        <line x1="12" y1="17" x2="12.01" y2="17" />
      </svg>
    );
  }
  if (type === 'error') {
    return (
      <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <circle cx="12" cy="12" r="10" />
        <line x1="15" y1="9" x2="9" y2="15" />
        <line x1="9" y1="9" x2="15" y2="15" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="16" x2="12" y2="12" />
      <line x1="12" y1="8" x2="12.01" y2="8" />
    </svg>
  );
}

export function MessageHost() {
  const [list, setList] = useState<MessageEntry[]>(entries);

  useEffect(() => {
    listeners.add(setList);
    setList([...entries]);
    return () => {
      listeners.delete(setList);
    };
  }, []);

  if (list.length === 0) return null;

  return (
    <div className="lp-msg-root" role="region" aria-live="polite" aria-label="Notifications">
      {list.map((item) => (
        <div
          key={item.id}
          className={`lp-msg-item is-${item.type}${item.leaving ? ' is-leaving' : ''}`}
          role={item.type === 'error' || item.type === 'warning' ? 'alert' : 'status'}
          onMouseEnter={() => clearTimer(item.id)}
          onMouseLeave={() => scheduleDismiss(item.id, 1800)}
          onClick={() => removeEntry(item.id)}
        >
          <span className="lp-msg-icon">
            <MessageIcon type={item.type} />
          </span>
          <span className="lp-msg-text">{item.content}</span>
        </div>
      ))}
    </div>
  );
}
