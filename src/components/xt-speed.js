// xt-speed: how fast every button and screen of an app is for real people (README.md beside this file).
// Master copy: feedback-loop packages/xt-speed/xt-speed.js. Apps keep a byte-identical copy.
// `import './xt-speed.js'` or <script src="xt-speed.js">: both set globalThis.xtSpeed; nothing runs before start().
(function (g) {
  const LIMITS = [50, 100, 200, 300, 500, 1000, 2000, 5000]; // upper bounds in ms; the ninth bucket is everything above
  const QUIET = 150; const CAP = 10000; const MOST = 60;
  const CONTROL = '[data-xt],button,summary,select,a[href],input[type=checkbox],input[type=radio],input[type=submit],input[type=button],'
    + ['button', 'tab', 'menuitem', 'switch', 'checkbox', 'option'].map((r) => `[role=${r}]`).join();
  const WATCH = { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'src', 'disabled', 'aria-expanded', 'aria-selected', 'aria-checked', 'aria-pressed', 'aria-busy'] };
  const CAPTURE = { capture: true, passive: true };
  const now = () => g.performance.now();
  const bucket = (ms) => { const i = LIMITS.findIndex((x) => ms <= x); return i < 0 ? 8 : i; };

  // ---- how fast this device computes: one of three words, from a fixed piece of work of its own, never from what the
  // browser tells of the device. 100,000 steps and a sort: 4 ms on a server core of 2.1 GHz, 25 ms on one held to a sixth.
  const POWER = [6, 12]; // ms: up to 6 strong, up to 12 medium, above that weak
  const powerOf = (ms) => (ms < 0.5 || ms >= 100 ? null : ms <= POWER[0] ? 'strong' : ms <= POWER[1] ? 'medium' : 'weak'); // a clock that only knows tenths of a second says nothing
  function work() {
    const t = now(); const list = []; let x = 1;
    for (let i = 0; i < 1e5; i++) { x = (x * 48271) % 2147483647; if (!(i & 15)) list.push({ k: `k${x}` }); }
    list.sort((a, b) => (a.k < b.k ? -1 : 1));
    return now() - t;
  }
  /** Five times when the page has nothing to do; the quickest counts, the others were held up by something else. */
  function measurePower(mine, left = 5, best = Infinity) {
    g.setTimeout(() => (g.requestIdleCallback || ((f) => f()))(() => {
      if (o !== mine) return;
      if ((open && !open.quiet) || g.document.visibilityState === 'hidden') measurePower(mine, left, best); // somebody waits for a result
      else { const ms = Math.min(best, work()); if (left > 1) measurePower(mine, left - 1, ms); else mine.power = powerOf(ms); }
    }), left === 5 ? 3000 : 300);
  }

  // ---- names: never text on the page, never what was typed
  const tidy = (s, n = 60) => String(s).trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{M}\p{N}_.:/-]/gu, '').replace(/\d{4,}/g, 'N').slice(0, n);
  /** An id or class a person wrote: no long number, no uuid, no counter at the end, no random token. */
  const stable = (s) => !!s && s.length < 41 && !/[^\w.-]|\d{4}|[-_]\d+$/.test(s) && !s.split(/[-_.]/).some((p) => p.length > 7 && /\d/.test(p) && /[a-z]/i.test(p));
  function nameOf(el, labels) {
    const at = (k) => el.getAttribute(k);
    if (at('data-xt')) return tidy(at('data-xt'));
    if (stable(at('id'))) return at('id');
    const label = labels && [at('aria-label'), at('title'), at('name')].find((x) => x && x.trim().length < 41 && !/@|\d{4}/.test(x));
    if (label) return tidy(label);
    const cls = (at('class') || '').split(/\s+/).find((c) => stable(c) && !/^(is|has)-/.test(c));
    return el.tagName.toLowerCase() + (cls ? `.${cls}` : '');
  }
  const screenOf = (path) => tidy(path.split(/[?#]/)[0].split('/').map((s) => (!s || /^[a-z][a-z.-]{0,23}$/i.test(s) ? s : ':id')).join('/') || '/', 80);
  const pathNow = () => { const { hash, pathname } = g.location; return /^#!?\//.test(hash) ? hash.replace(/^#!?/, '').split('?')[0] : pathname; };

  let o = null;        // what start() was given; null: off
  let undo = [];       // puts back what was wrapped
  let totals; let taps; let open; let path; let screen; let own; let down; let exact; let seen; let marks; let files;

  function add(s, c, measure, ms) {
    const k = `${s}\n${c}`;
    let e = totals.get(k);
    if (!e) totals.set(k, e = { s, c, n: 0 });
    (e[measure] ||= Array(9).fill(0))[bucket(ms)]++;
    e.n++;
  }

  // ---- when is the result on screen: one watch at a time, for a tap, a screen, or a tap that opened a screen
  function begin(t) {
    settle();
    const w = open = { t, since: now(), last: 0, waits: 0, tap: null, load: null, quiet: false, final: false };
    seen.observe(g.document, WATCH);
    (g.requestIdleCallback || g.setTimeout)(() => look(w), { timeout: 500 });
    return w;
  }
  function look(w) {
    if (w !== open || w.quiet) return;
    const left = QUIET - (now() - Math.max(w.last, w.since));
    // A route change always draws something, so a screen waits for its first change; a tap may change nothing.
    const blank = !w.last && w.load && w.load.t;
    if (now() - w.t > CAP) { if (!blank) w.last = w.t + CAP; w.final = true; rest(w); } else if (!w.waits && !blank && left <= 0) rest(w);
    else g.setTimeout(look, w.waits || blank ? QUIET : left + 1, w);
  }
  const rest = (w) => { w.quiet = true; seen.disconnect(); };
  /** The end of a watch: counted when the page had become quiet, else dropped (another tap, a hidden tab). */
  function settle() {
    const w = open;
    open = null;
    if (!w) return;
    seen.disconnect();
    if (!w.quiet || !w.last) return; // nothing changed on the page: there is no result to time
    if (w.tap) add(w.tap.s, w.tap.c, 'd', Math.max(w.last - w.tap.t, w.tap.r));
    if (w.load) add(w.load.s, '', 'l', w.last - w.load.t);
  }
  function track(p) {
    const w = open;
    if (!w || w.quiet || !p || !p.then) return;
    w.waits++;
    const end = () => { w.waits--; w.last = now(); };
    p.then(end, end);
  }

  // ---- taps
  function tapped(el, e, only) {
    const t = e.timeStamp;
    const tap = { s: screen, c: nameOf(el, o.labels), from: down && t - down < CAP ? down : t, t, r: -1, only };
    down = 0;
    if (taps.push(tap) > 5) reacted(taps.shift());
    begin(t).tap = tap;
  }
  /** No entry means a paint within 16 ms, where the browser tells every tap. Too young: it may still come. */
  function reacted(tap) {
    if (tap.only) return;
    if (tap.r >= 0) add(tap.s, tap.c, 'r', tap.r);
    else if (exact && now() - tap.t > 1000) add(tap.s, tap.c, 'r', 0);
  }
  const onDown = (e) => { down = e.timeStamp; if (e.type === 'keydown' && !e.repeat) settle(); };
  function onClick(e) {
    if (!e.isTrusted) return;
    settle();
    const el = e.target.closest && e.target.closest(CONTROL);
    if (el && !el.disabled) tapped(el, e);
  }
  const onChange = (e) => { if (e.isTrusted && e.target.tagName === 'SELECT') tapped(e.target, e, true); };
  const onSubmit = (e) => { if (e.isTrusted && !(open && open.tap && e.timeStamp - open.tap.t < 100)) tapped(e.submitter || e.target, e); };
  const onEvents = (list) => {
    for (const x of list) if (x.interactionId || x.entryType === 'first-input') for (const tap of taps) if (x.startTime >= tap.from - 1 && x.startTime <= tap.t + 1) tap.r = Math.max(tap.r, x.duration);
  };
  /** A screen's own scripts and styles count too: import() is no fetch, it is only seen once it has arrived. */
  const onFiles = (list) => {
    for (const x of list) {
      const w = open;
      if (!w || w.final || !/\.(m?js|css)(\?|$)/.test(x.name) || x.startTime < w.t || x.startTime > Math.max(w.last, w.since) + QUIET || now() - w.t > CAP) continue;
      w.last = now();
      if (w.quiet) { w.quiet = false; seen.observe(g.document, WATCH); g.setTimeout(look, QUIET, w); }
    }
  };

  // ---- screens
  function opened(name, t) {
    screen = name;
    // Inside an unfinished tap or load it belongs to that one (a redirect, a tap that opens a screen).
    const w = open && !open.quiet ? open : begin(t);
    w.load = { s: name, t: w.load ? w.load.t : t };
  }
  function moved() {
    const p = pathNow();
    if (own || p === path) return;
    path = p;
    opened(screenOf(p), now());
  }

  // ---- sending: once, when the page is left
  const trim = (a) => a.slice(0, a.findLastIndex((n) => n) + 1);
  function send() {
    const rows = [...totals.values()].sort((a, b) => b.n - a.n).slice(0, MOST);
    if (!rows.length) return;
    for (const r of rows) totals.delete(`${r.s}\n${r.c}`);
    const body = JSON.stringify({ v: 1, app: o.app, device: o.device, ...(typeof o.power === 'string' && { power: o.power }), rows: rows.map(({ s, c, r, d, l }) => ({ s, ...(c && { c }), ...(r && { r: trim(r) }), ...(d && { d: trim(d) }), ...(l && { l: trim(l) }) })) });
    try {
      if (o.cors || !g.navigator.sendBeacon(o.url, body)) o.fetch.call(g, o.url, { method: 'POST', body, keepalive: true, credentials: 'omit' }).catch(() => {});
    } catch { /* statistics never break a page */ }
  }
  function leave() {
    if (marks) onEvents(marks.takeRecords());
    settle();
    taps.splice(0).forEach(reacted);
    send();
  }

  // ---- on and off
  function wrap(host, key, make) {
    const was = host && host[key];
    if (typeof was !== 'function') return;
    const mine = host[key] = make(was);
    undo.push(() => { if (host[key] === mine) host[key] = was; });
  }
  function observe(type, fn, more) {
    try { const x = new g.PerformanceObserver((l) => fn(l.getEntries())); x.observe({ type, ...more }); return x; } catch { return null; }
  }
  function start(options) {
    if (o || !g.document || !options || !options.url) return;
    const width = (n) => g.matchMedia(`(max-width:${n}px)`).matches;
    o = { ...options, fetch: g.fetch, device: options.device || (width(699) ? 'phone' : width(1099) ? 'tablet' : 'desktop') };
    totals = new Map(); taps = []; open = null; own = false; down = 0;
    seen = new g.MutationObserver(() => { if (open) open.last = now(); });
    exact = 'interactionId' in ((g.PerformanceEventTiming || {}).prototype || {});
    marks = observe(exact ? 'event' : 'first-input', onEvents, exact ? { durationThreshold: 16 } : { buffered: true });
    exact = exact && !!marks;
    files = observe('resource', onFiles);
    const on = (host, type, fn) => { host.addEventListener(type, fn, CAPTURE); undo.push(() => host.removeEventListener(type, fn, CAPTURE)); };
    const d = g.document;
    on(d, 'pointerdown', onDown); on(d, 'keydown', onDown); on(d, 'click', onClick); on(d, 'change', onChange); on(d, 'submit', onSubmit);
    on(d, 'visibilitychange', () => { if (d.visibilityState === 'hidden') leave(); });
    on(g, 'pagehide', leave); on(g, 'popstate', moved); on(g, 'hashchange', moved);
    const after = (was) => function (...a) { const r = was.apply(this, a); track(r); return r; };
    wrap(g, 'fetch', after);
    for (const k of ['json', 'text', 'blob', 'arrayBuffer']) wrap((g.Response || {}).prototype, k, after);
    wrap((g.XMLHttpRequest || {}).prototype, 'send', (was) => function (...a) { track(new Promise((r) => this.addEventListener('loadend', r, { once: true }))); return was.apply(this, a); });
    for (const k of ['pushState', 'replaceState']) wrap(g.history, k, (was) => function (...a) { const r = was.apply(this, a); moved(); return r; });
    if (o.power === true) measurePower(o);
    path = pathNow();
    screen = screenOf(path);
    // The page start counts when start() comes in time to see its end.
    if (now() < CAP && d.visibilityState !== 'hidden') { opened(screen, 0); if (d.readyState !== 'complete') open.last = now(); }
  }
  /** Consent taken back, sign-out: nothing more is measured, and what was not sent yet is thrown away. */
  function stop() {
    if (!o) return;
    undo.forEach((f) => f()); undo = [];
    for (const x of [seen, marks, files]) if (x) x.disconnect();
    o = open = null; totals.clear(); taps = [];
  }
  g.xtSpeed = {
    start, stop, LIMITS, bucket, nameOf, screenOf, powerOf,
    /** A screen opens now, and this is its name. From the first call on the address is no longer looked at. */
    screen(name) { if (o) { own = true; opened(tidy(name, 80), now()); } },
    /** The result is on screen now; do not wait for quiet. `name` renames the control that was tapped. */
    mark(name) { const w = open; if (!w || w.quiet) return; w.last = now(); w.final = true; if (name && w.tap) w.tap.c = tidy(name); rest(w); },
  };
})(globalThis);
