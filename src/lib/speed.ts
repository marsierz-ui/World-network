// How fast buttons and screens are for people who agree to share it, and whether a slow one is slow only on weak
// devices. The question, the switch and the measuring are the same files in every xTrails app (feedback-loop
// packages/xt-speed, byte-identical copies). Button names come from the code while Vite builds (scripts/xt-names-vite.mjs).
import '../components/xt-ask.js';

type Ask = { start(o: { app: string; privacy: string; load: () => Promise<unknown>; button?: string; words?: () => Record<string, string> }): void; box(): HTMLElement | null };
const ask = () => (globalThis as unknown as { xtAsk: Ask }).xtAsk;

export function startSpeed(): void {
  ask().start({
    app: 'crowd',
    privacy: 'https://xtrails.net/privacy#speed',
    button: 'xk-key',
    load: () => import('../components/xt-speed.js'),
  });
}
/** The switch for Settings, or null where nothing is measured (not on crowd.xtrails.net). */
export const speedSwitch = (): HTMLElement | null => ask().box();
