/*
 * Mini page hooks  (CONTRACT docs/CONTRACT.md § 3.1.1: `console` and `network`)
 * =====================================================================================================
 * Runs in the PAGE world, at document start, in every frame, on engines that have no native feed for console
 * messages and requests (WKWebView; WebKitGTK for the console). Engines with a native feed (CDP:
 * `Runtime.consoleAPICalled`, `Network.*`; WebKitGTK `resource-load-started`) do not use the parts they replace.
 * Chromium (CDP) needs none of this.
 *
 * It observes and reports; it changes nothing the page can depend on beyond wrapping `console.*`, `fetch` and
 * `XMLHttpRequest`. It reports through wry's `window.ipc.postMessage`, captured at document start, tagged with a
 * per-launch nonce the native side checks. No global is added. The page can see its own console entries being
 * forwarded at most, and could forge console/network entries about itself, which is harmless data.
 *
 * Placeholders substituted by crates/mini-desktop/src/automation.rs: __MINI_NONCE__ (string), __MINI_CONSOLE__
 * and __MINI_NETWORK__ (true/false).
 *
 * Messages: JSON text {n: nonce, b: [event...]} with
 *   {k:"c", l:"error"|"warning"|"info"|"log"|"debug", t:text, s:source url, ln:line, ts:ms}
 *   {k:"n", m:method, u:url, st:status, ty:type, ms:duration, by:bytes, f:failed, ts:ms}
 *   {k:"p", ts:ms}   a press (mouse, pen or touch) in the page: the shell's open menus close (its `nativeClick` hook, CONTRACT § 5)
 */
