/*
 * Mini page hooks  (CONTRACT docs/CONTRACT.md § 3.1.1: `console` and `network`)
 * =====================================================================================================
 * Runs in the PAGE world, at document start, in every frame, on engines that have no native feed for console
 * messages and requests (WKWebView; WebKitGTK for the console). Engines with a native feed (CDP:
 * `Runtime.consoleAPICalled`, `Network.*`; WebKitGTK `resource-load-started`) do not use the parts they replace.
 * Chromium (CDP) needs none of this.
 *
 * Sub-frames only report presses (CONTRACT § 5); the console and network logs are the top document's (the
 * per-page rings of § 3.1.1). WebKit never gave sub-frames `window.ipc`, so this is what they already did.
 *
 * It observes and reports; it changes nothing the page can depend on beyond wrapping `console.*`, `fetch` and
 * `XMLHttpRequest`. It reports through wry's `window.ipc.postMessage`, captured at document start, tagged with a
 * per-launch nonce the native side checks. No global is added. The page can see its own console entries being
 * forwarded at most, and could forge console/network entries about itself, which is harmless data.
 *
 * Cost (it runs on every page, benchmarks included): log entries go to a bounded ring in the page, not over IPC
 * one by one. The ring is posted in a few messages of up to BATCH entries:
 *   - within STREAM_MS while ATTACHED: an automation call into the page dispatched the attach event (its name is a
 *     per-launch secret, sent from the isolated world; the page cannot learn it) less than LEASE_MS ago; the
 *     first attach replays the ring;
 *   - within STREAM_MS of an error entry (the `console` error event of § 3.1.1 stays prompt);
 *   - otherwise at most once per LAZY_MS, and on `pagehide` (the host ring is kept across navigations).
 * A page that logs nothing posts nothing.
 *
 * Placeholders substituted by crates/mini-desktop/src/automation.rs: __MINI_NONCE__ and __MINI_ATTACH__
 * (strings), __MINI_CONSOLE__ and __MINI_NETWORK__ (true/false).
 *
 * Messages: JSON text {n: nonce, b: [event...]} with
 *   {k:"c", l:"error"|"warning"|"info"|"log"|"debug", t:text, s:source url, ln:line, ts:ms}
 *   {k:"n", m:method, u:url, st:status, ty:type, ms:duration, by:bytes, f:failed, ts:ms}
 *   {k:"p", ts:ms}   a press selects the owning pane and dismisses open shell menus (CONTRACT § 5)
 *   {k:"d", ts:ms}   the top document changed while a wait is pending (the agent's `watch`; the host drops it
 *                    unless that page is armed)
 *   {k:"g", ts:ms}   the person pressed the agent's cursor (Visible hands: the overlay's press target, isolated
 *                    world, dispatches ATTACH + ':grab' on a trusted press; the host drops it unless the page's
 *                    overlay asked for presses)
 *   {k:"m", ts:ms}   the person pressed one of their marks (Gathered highlights: the marks layer, isolated
 *                    world, dispatches ATTACH + ':mark'; the host drops it unless the page's marks asked for presses)
 */
