// Shared xTrails motion (the SpendingTrails feel): buttons ease towards the pointer,
// lift and press softly, a light in the accent follows the pointer over cards, and
// cards rise in as they scroll into view. Touch gets the press only; reduced motion
// turns it off. The behaviour lives in xt-motion.js, identical in every xTrails app.
import './xt-motion.css';
import './xt-motion.js';
// Shared xTrails keys (the BrainTrails control feel); after xt-motion.css, see index.css for the token mapping.
import './xt-keys.css';

declare global {
  interface Window {
    xtMotion?: { start(opts?: { buttons?: string; cards?: string; rise?: string }): void };
  }
}

const CARDS = '.lp-card, .connection-card, .import-card, .point-card, .post-card, .mob-stat, .map-stat, .feed-stat';

window.xtMotion?.start({
  buttons: '+ .lp-btn, .lp-chip, .theme-btn, .cb-choice',
  cards: CARDS,
  rise: '.lp-card, .connection-card, .import-card, .point-card, .post-card',
});
