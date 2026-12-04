import { create } from 'zustand';
import { supabase } from '../../lib/supabase';

// The xTrails help desk's support button, on crowd.xtrails.net only.
//
// The desk serves its button under /help on the app's xtrails.net host. Anywhere else (GitHub
// Pages, Railway, localhost in development) nothing is added and the old feedback button
// (features/feedback) stays. Once the desk's script has loaded, `active` turns true and the
// sidebar drops the old button, so exactly one button shows.

type XTSupportApi = {
  init(options: { app: string; getToken: () => Promise<string | null> }): void;
  open(what?: { type?: string; text?: string }): void;
  reset(): Promise<void>;
};

declare global {
  interface Window {
    XTSupport?: XTSupportApi;
  }
}

export const useSupport = create<{ active: boolean }>(() => ({ active: false }));

export function onXtrailsHost(loc: Pick<Location, 'protocol' | 'hostname'> = location): boolean {
  const host = loc.hostname;
  return loc.protocol === 'https:' && (host === 'xtrails.net' || host.endsWith('.xtrails.net'));
}

/** The signed-in user's access token, or null. Never throws. */
async function getToken(): Promise<string | null> {
  try {
    return (await supabase.auth.getSession()).data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

export function loadSupportButton(): void {
  if (!onXtrailsHost()) return;
  const script = document.createElement('script');
  script.src = '/help/widget/xt-support.js';
  script.addEventListener('load', () => {
    const xt = window.XTSupport;
    if (!xt) return; // not the desk's script: keep the old button
    try {
      xt.init({ app: 'crowd', getToken });
    } catch {
      return;
    }
    useSupport.setState({ active: true });
  });
  document.head.appendChild(script);
}

/** On sign-out: the desk session ends and what the button keeps on this device is removed. */
export function resetSupport(): void {
  try {
    window.XTSupport?.reset().catch(() => {});
  } catch {
    // nothing to reset
  }
}