(() => {
  'use strict';
  var NONCE = '__MINI_NONCE__';
  var ATTACH = '__MINI_ATTACH__';
  var WANT_CONSOLE = __MINI_CONSOLE__;
  var WANT_NETWORK = __MINI_NETWORK__;
  var ipc = window.ipc;
  var post = ipc && typeof ipc.postMessage === 'function' && ipc.postMessage.bind(ipc);
  var JSONstringify = JSON.stringify;
  var setTimeout_ = window.setTimeout.bind(window);
  var now = Date.now.bind(Date);

  // WebKit exposes its native handler in subframes where wry omits the window.ipc wrapper.
  var pressIPC = ipc || window.webkit?.messageHandlers?.ipc;
  if (pressIPC && typeof pressIPC.postMessage === 'function') {
    const postPress = pressIPC.postMessage.bind(pressIPC);
    window.addEventListener(window.PointerEvent ? 'pointerdown' : 'mousedown', (e) => {
      if (e.isTrusted) postPress(JSONstringify({ n: NONCE, b: [{ k: 'p', ts: now() }] }));
    }, { capture: true, passive: true });
  }
  // A wait's DOM-change notice: the agent's observer (isolated world, armed only while a wait is pending) dispatches
  // ATTACH + ':dom'; forwarded at most every 50 ms. Top document only, like the logs.
  if (post && window === window.top) {
    let domAt = 0;
    window.addEventListener(`${ATTACH}:dom`, () => {
      var t = now();
      if (t - domAt < 50) return;
      domAt = t;
      try { post(JSONstringify({ n: NONCE, b: [{ k: 'd', ts: t }] })); } catch (_e) { /* the native side is gone */ }
    }, true);
  }
  // A press on the agent's cursor (Visible hands): the overlay's press target dispatches ATTACH + ':grab'. Top document
  // only, where the overlay is drawn; one notice per 300 ms is plenty for a press.
  if (post && window === window.top) {
    let grabAt = 0;
    window.addEventListener(`${ATTACH}:grab`, () => {
      var t = now();
      if (t - grabAt < 300) return;
      grabAt = t;
      try { post(JSONstringify({ n: NONCE, b: [{ k: 'g', ts: t }] })); } catch (_e) { /* the native side is gone */ }
    }, true);
  }
  // A press on one of the person's marks (Gathered highlights): the marks layer dispatches ATTACH + ':mark'. Which mark
  // stays in the page agent's world; the host only learns that one was pressed.
  if (post && window === window.top) {
    let markAt = 0;
    window.addEventListener(`${ATTACH}:mark`, () => {
      var t = now();
      if (t - markAt < 300) return;
      markAt = t;
      try { post(JSONstringify({ n: NONCE, b: [{ k: 'm', ts: t }] })); } catch (_e) { /* the native side is gone */ }
    }, true);
  }
  if (!post || window !== window.top || !(WANT_CONSOLE || WANT_NETWORK)) return;

  var RING = 200;            // entries kept in the page between posts (the oldest go first)
  var BATCH = 50;            // entries per message
  var STREAM_MS = 100;       // post delay while attached, or after an error
  var LAZY_MS = 1000;        // post delay for unattached console entries
  var NET_LAZY_MS = 5000;    // calmer post delay for unattached network timing entries (ATTACH replays immediately)
  var LEASE_MS = 30000;      // how long one attach keeps the page attached
  var MAX_PER_SECOND = 400;  // entries taken per second; a page that spams cannot flood the app
  var clearTimeout_ = window.clearTimeout.bind(window);

  var ring = new Array(RING);
  var ringHead = 0;
  var ringLen = 0;
  var attachedUntil = 0;
  var timer = 0;             // the pending post, and when it is due
  var timerAt = 0;
  var windowStart = 0;
  var windowCount = 0;

  function send() {
    if (timer) { clearTimeout_(timer); timer = 0; }
    if (!ringLen) return;
    var all = new Array(ringLen);
    for (var j = 0; j < ringLen; j++) all[j] = ring[(ringHead + j) % RING];
    ringHead = 0;
    ringLen = 0;
    // The host reads at most 100 entries and 512 KiB per message.
    for (let i = 0; i < all.length; i += BATCH) {
      try { post(JSONstringify({ n: NONCE, b: all.slice(i, i + BATCH) })); } catch (_e) { return; /* the native side is gone */ }
    }
  }
  function schedule(delay) {
    var at = now() + delay;
    if (timer) {
      if (timerAt <= at) return;
      clearTimeout_(timer);
    }
    timerAt = at;
    timer = setTimeout_(send, delay);
  }
  // Whether this second's quota is spent; checked before an entry is built, so a spamming page costs little.
  function over() {
    var t = now();
    if (t - windowStart > 1000) { windowStart = t; windowCount = 0; }
    return windowCount >= MAX_PER_SECOND;
  }
  function emit(ev) {
    if (over()) return;
    windowCount++;
    var t = now();
    ev.ts = t;
    if (ringLen < RING) {
      ring[(ringHead + ringLen) % RING] = ev;
      ringLen++;
    } else {
      ring[ringHead] = ev;
      ringHead = (ringHead + 1) % RING;
    }
    var delay = (t < attachedUntil || (ev.k === 'c' && ev.l === 'error'))
      ? STREAM_MS
      : (ev.k === 'n' ? NET_LAZY_MS : LAZY_MS);
    schedule(delay);
  }
  window.addEventListener(ATTACH, () => {
    attachedUntil = now() + LEASE_MS;
    if (ringLen) schedule(0);
  }, true);
  window.addEventListener('pagehide', send, true);
  function clip(s, n) { s = String(s); return s.length > n ? s.slice(0, n) : s; }

  // ------------------------------------------------------------------ console
  if (WANT_CONSOLE) {
    var show = (a) => {
      try {
        if (typeof a === 'string') return a;
        if (a instanceof Error) return String(a); // its stack begins with its words in one engine, and with a place in another
        if (a === undefined) return 'undefined';
        if (typeof a === 'function') return `function ${a.name || ''}`;
        if (typeof a === 'object' && a !== null) { var s = JSONstringify(a); return s === undefined ? String(a) : s; }
        return String(a);
      } catch (_e) { return Object.prototype.toString.call(a); }
    };
    // The first place a stack names from line `from` on: "name@url:line:col" (WebKit) or "at name (url:line:col)" (V8).
    const placeIn = (stack, from, skip) => {
      const lines = String(stack || '').split('\n');
      for (let i = from; i < lines.length && i < 60; i++) {
        const m = /(https?:[^\s)]+?|file:[^\s)]+?|blob:[^\s)]+?):(\d+):\d+\)?\s*$/.exec(lines[i]);
        if (m && !skip?.test(m[1])) return { s: m[1], ln: parseInt(m[2], 10) };
      }
      return null;
    };
    const LIBRARY = /\/node_modules\/|\/@vite\/|\/@react-refresh/;
    /** Where an error was made, past the libraries it went through; null when `e` is no error or says no place. */
    const madeAt = (e) => { try { return e instanceof Error ? placeIn(e.stack, 0, LIBRARY) || placeIn(e.stack, 0) : null; } catch (_e) { return null; } };
    var where = () => {
      // The first frame outside this script.
      try { return placeIn(new Error().stack, 2) || { s: location.href, ln: 0 }; } catch (_e) { return { s: location.href, ln: 0 }; }
    };
    var wrap = (name, level) => {
      var orig = console[name];
      if (typeof orig !== 'function') return;
      console[name] = function (...args) {
        if (over()) return orig.apply(console, args);
        try {
          var text;
          if (name === 'assert') {
            if (args[0]) return orig.apply(console, args);
            text = `Assertion failed${args.length > 1 ? `: ${args.slice(1).map(show).join(' ')}` : ''}`;
          } else {
            text = args.map(show).join(' ');
          }
          // An error that is passed on says where it was made, which is where to look; the line that logs it does not.
          const made = level === 'error' ? args.map(madeAt).find(Boolean) : null;
          var w = made || ((level === 'error' || now() < attachedUntil) ? where() : { s: location.href, ln: 0 });
          emit({ k: 'c', l: level, t: clip(text, 2000), s: clip(w.s, 500), ln: w.ln });
        } catch (_e) { /* never break the page's logging */ }
        return orig.apply(console, args);
      };
    };
    wrap('log', 'log'); wrap('info', 'info'); wrap('debug', 'debug'); wrap('warn', 'warning'); wrap('error', 'error'); wrap('assert', 'error');
    window.addEventListener('error', (e) => {
      try {
        if (e.target && e.target !== window && e.target.tagName) return; // resource errors are network entries
        emit({ k: 'c', l: 'error', t: clip(`Uncaught ${e.error?.message ? `${String(e.error.name || 'Error')}: ${String(e.error.message)}` : e.message || 'error'}`, 2000), s: clip(e.filename || location.href, 500), ln: e.lineno || 0 });
      } catch (_x) { /* ignore */ }
    }, true);
    window.addEventListener('unhandledrejection', (e) => {
      try {
        const made = madeAt(e.reason) || { s: location.href, ln: 0 };
        emit({ k: 'c', l: 'error', t: clip(`Unhandled promise rejection: ${show(e.reason)}`, 2000), s: clip(made.s, 500), ln: made.ln });
      } catch (_x) { /* ignore */ }
    }, true);
  }

  // ------------------------------------------------------------------ network (page-world requests + resource timing)
  if (WANT_NETWORK) {
    const MAX_SEEN = 500;
    var seen = new Map();
    var absUrl = (u) => { try { return new URL(String(u), location.href).href; } catch (_e) { return String(u); } };
    var remember = (u) => {
      var k = absUrl(u);
      if (seen.has(k)) seen.delete(k);
      else if (seen.size >= MAX_SEEN) seen.delete(seen.keys().next().value);
      seen.set(k, now());
    };
    if (typeof window.fetch === 'function') {
      var origFetch = window.fetch;
      window.fetch = function (input, init) {
        var t0 = now();
        // Start the network request immediately before any URL parsing or bookkeeping.
        var p = origFetch.apply(this, arguments);
        if (over()) return p;
        var method = 'GET', url = '';
        try {
          method = String((init?.method) || (input?.method) || 'GET').toUpperCase();
          url = absUrl(input?.url ? input.url : input);
          remember(url);
        } catch (_e) { /* keep defaults */ }
        try {
          p.then((r) => {
            var len = null; try { len = parseInt(r.headers.get('content-length'), 10); } catch (_e) { len = null; }
            emit({ k: 'n', m: method, u: clip(r.url || url, 1000), st: r.status, ty: 'fetch', ms: now() - t0, by: isFinite(len) ? len : undefined });
          }, () => { emit({ k: 'n', m: method, u: clip(url, 1000), ty: 'fetch', ms: now() - t0, f: true }); });
        } catch (_e) { /* ignore */ }
        return p;
      };
    }
    if (window.XMLHttpRequest) {
      var P = window.XMLHttpRequest.prototype;
      var origOpen = P.open, origSend = P.send;
      var infos = new WeakMap();
      P.open = function (method, url) {
        var r = origOpen.apply(this, arguments);
        if (!over()) {
          try { infos.set(this, { m: String(method).toUpperCase(), u: absUrl(url) }); } catch (_e) { /* ignore */ }
        }
        return r;
      };
      P.send = function () {
        var info = infos.get(this);
        if (info) {
          var t0 = now();
          remember(info.u);
          this.addEventListener('loadend', () => {
            var len = null; try { len = parseInt(this.getResponseHeader('content-length'), 10); } catch (_e) { len = null; }
            emit({ k: 'n', m: info.m, u: clip(this.responseURL || info.u, 1000), st: this.status || undefined, ty: 'xhr', ms: now() - t0, by: isFinite(len) ? len : undefined, f: this.status === 0 });
          });
        }
        return origSend.apply(this, arguments);
      };
    }
    if (typeof PerformanceObserver === 'function') {
      var kind = (t) => {
        switch (t) {
          case 'script': return 'script';
          case 'css': case 'link': return 'stylesheet';
          case 'img': case 'image': return 'image';
          case 'iframe': case 'frame': return 'document';
          case 'audio': case 'video': return 'media';
          case 'fetch': return 'fetch';
          case 'xmlhttprequest': return 'xhr';
          case 'navigation': return 'document';
          default: return 'other';
        }
      };
      try {
        new PerformanceObserver((list) => {
          list.getEntries().forEach((e) => {
            var u = e.name;
            if ((e.initiatorType === 'fetch' || e.initiatorType === 'xmlhttprequest') && seen.has(u)) return; // reported with its status
            var rec = { k: 'n', u: clip(u, 1000), ty: kind(e.entryType === 'navigation' ? 'navigation' : e.initiatorType), ms: Math.round(e.duration) };
            if (e.entryType === 'navigation') rec.m = 'GET';
            if (e.responseStatus > 0) rec.st = e.responseStatus;
            if (e.transferSize > 0) rec.by = e.transferSize;
            else if (e.encodedBodySize > 0) rec.by = e.encodedBodySize;
            emit(rec);
          });
        }).observe({ entryTypes: ['resource', 'navigation'], buffered: true });
      } catch (_e) {
        try { new PerformanceObserver(() => {}).observe({ type: 'resource', buffered: true }); } catch (_x) { /* none */ }
      }
    }
  }
})();
