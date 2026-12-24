import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

interface HelpTipProps {
  text: string;
  align?: 'left' | 'center' | 'right';
}

interface PopoverPos {
  top: number;
  left: number;
  placement: 'top' | 'bottom';
}

/**
 * Compact "?" tooltip badge rendered into document.body via React Portal (position: fixed, z-index: 9999).
 * Never clipped by table overflow-x, sticky headers, card titles, or modal bounds.
 * Opens on hover OR click/focus; closes on mouse leave, outside click, scroll, or Escape.
 */
export function HelpTip({ text, align = 'left' }: HelpTipProps) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [clickPinned, setClickPinned] = useState(false);
  const [pos, setPos] = useState<PopoverPos | null>(null);
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLSpanElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const tipId = useId();
  const isOpen = hoverOpen || clickPinned;

  const clearCloseTimer = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleHoverClose = () => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setHoverOpen(false);
      setClickPinned(false);
    }, 90);
  };

  const updatePosition = useCallback(() => {
    const btn = btnRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const popWidth = Math.min(290, window.innerWidth - 24);
    const popHeight = popRef.current?.offsetHeight ?? 76;

    let placement: 'top' | 'bottom' = 'top';
    let top = rect.top - popHeight - 8;
    if (top < 12) {
      placement = 'bottom';
      top = rect.bottom + 8;
    }

    let left = rect.left;
    if (align === 'center') {
      left = rect.left + rect.width / 2 - popWidth / 2;
    } else if (align === 'right') {
      left = rect.right - popWidth;
    }
    const maxLeft = Math.max(12, window.innerWidth - popWidth - 12);
    left = Math.min(Math.max(12, left), maxLeft);

    setPos({ top, left, placement });
  }, [align]);

  useLayoutEffect(() => {
    if (!isOpen) {
      setPos(null);
      return;
    }
    updatePosition();
    const raf = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(raf);
  }, [isOpen, updatePosition, text]);

  useEffect(() => {
    if (!isOpen) return;
    const onScrollOrResize = () => updatePosition();
    const onDocDown = (ev: MouseEvent) => {
      const target = ev.target as Node;
      if (btnRef.current?.contains(target) || popRef.current?.contains(target)) return;
      setClickPinned(false);
      setHoverOpen(false);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setClickPinned(false);
        setHoverOpen(false);
      }
    };
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [isOpen, updatePosition]);

  useEffect(() => () => clearCloseTimer(), []);

  return (
    <span
      className="luka-help-tip"
      onMouseEnter={() => {
        clearCloseTimer();
        setHoverOpen(true);
      }}
      onMouseLeave={scheduleHoverClose}
    >
      <button
        ref={btnRef}
        type="button"
        className={`luka-help-btn${isOpen ? ' is-open' : ''}`}
        aria-label="参数说明"
        aria-expanded={isOpen}
        aria-describedby={isOpen ? tipId : undefined}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          clearCloseTimer();
          setClickPinned((prev) => !prev);
        }}
        onFocus={() => {
          clearCloseTimer();
          setHoverOpen(true);
        }}
        onBlur={scheduleHoverClose}
      >
        ?
      </button>
      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            ref={popRef}
            id={tipId}
            role="tooltip"
            className="luka-help-popover-portal"
            style={{
              top: pos ? `${pos.top}px` : '-9999px',
              left: pos ? `${pos.left}px` : '-9999px',
              visibility: pos ? 'visible' : 'hidden',
            }}
            onMouseEnter={clearCloseTimer}
            onMouseLeave={scheduleHoverClose}
            onClick={(e) => e.stopPropagation()}
          >
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}
