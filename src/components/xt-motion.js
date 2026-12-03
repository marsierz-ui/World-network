// xTrails motion: the smooth buttons and pointer-following light of SpendingTrails,
// shared by every xTrails app (pairs with xt-motion.css). Safe to load twice.
//
//  - Buttons ease towards the pointer by a few pixels, lift a little while hovered and
//    sink softly when pressed. The movement is eased in JS (no CSS transition needed),
//    so it stays smooth whatever transitions an app's own CSS sets.
//  - A soft light in the app's --accent follows the pointer across buttons and cards,
//    like the sheen on the Liquid Glass bars. Cards you can click also lift 2 px.
//  - Cards and panels rise in a few ms apart the first time they scroll into view.
//  - A theme switch (html[data-theme] or a dark/light class) cross-fades its colours.
//
// Touch screens get the press only: nothing depends on hover, nothing follows a finger.
// prefers-reduced-motion turns all of it off (and the light, which is pointer motion too).
//
// Classic script:  <script src="xt-motion.js" data-cards=".card" data-rise=".card"></script>
// Module / React:  import './xt-motion.js'; window.xtMotion.start({ cards: '.card', rise: '.card' })
// Options (CSS selectors): buttons (pull, lift, press, light; start with '+' to add to
// the default list), cards (lift + light),
// rise (rise into view). Put data-xt-still on an element to leave it and its contents alone.
(function () {
  if (window.xtMotion) return;
  var doc = document, html = doc.documentElement;
  var BUTTONS = 'button, [role="button"], .btn, a.button, input[type="submit"], input[type="button"]';

  function mq(s) {
    return window.matchMedia ? matchMedia(s) : { matches: false, addEventListener: function () {} };
  }
  var still = mq('(prefers-reduced-motion: reduce)');
  var fine = mq('(hover: hover) and (pointer: fine)');
  function on(m, f) {
    if (m.addEventListener) m.addEventListener('change', f); else if (m.addListener) m.addListener(f);
  }

  var opt = { buttons: BUTTONS, cards: '', rise: '', selects: true };
  var started = false;

  // ---- eased per-element state: pull (x, y), press scale, light strength ----
  var live = new Map(), raf = 0, last = 0;
  function st(el) {
    var s = live.get(el);
    if (!s) {
      s = { x: 0, y: 0, k: 1, a: 0, tx: 0, ty: 0, tk: 1, ta: 0, light: false };
      live.set(el, s);
    }
    return s;
  }
  function kick() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function near(a, b, e) { return Math.abs(a - b) < e; }
  function frame(now) {
    raf = 0;
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    var f = Math.min(1, dt * 16), fa = Math.min(1, dt * 10), busy = false;
    live.forEach(function (s, el) {
      s.x += (s.tx - s.x) * f; s.y += (s.ty - s.y) * f; s.k += (s.tk - s.k) * Math.min(1, dt * 22); s.a += (s.ta - s.a) * fa;
      var done = near(s.x, s.tx, 0.02) && near(s.y, s.ty, 0.02) && near(s.k, s.tk, 0.0005) && near(s.a, s.ta, 0.005);
      if (done) { s.x = s.tx; s.y = s.ty; s.k = s.tk; s.a = s.ta; } else busy = true;
      var rest = s.tx === 0 && s.ty === 0 && s.tk === 1 && s.ta === 0;
      if (done && rest) {
        el.style.removeProperty('translate'); el.style.removeProperty('scale');
        el.style.removeProperty('--xt-ga'); el.classList.remove('xt-light');
        live.delete(el);
        return;
      }
      el.style.translate = s.x.toFixed(2) + 'px ' + s.y.toFixed(2) + 'px';
      el.style.scale = s.k === 1 ? '' : s.k.toFixed(4);
      if (s.light) el.style.setProperty('--xt-ga', s.a.toFixed(3));
    });
    if (busy) raf = requestAnimationFrame(frame); else last = 0;
  }

  function pick(t, sel) {
    if (!sel || !t || !t.closest) return null;
    var el = t.closest(sel);
    if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true' || el.closest('[data-xt-still]')) return null;
    return el;
  }
  function plain(el) {
    // The light is a background-image: leave elements that already paint one (gradients, glass).
    var cs = getComputedStyle(el);
    return cs.backgroundImage === 'none' && !el.classList.contains('lg');
  }

  var btn = null, card = null;
  function leave(el) {
    var s = live.get(el);
    if (!s) return;
    s.tx = 0; s.ty = 0; s.ta = 0; if (s.tk < 1) s.tk = 1;
    kick();
  }
  function aim(el, e, isBtn) {
    var r = el.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var s = st(el);
    var px = e.clientX - r.left, py = e.clientY - r.top;
    if (isBtn) {
      // Small controls are pulled up to 3 px towards the pointer; wide ones (nav rows,
      // full-width buttons) barely move.
      var pull = Math.max(0.6, Math.min(3, 360 / r.width));
      s.tx = ((px / r.width) - 0.5) * 2 * pull;
      s.ty = ((py / r.height) - 0.5) * 2 * pull * 0.6 - 1;
    } else {
      s.tx = 0; s.ty = s.lift ? -2 : 0; // only cards you can click lift; the rest just catch the light
    }
    if (s.light) {
      el.style.setProperty('--xt-mx', px.toFixed(0) + 'px');
      el.style.setProperty('--xt-my', py.toFixed(0) + 'px');
      el.style.setProperty('--xt-gr', Math.round(Math.max(60, Math.min(260, Math.max(r.width, r.height) * (isBtn ? 0.9 : 0.6)))) + 'px');
      s.ta = 1;
    }
    kick();
  }
  function enter(el, isBtn) {
    var s = st(el);
    if (!isBtn) s.lift = getComputedStyle(el).cursor === 'pointer';
    if (!s.light && plain(el)) { s.light = true; el.classList.add('xt-light'); }
  }

  function onMove(e) {
    if (e.pointerType === 'touch' || !fine.matches || still.matches) return;
    var b = pick(e.target, opt.buttons);
    var c = b ? null : pick(e.target, opt.cards);
    if (b !== btn) { if (btn) leave(btn); btn = b; if (b) enter(b, true); }
    if (c !== card) { if (card) leave(card); card = c; if (c) enter(c, false); }
    if (b) aim(b, e, true);
    if (c) aim(c, e, false);
  }
  function onOut(e) {
    if (e.relatedTarget) return; // left the window
    if (btn) leave(btn); if (card) leave(card); btn = card = null;
  }
  function onDown(e) {
    if (still.matches || (e.button && e.button !== 0)) return;
    var b = pick(e.target, opt.buttons);
    if (!b) return;
    var r = b.getBoundingClientRect();
    st(b).tk = r.width > 320 ? 0.99 : 0.96; // wide buttons sink less, so the edges do not jump
    kick();
  }
  function onUp() {
    live.forEach(function (s) { if (s.tk < 1) s.tk = 1; });
    kick();
  }

  // ---- rise into view ----
  var io = null, seen = new WeakSet(), scanQ = false;
  function scan(root) {
    if (!io || !opt.rise) return;
    var list = root.querySelectorAll ? root.querySelectorAll(opt.rise) : [];
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (seen.has(el) || el.closest('[data-xt-still]')) continue;
      seen.add(el); io.observe(el);
    }
  }
  function rise() {
    if (!opt.rise || !('IntersectionObserver' in window) || still.matches) return;
    io = new IntersectionObserver(function (es) {
      var n = 0;
      es.forEach(function (e) {
        if (!e.isIntersecting) return;
        var el = e.target;
        io.unobserve(el);
        el.style.setProperty('--xt-delay', Math.min(n++ * 60, 300) + 'ms');
        el.classList.add('xt-rise');
        el.addEventListener('animationend', function done(ev) {
          if (ev.target !== el) return;
          el.removeEventListener('animationend', done);
          el.classList.remove('xt-rise'); el.style.removeProperty('--xt-delay');
        });
      });
    }, { rootMargin: '0px 0px -4% 0px', threshold: 0.04 });
    scan(doc);
    new MutationObserver(function () {
      if (scanQ) return;
      scanQ = true;
      requestAnimationFrame(function () { scanQ = false; scan(doc); });
    }).observe(doc.body || html, { childList: true, subtree: true });
  }

  // ---- theme cross-fade ----
  function themeSig() {
    var b = doc.body, m = /\b(dark|light)\b/;
    return [html.getAttribute('data-theme'), (html.className.match ? html.className : '').match(m),
      b && b.getAttribute('data-theme'), b && (b.className.match ? b.className : '').match(m)].join('|');
  }
  function themeFade() {
    var sig = themeSig(), t = 0;
    var mo = new MutationObserver(function () {
      var now = themeSig();
      if (now === sig) return;
      sig = now;
      if (still.matches) return;
      html.classList.add('xt-theme-fade');
      clearTimeout(t);
      t = setTimeout(function () { html.classList.remove('xt-theme-fade'); }, 420);
    });
    var o = { attributes: true, attributeFilter: ['data-theme', 'class'] };
    mo.observe(html, o);
    if (doc.body) mo.observe(doc.body, o);
  }

  // ---- drop-down lists in the app's own look ----
  // A native <select> stays the real control (value, form, label, screen readers, phones).
  // With a mouse or trackpad its opening is taken over: instead of the plain system list,
  // a menu painted from the select's own colours, font and radius opens under it, with
  // the app's accent for the highlighted row. Keys work as in a system list: arrows,
  // Home/End, PageUp/Down, type-ahead, Enter or Space to choose, Escape or Tab to close.
  // Phones and tablets keep the native picker, which suits a finger better.
  // Leave one select native with data-xt-native (or the whole page: opts.selects = false).
  var menu = null;
  function solid(c) { return c && c !== 'transparent' && !/rgba?\([^)]*,\s*0\)$/.test(c); }
  function paintFrom(sel) {
    var cs = getComputedStyle(sel), bg = cs.backgroundColor, el = sel.parentElement;
    while (!solid(bg) && el) { bg = getComputedStyle(el).backgroundColor; el = el.parentElement; }
    if (!solid(bg)) bg = getComputedStyle(doc.body).backgroundColor;
    if (!solid(bg)) bg = getComputedStyle(html).backgroundColor;
    if (!solid(bg)) bg = '#fff';
    return { bg: bg, fg: cs.color, font: cs.font, radius: parseFloat(cs.borderTopLeftRadius) || 0, border: cs.borderTopColor };
  }
  function closeMenu(refocus) {
    if (!menu) return;
    var m = menu; menu = null;
    m.sel.removeAttribute('aria-expanded');
    removeEventListener('scroll', m.place, true); removeEventListener('resize', m.place);
    doc.removeEventListener('pointerdown', m.outside, true);
    m.box.classList.remove('xt-open');
    setTimeout(function () { m.box.remove(); }, still.matches ? 0 : 140);
    if (refocus) m.sel.focus({ preventScroll: true });
  }
  function choose(sel, i) {
    if (sel.selectedIndex !== i) {
      var set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'selectedIndex').set;
      set.call(sel, i); // native setter, so React and other frameworks see the change
      sel.dispatchEvent(new Event('input', { bubbles: true }));
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
  var uid = 0;
  function openMenu(sel) {
    closeMenu(false);
    var p = paintFrom(sel), box = doc.createElement('div'), rows = [], id = 'xt-menu-' + (++uid);
    box.className = 'xt-menu';
    box.setAttribute('role', 'listbox');
    box.id = id;
    box.tabIndex = -1;
    var lab = sel.labels && sel.labels[0] ? sel.labels[0].textContent.trim() : sel.getAttribute('aria-label');
    if (lab) box.setAttribute('aria-label', lab);
    box.style.setProperty('--xt-m-bg', p.bg);
    box.style.setProperty('--xt-m-fg', p.fg);
    box.style.setProperty('--xt-m-line', p.border);
    box.style.setProperty('--xt-m-r', Math.max(8, Math.min(18, p.radius + 4)) + 'px');
    box.style.font = p.font;
    box.dir = getComputedStyle(sel).direction;
    var kids = sel.children;
    for (var i = 0; i < kids.length; i++) add(kids[i], false);
    function add(n, inGroup) {
      if (n.tagName === 'OPTGROUP') {
        var h = doc.createElement('div'); h.className = 'xt-menu-group'; h.textContent = n.label; h.setAttribute('role', 'presentation');
        box.appendChild(h);
        for (var j = 0; j < n.children.length; j++) add(n.children[j], true);
        return;
      }
      if (n.tagName !== 'OPTION' || n.hidden) return;
      var r = doc.createElement('div');
      r.className = 'xt-menu-opt' + (inGroup ? ' xt-in-group' : '');
      r.setAttribute('role', 'option');
      r.id = id + '-' + n.index;
      r.textContent = n.label || n.textContent;
      if (n.lang) r.lang = n.lang;
      if (n.disabled || (n.parentElement.tagName === 'OPTGROUP' && n.parentElement.disabled)) r.setAttribute('aria-disabled', 'true');
      if (n.index === sel.selectedIndex) r.setAttribute('aria-selected', 'true');
      r.dataset.i = n.index;
      box.appendChild(r); rows.push(r);
    }
    var cur = -1;
    function mark(k, scroll) {
      if (cur >= 0 && rows[cur]) rows[cur].classList.remove('xt-active');
      cur = k;
      if (k < 0 || !rows[k]) { box.removeAttribute('aria-activedescendant'); return; }
      rows[k].classList.add('xt-active');
      box.setAttribute('aria-activedescendant', rows[k].id);
      if (scroll) rows[k].scrollIntoView({ block: 'nearest' });
    }
    function ok(k) { return rows[k] && rows[k].getAttribute('aria-disabled') !== 'true'; }
    function step(from, d) {
      for (var k = from + d; k >= 0 && k < rows.length; k += d) if (ok(k)) return k;
      return from;
    }
    function pickRow(k) { if (!ok(k)) return; choose(sel, +rows[k].dataset.i); closeMenu(true); }
    var typed = '', typedAt = 0;
    box.addEventListener('keydown', function (e) {
      var k = e.key, page = Math.max(1, Math.floor(box.clientHeight / 36));
      if (k === 'ArrowDown') mark(step(cur, 1), true);
      else if (k === 'ArrowUp') { if (e.altKey) { pickRow(cur); } else mark(step(cur, -1), true); }
      else if (k === 'Home') mark(step(-1, 1), true);
      else if (k === 'End') mark(step(rows.length, -1), true);
      else if (k === 'PageDown') mark(step(Math.min(rows.length - 1, cur + page - 1), 1), true);
      else if (k === 'PageUp') mark(step(Math.max(0, cur - page + 1), -1), true);
      else if (k === 'Enter' || k === ' ') { if (k === ' ' && typed && e.timeStamp - typedAt < 700) { typeAhead(' ', e.timeStamp); } else pickRow(cur); }
      else if (k === 'Escape') closeMenu(true);
      else if (k === 'Tab') { closeMenu(false); sel.focus({ preventScroll: true }); return; }
      else if (k.length === 1 && !e.ctrlKey && !e.metaKey) typeAhead(k, e.timeStamp);
      else return;
      e.preventDefault(); e.stopPropagation();
    });
    function typeAhead(ch, t) {
      typed = (t - typedAt > 700 ? '' : typed) + ch.toLowerCase(); typedAt = t;
      var start = typed.length === 1 ? cur + 1 : cur;
      for (var n = 0; n < rows.length; n++) {
        var k = (start + n) % rows.length;
        if (ok(k) && rows[k].textContent.trim().toLowerCase().indexOf(typed) === 0) { mark(k, true); return; }
      }
    }
    box.addEventListener('pointermove', function (e) {
      var r = e.target.closest && e.target.closest('.xt-menu-opt');
      if (r && rows.indexOf(r) !== cur && ok(rows.indexOf(r))) mark(rows.indexOf(r), false);
    });
    box.addEventListener('click', function (e) {
      var r = e.target.closest && e.target.closest('.xt-menu-opt');
      if (r) pickRow(rows.indexOf(r));
    });
    function place() {
      var r = sel.getBoundingClientRect(), vh = innerHeight, vw = innerWidth;
      if (r.bottom < 0 || r.top > vh) { closeMenu(false); return; }
      var below = vh - r.bottom - 8, above = r.top - 8, up = below < 220 && above > below;
      var max = Math.min(360, Math.max(120, up ? above : below));
      box.style.maxHeight = max + 'px';
      box.style.minWidth = r.width + 'px';
      var w = box.offsetWidth, left = Math.max(8, Math.min(r.left, vw - w - 8));
      box.style.left = left + 'px';
      if (up) { box.style.top = ''; box.style.bottom = (vh - r.top + 4) + 'px'; box.classList.add('xt-up'); }
      else { box.style.bottom = ''; box.style.top = (r.bottom + 4) + 'px'; box.classList.remove('xt-up'); }
    }
    function outside(e) { if (!box.contains(e.target) && e.target !== sel) closeMenu(false); }
    // Inside a modal <dialog>, the menu must live in the dialog to stay above it and clickable.
    var host = sel.closest('dialog[open]') || doc.body;
    host.appendChild(box);
    menu = { sel: sel, box: box, place: place, outside: outside };
    sel.setAttribute('aria-expanded', 'true');
    place();
    var now = rows.findIndex(function (r) { return r.getAttribute('aria-selected'); });
    mark(ok(now) ? now : step(-1, 1), true);
    addEventListener('scroll', place, true); addEventListener('resize', place);
    doc.addEventListener('pointerdown', outside, true);
    box.focus({ preventScroll: true });
    requestAnimationFrame(function () { box.classList.add('xt-open'); });
  }
  function menuFor(t) {
    if (!opt.selects || !t || t.tagName !== 'SELECT') return null;
    if (t.multiple || t.size > 1 || t.disabled || t.closest('[data-xt-native]')) return null;
    return t;
  }
  function selects() {
    doc.addEventListener('mousedown', function (e) {
      var sel = menuFor(e.target);
      if (!sel || e.button !== 0 || !fine.matches) return;
      e.preventDefault(); // no system list
      if (menu && menu.sel === sel) { closeMenu(true); return; }
      sel.focus({ preventScroll: true });
      openMenu(sel);
    }, true);
    doc.addEventListener('keydown', function (e) {
      var sel = menuFor(e.target);
      if (!sel || !fine.matches || menu) return;
      var k = e.key;
      if (k === ' ' || k === 'Enter' || (e.altKey && (k === 'ArrowDown' || k === 'ArrowUp')) || k === 'F4') {
        e.preventDefault();
        openMenu(sel);
      }
    }, true);
    on(fine, function () { closeMenu(false); });
  }

  function boot() {
    html.classList.add('xt-motion');
    if (opt.selects) selects();
    doc.addEventListener('pointermove', onMove, { passive: true });
    doc.addEventListener('pointerout', onOut, { passive: true });
    doc.addEventListener('pointerdown', onDown, { passive: true });
    doc.addEventListener('pointerup', onUp, { passive: true });
    doc.addEventListener('pointercancel', onUp, { passive: true });
    window.addEventListener('blur', onUp);
    on(fine, function () { if (btn) leave(btn); if (card) leave(card); btn = card = null; });
    rise();
    themeFade();
  }

  window.xtMotion = {
    start: function (o) {
      if (started) return;
      started = true;
      o = o || {};
      // buttons: '+ .my-btn' adds to the default list, anything else replaces it
      if (o.buttons) opt.buttons = /^\s*\+/.test(o.buttons) ? BUTTONS + ', ' + o.buttons.replace(/^\s*\+\s*,?/, '') : o.buttons;
      if (o.cards) opt.cards = o.cards;
      if (o.rise) opt.rise = o.rise;
      if (o.selects === false || o.selects === 'false') opt.selects = false;
      if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', boot); else boot();
    },
  };

  // Classic <script> tag: start with its data-* options. Imported as a module: call start().
  var me = doc.currentScript;
  if (me && me.tagName === 'SCRIPT') {
    var d = me.dataset || {};
    window.xtMotion.start({ buttons: d.buttons, cards: d.cards, rise: d.rise, selects: d.selects });
  }
})();
