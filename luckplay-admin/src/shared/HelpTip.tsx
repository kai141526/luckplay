import { useEffect, useId, useRef, useState } from 'react';

interface HelpTipProps {
  text: string;
  align?: 'left' | 'center' | 'right';
}

/**
 * Compact "?" tooltip badge for form labels and tab headers.
 * Opens on mouse hover OR click/focus; closes on mouse leave, outside click, or Escape.
 */
export function HelpTip({ text, align = 'left' }: HelpTipProps) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [clickPinned, setClickPinned] = useState(false);
  const wrapRef = useRef<HTMLSpanElement | null>(null);
  const tipId = useId();
  const isOpen = hoverOpen || clickPinned;

  useEffect(() => {
    if (!clickPinned) return;
    function onDocDown(ev: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setClickPinned(false);
      }
    }
    function onKey(ev: KeyboardEvent) {
      if (ev.key === 'Escape') {
        setClickPinned(false);
        setHoverOpen(false);
      }
    }
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [clickPinned]);

  return (
    <span
      ref={wrapRef}
      className="luka-help-tip"
      onMouseEnter={() => setHoverOpen(true)}
      onMouseLeave={() => {
        setHoverOpen(false);
        setClickPinned(false);
      }}
    >
      <button
        type="button"
        className={`luka-help-btn${isOpen ? ' is-open' : ''}`}
        aria-label="参数说明"
        aria-expanded={isOpen}
        aria-describedby={isOpen ? tipId : undefined}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setClickPinned((prev) => !prev);
        }}
        onFocus={() => setHoverOpen(true)}
        onBlur={() => setHoverOpen(false)}
      >
        ?
      </button>
      {isOpen && (
        <span
          id={tipId}
          role="tooltip"
          className={`luka-help-popover is-align-${align}`}
          onClick={(e) => e.stopPropagation()}
        >
          {text}
        </span>
      )}
    </span>
  );
}
