import type { ReactNode } from 'react';

// Background on a setting or a figure, one tap away instead of always on screen.
// Native <details>: no script, keyboard and screen readers work out of the box.
export function Info({ children, label = 'How this works' }: { children: ReactNode; label?: string }) {
  return (
    <details className="xt-info">
      <summary aria-label={label} title={label}>
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 16v-4" />
          <path d="M12 8h.01" />
        </svg>
      </summary>
      <div className="xt-info-body">{children}</div>
    </details>
  );
}
