// xt-ask: the question before xt-speed.js, and the switch behind it (README.md beside this file, "The question").
// Master copy: feedback-loop packages/xt-speed/xt-ask.js. Apps keep a byte-identical copy.
// Sets globalThis.xtAsk; nothing runs before start(). Before an answer nothing is measured, stored or sent.
(function (g) {
  const KEY = 'xt.speed'; const EVENT = 'xt-speed-choice';
  const WORDS = {
    title: 'Help us make this app faster?',
    text: 'Share how fast buttons and screens respond, and whether this device is a weak, medium or strong one, as totals. No content, no name, no ID. You can change this in Settings.',
    details: 'Details', no: 'No thanks', yes: 'Share times', box: 'Share how fast buttons and screens respond',
  };
  /** The app's own words where it has them; a function is asked again each time, for an app that changes its language. */
  const say = () => ({ ...WORDS, ...(typeof o.words === 'function' ? o.words() : o.words) });
  let o = null; let running = false; let card = null; let timer = 0;

  const choice = () => { try { const v = g.localStorage.getItem(KEY); return v === 'on' || v === 'off' ? v : null; } catch { return null; } };
  /** Only the live address measures; a test names its own (`url`). */
  const url = () => o && (o.url || (g.location.protocol === 'https:' && /\.xtrails\.net$/.test(g.location.hostname) ? 'https://stats.xtrails.net/t' : null));
  function choose(on) {
    try { g.localStorage.setItem(KEY, on ? 'on' : 'off'); } catch { /* not kept: asked again another day, and nothing is measured */ }
    g.dispatchEvent(new g.Event(EVENT));
  }

  function sync() {
    const want = choice() === 'on' && !!url();
    if (choice() && card) { card.remove(); card = null; }
    if (choice()) g.clearInterval(timer);
    if (want === running) return;
    running = want;
    if (!want) { if (g.xtSpeed) g.xtSpeed.stop(); return; }
    // Loaded only now: people who do not share never fetch it.
    o.load().then(() => {
      if (!running || !g.xtSpeed) return;
      g.xtSpeed.start({ app: o.app, url: url(), power: true });
      const name = o.screen && o.screen();
      if (name) g.xtSpeed.screen(name);
    }, () => { running = false; }); // offline
  }

  function el(tag, props, ...inside) {
    const { style, ...rest } = props;
    const e = Object.assign(g.document.createElement(tag), rest);
    Object.assign(e.style, style);
    e.append(...inside);
    return e;
  }
  const link = (w) => el('a', { href: o.privacy, target: '_blank', rel: 'noopener', style: { color: 'inherit' } }, w.details);
  const key = (name, words, on) => { const b = el('button', { type: 'button', className: o.button || '', style: { minHeight: '44px', flex: '1 1 0', cursor: 'pointer' }, onclick: () => choose(on) }, words); b.setAttribute('data-xt', name); return b; };
  function ask() {
    const w = say();
    card = el('section', { style: { position: 'fixed', zIndex: '2147483647', left: '12px', right: '12px', bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))', maxWidth: '400px', margin: '0 auto', boxSizing: 'border-box',
      padding: '14px 16px', borderRadius: '16px', background: 'var(--xt-ask-bg, Canvas)', color: 'var(--xt-ask-ink, CanvasText)', border: '1px solid var(--xt-ask-line, #8886)', boxShadow: '0 8px 30px #0005', font: '15px/1.4 inherit' } },
    el('strong', {}, w.title), el('p', { style: { margin: '6px 0 12px' } }, `${w.text} `, link(w)),
    el('div', { style: { display: 'flex', gap: '8px' } }, key('decline-times', w.no, false), key('accept-times', w.yes, true)));
    card.setAttribute('role', 'region'); card.setAttribute('aria-label', w.title);
    g.document.body.append(card);
  }
  // Never over a dialog, the camera, a film or someone typing.
  const busy = () => { const d = g.document; return d.hidden || (o.busy && o.busy()) || [...d.querySelectorAll('dialog[open],[role=dialog],[aria-modal=true]')].some((e) => e.getClientRects().length) || [...d.querySelectorAll('video')].some((v) => v.srcObject || !v.paused) || !!(d.activeElement && d.activeElement.matches('input,textarea,select')); };

  /**
   * app: its id in the statistics; privacy: the address of the text; load: () => a promise for xt-speed.js.
   * More: button (class of the app's own buttons), words, busy(), screen() where the address does not say it,
   * after (ms in front) and taps before the question, url for a test.
   */
  function start(options) {
    if (o) return;
    o = { after: 60000, taps: 5, ...options };
    if (!url()) { o = null; return; }
    g.addEventListener(EVENT, sync);
    g.addEventListener('storage', (e) => { if (e.key === KEY || e.key === null) sync(); });
    sync();
    if (choice() || g.navigator.globalPrivacyControl === true) return;
    let taps = 0; let ms = 0;
    g.addEventListener('click', () => { taps++; }, { capture: true, passive: true });
    timer = g.setInterval(() => {
      if (!g.document.hidden) ms += 1000;
      if (ms < o.after || taps < o.taps || busy()) return;
      g.clearInterval(timer);
      ask();
    }, 1000);
  }
  /** The switch for the app's settings, as an element, or null where nothing is measured. */
  function box() {
    if (!url()) return null;
    const w = say();
    const input = el('input', { type: 'checkbox', checked: choice() === 'on', style: { width: '22px', height: '22px', margin: '0', flex: 'none' }, onchange: () => choose(input.checked) });
    input.setAttribute('data-xt', 'toggle-times');
    g.addEventListener(EVENT, () => { input.checked = choice() === 'on'; });
    return el('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 12px' } },
      el('label', { style: { display: 'flex', alignItems: 'center', gap: '10px', minHeight: '44px', cursor: 'pointer' } }, input, w.box), link(w));
  }
  g.xtAsk = { start, box, choice, choose };
})(globalThis);
