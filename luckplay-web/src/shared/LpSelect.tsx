import type { ComponentProps } from 'react';

// Preserve native labels, keyboard navigation, form submission and touch pickers.
export function LpSelect({ className = 'lp-select', ...props }: ComponentProps<'select'>) {
  return <select className={className} {...props} />;
}