(function () {
  'use strict';
  var NONCE = '__MINI_NONCE__';
  var WANT_CONSOLE = __MINI_CONSOLE__;
  var WANT_NETWORK = __MINI_NETWORK__;
  var ipc = window.ipc;
  if (!ipc || typeof ipc.postMessage !== 'function') return;
  var post = ipc.postMessage.bind(ipc);
  var JSONstringify = JSON.stringify;
  var setTimeout_ = window.setTimeout.bind(window);
  var now = Date.now.bind(Date);

  var queue = [];
  var scheduled = false;
  var windowStart = 0;
  var windowCount = 0;
  var MAX_PER_SECOND = 400;

  function flush() {
    scheduled = false;
    if (!queue.length) return;
    var batch = queue.splice(0, 50);
    try { post(JSONstringify({ n: NONCE, b: batch })); } catch (e) { /* the native side is gone */ }
    if (queue.length) { scheduled = true; setTimeout_(flush, 0); }
  }
  function emit(ev) {
    var t = now();
    if (t - windowStart > 1000) { windowStart = t; windowCount = 0; }
    if (++windowCount > MAX_PER_SECOND) return; // a page that spams cannot flood the app
    ev.ts = t;
    if (queue.length > 500) queue.shift();
    queue.push(ev);
    if (!scheduled) { scheduled = true; setTimeout_(flush, 0); }
  }
  function clip(s, n) { s = String(s); return s.length > n ? s.slice(0, n) : s; }

  // ------------------------------------------------------------------ console
  if (WANT_CONSOLE) {
    var show = function (a) {
      try {
        if (typeof a === 'string') return a;
        if (a instanceof Error) return a.stack ? String(a.stack).split('\n')[0] + (a.message && String(a.stack).indexOf(a.message) < 0 ? ': ' + a.message : '') : String(a);
        if (a === undefined) return 'undefined';
        if (typeof a === 'function') return 'function ' + (a.name || '');
        if (typeof a === 'object' && a !== null) { var s = JSONstringify(a); return s === undefined ? String(a) : s; }
        return String(a);
      } catch (e) { return Object.prototype.toString.call(a); }
    };
    var where = function () {
      // First stack frame outside this script: "name@url:line:col" (WebKit) or "at name (url:line:col)" (V8).
      try {
        var lines = String(new Error().stack || '').split('\n');
        for (var i = 2; i < lines.length; i++) {
          var m = /(https?:[^\s)]+?|file:[^\s)]+?|blob:[^\s)]+?):(\d+):\d+\)?\s*$/.exec(lines[i]);
          if (m) return { s: m[1], ln: parseInt(m[2], 10) };
        }
      } catch (e) { /* no stack */ }
      return { s: location.href, ln: 0 };
    };
    var wrap = function (name, level) {
      var orig = console[name];
      if (typeof orig !== 'function') return;
      console[name] = function () {
        try {
          var args = Array.prototype.slice.call(arguments);
          var text;
          if (name === 'assert') {
            if (args[0]) return orig.apply(console, arguments);
            text = 'Assertion failed' + (args.length > 1 ? ': ' + args.slice(1).map(show).join(' ') : '');
          } else {
            text = args.map(show).join(' ');
          }
          var w = where();
          emit({ k: 'c', l: level, t: clip(text, 2000), s: clip(w.s, 500), ln: w.ln });
        } catch (e) { /* never break the page's logging */ }
        return orig.apply(console, arguments);
      };
    };
    wrap('log', 'log'); wrap('info', 'info'); wrap('debug', 'debug'); wrap('warn', 'warning'); wrap('error', 'error'); wrap('assert', 'error');
    window.addEventListener('error', function (e) {
      try {
        if (e.target && e.target !== window && e.target.tagName) return; // resource errors are network entries
        emit({ k: 'c', l: 'error', t: clip('Uncaught ' + (e.error && e.error.message ? String(e.error.name || 'Error') + ': ' + String(e.error.message) : e.message || 'error'), 2000), s: clip(e.filename || location.href, 500), ln: e.lineno || 0 });
      } catch (x) { /* ignore */ }
    }, true);
    window.addEventListener('unhandledrejection', function (e) {
      try { emit({ k: 'c', l: 'error', t: clip('Unhandled promise rejection: ' + show(e.reason), 2000), s: clip(location.href, 500), ln: 0 }); } catch (x) { /* ignore */ }
    }, true);
  }

  // ------------------------------------------------------------------ presses
  // A native page is a view of its own: a press in it is not an event of the shell, whose pop-up menus would stay open.
  // Report the press (not its position, not its target) at most every 150 ms; always on, whatever WANT_* say.
  (function () {
    var last = 0;
    var onPress = function (e) {
      if (e && e.isTrusted === false) return; // a script's own event
      var t = now();
      if (t - last < 150) return;
      last = t;
      emit({ k: 'p' });
    };
    try {
      window.addEventListener('pointerdown', onPress, true);
      window.addEventListener('mousedown', onPress, true);
    } catch (e) { /* none */ }
  })();

  // ------------------------------------------------------------------ network (page-world requests + resource timing)
  if (WANT_NETWORK) {
    var seen = Object.create(null);
    var absUrl = function (u) { try { return new URL(String(u), location.href).href; } catch (e) { return String(u); } };
    var remember = function (u) { seen[absUrl(u)] = now(); };
    if (typeof window.fetch === 'function') {
      var origFetch = window.fetch;
      window.fetch = function (input, init) {
        var t0 = now();
        var method = 'GET', url = '';
        try {
          method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          url = absUrl(input && input.url ? input.url : input);
          remember(url);
        } catch (e) { /* keep defaults */ }
        var p = origFetch.apply(this, arguments);
        try {
          p.then(function (r) {
            var len = null; try { len = parseInt(r.headers.get('content-length'), 10); } catch (e) { len = null; }
            emit({ k: 'n', m: method, u: clip(r.url || url, 1000), st: r.status, ty: 'fetch', ms: now() - t0, by: isFinite(len) ? len : undefined });
          }, function () { emit({ k: 'n', m: method, u: clip(url, 1000), ty: 'fetch', ms: now() - t0, f: true }); });
        } catch (e) { /* ignore */ }
        return p;
      };
    }
    if (window.XMLHttpRequest) {
      var P = window.XMLHttpRequest.prototype;
      var origOpen = P.open, origSend = P.send;
      var infos = new WeakMap();
      P.open = function (method, url) {
        try { infos.set(this, { m: String(method).toUpperCase(), u: absUrl(url) }); } catch (e) { /* ignore */ }
        return origOpen.apply(this, arguments);
      };
      P.send = function () {
        var info = infos.get(this);
        if (info) {
          var t0 = now();
          var self = this;
          remember(info.u);
          this.addEventListener('loadend', function () {
            var len = null; try { len = parseInt(self.getResponseHeader('content-length'), 10); } catch (e) { len = null; }
            emit({ k: 'n', m: info.m, u: clip(self.responseURL || info.u, 1000), st: self.status || undefined, ty: 'xhr', ms: now() - t0, by: isFinite(len) ? len : undefined, f: self.status === 0 });
          });
        }
        return origSend.apply(this, arguments);
      };
    }
    if (typeof PerformanceObserver === 'function') {
      var kind = function (t) {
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
        new PerformanceObserver(function (list) {
          list.getEntries().forEach(function (e) {
            var u = e.name;
            if ((e.initiatorType === 'fetch' || e.initiatorType === 'xmlhttprequest') && seen[u]) return; // reported with its status
            var rec = { k: 'n', u: clip(u, 1000), ty: kind(e.entryType === 'navigation' ? 'navigation' : e.initiatorType), ms: Math.round(e.duration) };
            if (e.entryType === 'navigation') rec.m = 'GET';
            if (e.responseStatus > 0) rec.st = e.responseStatus;
            if (e.transferSize > 0) rec.by = e.transferSize;
            else if (e.encodedBodySize > 0) rec.by = e.encodedBodySize;
            emit(rec);
          });
        }).observe({ entryTypes: ['resource', 'navigation'], buffered: true });
      } catch (e) {
        try { new PerformanceObserver(function () {}).observe({ type: 'resource', buffered: true }); } catch (x) { /* none */ }
      }
    }
  }
})();
