/*
 * Mini page agent  (CONTRACT docs/CONTRACT.md § 3.1.1)
 * =====================================================================================================
 * ONE script, engine-neutral. The built-in `system` engine (WebKitGTK, WKWebView, WebView2: crates/mini-desktop)
 * and the Chromium engine pack (CDP: crates/mini-host/src/engines) both run it in an ISOLATED script world, so
 * page scripts can neither see nor change it (macOS `WKContentWorld`, WebKitGTK script world, CDP
 * `Page.createIsolatedWorld`). It shares the page's DOM and nothing else.
 *
 * HOW A HOST USES IT
 *   1. Evaluate this whole file in the isolated world of the frame (once per document; it is idempotent and
 *      does nothing when `globalThis.__miniAutomation` already exists, so it may be prefixed to every call).
 *   2. Call one function and read the result. Hosts serialise with `JSON.stringify(...)` (WKWebView and
 *      WebKitGTK hand back text) or `returnByValue` (CDP). Every function returns plain JSON and NEVER throws:
 *        success  {ok: true, ...fields}
 *        failure  {ok: false, code, message}      code: "stale_ref" | "not_found" | "bad_args" | "unsupported" | "internal"
 *      The host maps `code` onto the op's error (stale_ref, not_found, bad_args are the contract's codes).
 *
 * API  (`globalThis.__miniAutomation`)
 *   version                   1
 *   snapshot(opts)            {frameId?, maxNodes?=2000 (max 10000), includeHidden?=false, bounds?=false}
 *                             -> {ok, url, title, documentId, frames:[{frameId,parentId?,url,origin,crossOrigin}],
 *                                 nodes:[{ref,role,name,value?,checked?,selected?,expanded?,disabled?,focused?,
 *                                         required?,level?,href?,placeholder?,children?:[ref],bounds?:{x,y,w,h},
 *                                         frame?:frameId}], truncated}
 *                             Document order, ARIA roles (implicit roles resolved), accessible names (<= 200
 *                             chars), password values are NEVER returned. Same-origin iframes are walked inline
 *                             (their `iframe` node has `frame`); cross-origin ones are only listed in `frames`.
 *   frames()                  -> {ok, frames:[{frameId,parentId?,url,origin,name?,crossOrigin}]}
 *   resolve(ref)              -> {ok, role, name, tag} | {ok:false, code:"stale_ref"|"not_found"}
 *   rect(ref)                 -> {ok, x,y,w,h, cx,cy, inViewport, hit}  viewport CSS px, centre point, and whether
 *                                the element is what a click at the centre would reach (`hit`)
 *   scrollIntoView(ref)       -> like rect(), after scrolling the element to the centre of the viewport
 *   focus(ref)                -> {ok, focused}
 *   fill(ref, text, clear)    -> React-safe: native value setter + `input`/`change` events. clear (default true)
 *                                replaces the value; false appends. Contenteditable elements are supported.
 *   select(ref, values)       -> choose <option>s of a <select> by value, then by label
 *   setChecked(ref, on)       -> checkbox / radio / aria-checked widgets
 *   scriptInput(action, args) -> the untrusted (isTrusted:false) fallback for `input`: click dblclick rightclick
 *                                hover focus type fill press select check uncheck scroll drag.
 *                                args {ref?|point?, text?, key?, values?, delta?, to?, modifiers?, clear?}
 *                                -> {ok, trusted:false}
 *   overlay(args)             -> {ok}  {cursor?:{x,y}, highlight?:ref, label?:string, frame?:"agent"|"person"|null,
 *                                clear?:true, trail?:[{x,y,box?:{x,y,w,h}}]|null, grab?:boolean, grabEvent?:string,
 *                                hint?:string|null, xray?:boolean}. Drawn inside a closed shadow root, ignores pointer events, is
 *                                removed with the document (navigation) or by `clear`. Visible hands (Labs): `trail`
 *                                draws up to 3 fading marks where the cursor pointed before; `grab: true` puts a press
 *                                target on the cursor's body (never on its tip, where the agent acts) that dispatches the
 *                                DOM event `grabEvent` (a host secret) on a trusted press, and steps aside for a moment
 *                                whenever the agent measures or acts (rect, scrollIntoView, scriptInput); `hint` is a
 *                                short line drawn by the cursor. The press target is the only part that takes presses.
 *                                X-ray (Labs): `xray: true` outlines each visible frame, image, video, embed or object
 *                                in the top document, its open shadow roots and its same-origin frames (to a depth of 3)
 *                                that loads from another origin, labelled with that host; one inside a frame is clipped
 *                                to that frame's box. It keeps the outlines in place on scroll (the page's or a scanned
 *                                frame's) and resize until `xray: false` or `clear`.
 *                                `xrayHold: true` arms the same outlines for as long as the person holds Option (Alt) alone
 *                                on the page, from 350 ms after the press until the release, another key, or the page
 *                                losing focus; it lasts for the document, `clear` leaves it armed, `xrayHold: false`
 *                                disarms. Arming draws nothing and adds nothing to the page until a hold.
 *   anchor(args)              Ask from where it asked (Labs): what on the page raised a permission request.
                             {arm: boolean}  arm (or disarm) for the document: remember the element the person last
                               pressed (a trusted pointer press, or Enter or Space) and when. Arming draws nothing.
                             {origin, pressedWithin?=0, draw?=false, key?}  -> {ok, kind:"element"|"frame"|"none",
                               box?:{x,y,w,h}, name?, vw, vh, armed}. Another origin: the one visible frame that loads
                               from it (none if two do). The page's own origin: the control the person pressed at most
                               `pressedWithin` ms ago (max 5000; 0 never names one), only while armed. `draw` outlines
                               it (its own closed layer, ignores the pointer, follows it, gone after 65 s, with the
                               document, or by clear); `key` names the outline.
                             {clear: true, key?}  removes that outline (or any, with no key).
  marks(args)               Gathered highlights on the live page (Labs): the person's own marks, drawn by Mini.
                             {set: [{key, text, color}]}  -> {ok, found: boolean[]}. Replaces every mark. Each text
                               (at most 4000 characters, 60 entries) is found in the top document, its open shadow
                               roots and its same-origin frames (three deep), with whitespace and case set aside; one
                               over 120 characters is also found by its first and last 40. color is yellow, blue,
                               pink or green. Drawn in their own closed layer that ignores the pointer, kept in place
                               on scroll, resize and layout changes; the page's DOM and its CSS highlights are not
                               touched, so the page cannot read what was marked. Gone with the document or by clear.
                             {focus: key}  -> {ok, found}  scrolls that mark's first passage into view and makes it
                               glow for a moment.
                             {clear: true}  -> {ok}  removes every mark.
                             set may carry pressEvent (a host secret): a trusted single click on a marked passage
                               (left button, no modifier, nothing selected, not on a link or control, not prevented
                               by the page) remembers that mark, makes it glow and dispatches the DOM event
                               `pressEvent`. The key never leaves this world but by take.
                             {take: true}  -> {ok, key}  the mark pressed in the last 3 s, once (null otherwise).
  watch(leaseMs, event)     -> {ok, armed}  while a wait is pending: a MutationObserver (only while armed) that
 *                                dispatches the DOM event `event` (a host secret) at most every 50 ms, coalesced;
 *                                disarms after `leaseMs` (max 120000), by watch(0), or with the document.
 *   metrics()                 -> {ok, innerW,innerH, scrollW,scrollH, scrollX,scrollY, dpr, url, title, documentId}
 *
 * REFS   "<docTag>-<n>". `docTag` is random per document (per evaluation of this file). A ref whose tag is not
 *        this document's is `stale_ref` (the page navigated); a ref of this document that was never issued is
 *        `not_found`; an element that left the DOM is `stale_ref`. Refs of one element are stable across snapshots.
 * FRAMES `frameId` values ("f0" = the document this instance runs in, then "f1"... in document order) are local to
 *        one instance. A host that runs one instance per frame (CDP out-of-process frames) prefixes them.
 * NOTE   Written in plain ES2019 (no optional chaining) so every engine's oldest supported version runs it.
 */
(() => {
  'use strict';
  if (typeof globalThis === 'undefined' || globalThis.__miniAutomation) return;

  var MAX_NAME = 200;
  var MAX_VALUE = 1000;
  var DEFAULT_NODES = 2000;
  var HARD_NODES = 10000;

  // ------------------------------------------------------------------------------------ small helpers
  function randTag() {
    var s = '';
    try {
      const a = new Uint32Array(2);
      crypto.getRandomValues(a);
      s = a[0].toString(36) + a[1].toString(36);
    } catch (_e) {
      s = Math.random().toString(36).slice(2) + Date.now().toString(36);
    }
    return (`${s}xxxxx`).slice(0, 5);
  }
  var TAG = randTag();
  var counter = 0;
  var refOf = new WeakMap(); // element -> ref
  var byRef = new Map(); // ref -> WeakRef | element
  var frameIds = new WeakMap(); // iframe element -> frameId
  var frameEls = new Map(); // frameId -> iframe element (weak where possible)
  var frameCounter = 0;
  var overlayState = null;

  function weak(el) {
    try {
      if (typeof WeakRef === 'function') return new WeakRef(el);
    } catch (_e) { /* fall through */ }
    return { deref: () => el };
  }
  function fail(code, message) { return { ok: false, code: code, message: message }; }
  function norm(s) { return String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); }
  function clip(s, n) { s = String(s); return s.length > n ? `${s.slice(0, n - 1)}…` : s; }
  function lower(s) { return String(s || '').toLowerCase(); }
  function attr(el, n) { return el.getAttribute ? el.getAttribute(n) : null; }
  function hasAttr(el, n) { return el.hasAttribute ? el.hasAttribute(n) : false; }
  function tagOf(el) { return lower(el.localName || el.tagName); }
  function isEl(n) { return !!n && n.nodeType === 1; }
  function safe(fn, fallback) { try { return fn(); } catch (_e) { return fallback; } }
  function win(el) { return (el?.ownerDocument?.defaultView) || globalThis; }
  function round1(n) { return Math.round(n * 10) / 10; }

  function newRef(el) {
    var r = refOf.get(el);
    if (r) return r;
    r = `${TAG}-${++counter}`;
    refOf.set(el, r);
    byRef.set(r, weak(el));
    return r;
  }

  // ------------------------------------------------------------------------------------ refs
  function lookup(ref) {
    if (typeof ref !== 'string') return fail('bad_args', 'ref must be a string.');
    var m = /^([a-z0-9]{5})-(\d+)$/.exec(ref);
    if (!m) return fail('not_found', `No such ref: ${clip(ref, 40)}.`);
    if (m[1] !== TAG) return fail('stale_ref', 'The page changed since this ref was issued. Take a new snapshot.');
    var w = byRef.get(ref);
    if (!w) return fail('not_found', `No such ref: ${ref}.`);
    var el = w.deref();
    if (!el?.isConnected) return fail('stale_ref', 'That element is no longer on the page. Take a new snapshot.');
    return { ok: true, el: el };
  }

  // ------------------------------------------------------------------------------------ visibility
  var snapStyleCache = null;
  var snapLabelCache = null;
  var snapActiveEl;

  function styleOf(el) {
    if (snapStyleCache) {
      if (snapStyleCache.has(el)) return snapStyleCache.get(el);
      const cs = safe(() => win(el).getComputedStyle(el), null);
      snapStyleCache.set(el, cs);
      return cs;
    }
    return safe(() => win(el).getComputedStyle(el), null);
  }

  /** True when the element and its whole subtree are not exposed (display:none, hidden, aria-hidden, inert). */
  function subtreeHidden(el) {
    if (el.hidden === true || hasAttr(el, 'hidden')) {
      if (attr(el, 'hidden') !== 'until-found') return true;
    }
    if (attr(el, 'aria-hidden') === 'true') return true;
    if (hasAttr(el, 'inert')) return true;
    var t = tagOf(el);
    if (t === 'script' || t === 'style' || t === 'template' || t === 'noscript' || t === 'head' || t === 'meta' || t === 'link' || t === 'title') return true;
    var p = el.parentElement;
    if (p && tagOf(p) === 'details' && !p.open && !(t === 'summary' && p.firstElementChild === el)) return true;
    var cs = styleOf(el);
    if (cs && cs.display === 'none') return true;
    return false;
  }
  /** visibility:hidden hides the element itself but a descendant may be visible again. */
  function selfInvisible(el) {
    var cs = styleOf(el);
    return !!cs && (cs.visibility === 'hidden' || cs.visibility === 'collapse');
  }

  // ------------------------------------------------------------------------------------ roles
  var INPUT_ROLE = {
    button: 'button', submit: 'button', reset: 'button', image: 'button', file: 'button', color: 'button',
    checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox',
    email: 'textbox', tel: 'textbox', text: 'textbox', url: 'textbox', password: 'textbox', date: 'textbox',
    'datetime-local': 'textbox', month: 'textbox', time: 'textbox', week: 'textbox', '': 'textbox'
  };
  var VALID_ROLES = {};
  ('alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox ' +
    'complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid ' +
    'gridcell group heading img insertion link list listbox listitem log main marquee math menu menubar menuitem ' +
    'menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio ' +
    'radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong ' +
    'subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree treegrid ' +
    'treeitem').split(' ').forEach((r) => { VALID_ROLES[r] = true; });
  var NAME_FROM_CONTENT = {};
  ('button cell checkbox columnheader gridcell heading link menuitem menuitemcheckbox menuitemradio option radio ' +
    'rowheader switch tab tooltip treeitem term').split(' ').forEach((r) => { NAME_FROM_CONTENT[r] = true; });
  var CHECKED_ROLES = { checkbox: 1, radio: 1, switch: 1, menuitemcheckbox: 1, menuitemradio: 1, option: 1, treeitem: 1 };
  var VALUE_ROLES = { textbox: 1, searchbox: 1, combobox: 1, slider: 1, spinbutton: 1, listbox: 0 };

  function inside(el, tags) {
    for (let p = el.parentElement; p; p = p.parentElement) if (tags.indexOf(tagOf(p)) >= 0) return true;
    return false;
  }

  function implicitRole(el) {
    var t = tagOf(el);
    switch (t) {
      case 'a': case 'area': return hasAttr(el, 'href') ? 'link' : 'generic';
      case 'article': return 'article';
      case 'aside': return 'complementary';
      case 'button': return 'button';
      case 'datalist': return 'listbox';
      case 'details': return 'group';
      case 'dialog': return 'dialog';
      case 'fieldset': return 'group';
      case 'figure': return 'figure';
      case 'footer': return inside(el, ['article', 'aside', 'main', 'nav', 'section']) ? 'generic' : 'contentinfo';
      case 'form': return (attr(el, 'aria-label') || attr(el, 'aria-labelledby') || attr(el, 'name')) ? 'form' : 'generic';
      case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': return 'heading';
      case 'header': return inside(el, ['article', 'aside', 'main', 'nav', 'section']) ? 'generic' : 'banner';
      case 'hr': return 'separator';
      case 'img': return (attr(el, 'alt') === '' && !attr(el, 'aria-label') && !attr(el, 'aria-labelledby') && !hasAttr(el, 'title')) ? 'presentation' : 'img';
      case 'input': {
        const ty = lower(attr(el, 'type') || 'text');
        if (ty === 'hidden') return 'none';
        if (hasAttr(el, 'list') && (ty === 'text' || ty === 'search' || ty === 'email' || ty === 'tel' || ty === 'url' || ty === '')) return 'combobox';
        return INPUT_ROLE[ty] || 'textbox';
      }
      case 'li': return 'listitem';
      case 'main': return 'main';
      case 'math': return 'math';
      case 'menu': case 'ol': case 'ul': return 'list';
      case 'meter': return 'meter';
      case 'nav': return 'navigation';
      case 'optgroup': return 'group';
      case 'option': return 'option';
      case 'output': return 'status';
      case 'p': return 'paragraph';
      case 'progress': return 'progressbar';
      case 'search': return 'search';
      case 'section': return (attr(el, 'aria-label') || attr(el, 'aria-labelledby')) ? 'region' : 'generic';
      case 'select': return (el.multiple || (el.size && el.size > 1)) ? 'listbox' : 'combobox';
      case 'summary': return 'button';
      case 'table': return 'table';
      case 'tbody': case 'thead': case 'tfoot': return 'rowgroup';
      case 'td': return inside(el, ['table']) && closestRole(el, 'grid') ? 'gridcell' : 'cell';
      case 'th': return attr(el, 'scope') === 'row' ? 'rowheader' : 'columnheader';
      case 'tr': return 'row';
      case 'textarea': return 'textbox';
      case 'blockquote': return 'blockquote';
      case 'dt': return 'term';
      case 'dd': return 'definition';
      case 'iframe': case 'frame': return 'iframe';
      case 'canvas': case 'video': case 'audio': return 'generic';
      default: return 'generic';
    }
  }
  function closestRole(el, role) {
    for (let p = el.parentElement; p; p = p.parentElement) if (attr(p, 'role') === role) return p;
    return null;
  }
  function roleOf(el) {
    var explicit = attr(el, 'role');
    if (explicit) {
      var toks = lower(explicit).split(/\s+/);
      for (var i = 0; i < toks.length; i++) {
        if (VALID_ROLES[toks[i]]) {
          // `none`/`presentation` on a focusable or named element is ignored by browsers; keep it simple.
          if ((toks[i] === 'none' || toks[i] === 'presentation') && (attr(el, 'aria-label') || attr(el, 'tabindex') != null)) break;
          return toks[i] === 'none' ? 'presentation' : toks[i];
        }
      }
    }
    return implicitRole(el);
  }

  // ------------------------------------------------------------------------------------ names
  function idText(el, ids, seen) {
    var root = el.getRootNode ? el.getRootNode() : el.ownerDocument;
    var out = [];
    ids.split(/\s+/).forEach((id) => {
      if (!id) return;
      var t = root?.getElementById ? root.getElementById(id) : el.ownerDocument.getElementById(id);
      if (t) {
        var s = nameFrom(t, true, seen, true);
        if (s) out.push(s);
      }
    });
    return norm(out.join(' '));
  }

  function labelsForId(root, id) {
    if (!snapLabelCache) {
      const all = safe(() => root.querySelectorAll('label[for]'), []);
      const found = [];
      for (var j = 0; j < all.length; j++) if (attr(all[j], 'for') === id) found.push(all[j]);
      return found;
    }
    var map = snapLabelCache.get(root);
    if (!map) {
      map = new Map();
      var list = safe(() => root.querySelectorAll('label[for]'), []);
      for (var k = 0; k < list.length; k++) {
        var f = attr(list[k], 'for');
        if (!f) continue;
        var arr = map.get(f);
        if (arr) arr.push(list[k]);
        else map.set(f, [list[k]]);
      }
      snapLabelCache.set(root, map);
    }
    return map.get(id) || [];
  }

  function labelsOf(el) {
    var out = [];
    var labels = safe(() => el.labels, null);
    if (labels?.length) {
      for (var i = 0; i < labels.length; i++) out.push(nameFrom(labels[i], false, [], true));
    } else if (el.id) {
      var root = el.getRootNode ? el.getRootNode() : el.ownerDocument;
      var matched = labelsForId(root, el.id);
      for (var j = 0; j < matched.length; j++) out.push(nameFrom(matched[j], false, [], true));
      if (!out.length) {
        var p = el.closest ? el.closest('label') : null;
        if (p) out.push(nameFrom(p, false, [], true));
      }
    }
    return norm(out.filter(Boolean).join(' '));
  }

  /** Text of a node's content for name computation (hidden subtrees skipped, aria-label/alt/value honoured). */
  function contentText(el, seen) {
    var out = [];
    var kids = childNodesOf(el);
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (n.nodeType === 3) out.push(n.nodeValue);
      else if (isEl(n)) {
        if (subtreeHidden(n)) continue;
        var s = nameFrom(n, true, seen, false);
        if (s) out.push(` ${s} `);
      }
    }
    return norm(out.join(''));
  }

  /**
   * Accessible name (a practical subset of accname 1.2). `inner`: computing for a descendant or a referenced
   * element, so name-from-content applies to every element. `withLabelledBy`: honour aria-labelledby (not
   * followed twice in a row).
   */
  function nameFrom(el, inner, seen, withLabelledBy) {
    seen = seen || [];
    if (seen.indexOf(el) >= 0) return '';
    seen = seen.concat([el]);
    var t = tagOf(el);
    if (withLabelledBy !== false) {
      var lb = attr(el, 'aria-labelledby');
      if (lb && !inner) { var s0 = idText(el, lb, seen); if (s0) return s0; }
    }
    var al = attr(el, 'aria-label');
    if (al && norm(al)) return norm(al);
    var role = roleOf(el);

    if (t === 'input') {
      var ty = lower(attr(el, 'type') || 'text');
      if (ty === 'hidden') return '';
      if (ty === 'button' || ty === 'submit' || ty === 'reset') {
        var v = attr(el, 'value');
        if (v) return norm(v);
        if (ty === 'submit') return 'Submit';
        if (ty === 'reset') return 'Reset';
      }
      if (ty === 'image') return norm(attr(el, 'alt') || attr(el, 'value') || attr(el, 'title') || 'Submit');
      var l0 = inner ? '' : labelsOf(el);
      if (l0) return l0;
      return norm(attr(el, 'title') || attr(el, 'placeholder') || '');
    }
    if (t === 'textarea' || t === 'select' || t === 'meter' || t === 'progress' || t === 'output') {
      var l1 = inner ? '' : labelsOf(el);
      if (l1) return l1;
      return norm(attr(el, 'title') || attr(el, 'placeholder') || '');
    }
    if (t === 'img' || t === 'area') return norm(attr(el, 'alt') || attr(el, 'title') || '');
    if (t === 'fieldset') {
      var lg = el.querySelector ? el.querySelector(':scope > legend') : null;
      if (lg) return contentText(lg, seen);
    }
    if (t === 'table') {
      var cap = el.querySelector ? el.querySelector(':scope > caption') : null;
      if (cap) return contentText(cap, seen);
    }
    if (t === 'figure') {
      var fc = el.querySelector ? el.querySelector(':scope > figcaption') : null;
      if (fc) return contentText(fc, seen);
    }
    if (t === 'iframe' || t === 'frame') return norm(attr(el, 'title') || attr(el, 'name') || '');
    if (t === 'svg' || el.namespaceURI === 'http://www.w3.org/2000/svg') {
      var ti = el.querySelector ? el.querySelector(':scope > title') : null;
      if (ti) return norm(ti.textContent);
    }
    if (inner || NAME_FROM_CONTENT[role] || t === 'a' || t === 'button' || t === 'summary' || t === 'label' || t === 'legend' || t === 'option') {
      var c = contentText(el, seen);
      if (c) return c;
    }
    return norm(attr(el, 'title') || '');
  }

  // ------------------------------------------------------------------------------------ tree walking
  function childNodesOf(el) {
    var t = tagOf(el);
    if (t === 'slot') {
      const a = safe(() => el.assignedNodes({ flatten: true }), []);
      if (a?.length) return a;
    }
    if (el.shadowRoot) return Array.prototype.slice.call(el.shadowRoot.childNodes);
    return Array.prototype.slice.call(el.childNodes);
  }

  function frameDoc(iframe) { return safe(() => iframe.contentDocument || null, null); }

  function frameIdOf(iframe) {
    var id = frameIds.get(iframe);
    if (!id) {
      id = `f${++frameCounter}`;
      frameIds.set(iframe, id);
      frameEls.set(id, weak(iframe));
    }
    return id;
  }

  function originOf(urlStr) {
    try { var o = new URL(urlStr).origin; return o === 'null' ? 'null' : o; } catch (_e) { return 'null'; }
  }

  function frameInfo(iframe, parentId, parentOrigin) {
    var d = frameDoc(iframe);
    var url, origin;
    if (d) {
      url = safe(() => d.URL, '') || 'about:blank';
      origin = safe(() => d.defaultView.origin, '') || originOf(url);
      if (url === 'about:blank' || url === 'about:srcdoc') origin = parentOrigin;
    } else {
      url = safe(() => iframe.src, '') || attr(iframe, 'src') || 'about:blank';
      origin = originOf(url);
    }
    var info = { frameId: frameIdOf(iframe), url: url, origin: origin, crossOrigin: !d || origin !== parentOrigin };
    if (parentId) info.parentId = parentId;
    var nm = attr(iframe, 'name');
    if (nm) info.name = nm;
    return info;
  }

  /** Every <iframe>/<frame> under `root` (open shadow roots included), document order. */
  function iframesUnder(root, out) {
    out = out || [];
    var kids = root.childNodes ? Array.prototype.slice.call(root.childNodes) : [];
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (!isEl(n)) continue;
      var t = tagOf(n);
      if (t === 'iframe' || t === 'frame') out.push(n);
      if (n.shadowRoot) iframesUnder(n.shadowRoot, out);
      iframesUnder(n, out);
    }
    return out;
  }

  function listFrames() {
    var out = [];
    var top = { frameId: 'f0', url: location.href, origin: location.origin || originOf(location.href), crossOrigin: false };
    out.push(top);
    (function walk(doc, parentId, parentOrigin) {
      var els = iframesUnder(doc, []);
      for (var i = 0; i < els.length; i++) {
        var info = frameInfo(els[i], parentId, parentOrigin);
        out.push(info);
        var d = frameDoc(els[i]);
        if (d) walk(d, info.frameId, info.origin);
      }
    })(document, 'f0', top.origin);
    return out;
  }

  function parentFrameOffset(doc) {
    // Offset of `doc`'s viewport inside the top viewport (same-origin frames only).
    var x = 0, y = 0;
    var w = doc.defaultView;
    var guard = 0;
    while (w && w !== globalThis && guard++ < 16) {
      const fe = safe(() => w.frameElement, null);
      if (!fe) break;
      const r = fe.getBoundingClientRect();
      x += r.left + (fe.clientLeft || 0);
      y += r.top + (fe.clientTop || 0);
      w = fe.ownerDocument.defaultView;
    }
    return { x: x, y: y };
  }

  function boundsOf(el) {
    var r = el.getBoundingClientRect();
    var o = parentFrameOffset(el.ownerDocument);
    return { x: round1(r.left + o.x), y: round1(r.top + o.y), w: round1(r.width), h: round1(r.height) };
  }

  function activeDeep() {
    var a = document.activeElement;
    var guard = 0;
    while (a && (tagOf(a) === 'iframe' || tagOf(a) === 'frame') && guard++ < 16) {
      var d = frameDoc(a);
      if (!d?.activeElement) break;
      a = d.activeElement;
    }
    return a;
  }

  function checkedState(el, role) {
    var t = tagOf(el);
    if (t === 'input') {
      var ty = lower(attr(el, 'type'));
      if (ty === 'checkbox') return el.indeterminate ? 'mixed' : !!el.checked;
      if (ty === 'radio') return !!el.checked;
    }
    var ac = attr(el, 'aria-checked');
    if (ac === 'true') return true;
    if (ac === 'mixed') return 'mixed';
    if (ac === 'false') return false;
    if (CHECKED_ROLES[role] && role !== 'option' && role !== 'treeitem') return false;
    return undefined;
  }

  function isDisabled(el) {
    if (attr(el, 'aria-disabled') === 'true') return true;
    if (el.disabled === true) return true;
    var fs = el.closest ? el.closest('fieldset[disabled]') : null;
    if (fs) {
      var lg = el.closest('legend');
      if (!(lg && lg.parentElement === fs)) return true;
    }
    return false;
  }

  function valueOf(el, role) {
    var t = tagOf(el);
    if (t === 'input') {
      var ty = lower(attr(el, 'type') || 'text');
      if (ty === 'password' || ty === 'hidden' || ty === 'file') return undefined;
      if (ty === 'checkbox' || ty === 'radio' || ty === 'button' || ty === 'submit' || ty === 'reset' || ty === 'image') return undefined;
      return clip(el.value == null ? '' : el.value, MAX_VALUE);
    }
    if (t === 'textarea') return clip(el.value || '', MAX_VALUE);
    if (t === 'select') {
      var chosen = [];
      for (var i = 0; i < el.options.length; i++) if (el.options[i].selected) chosen.push(norm(el.options[i].label || el.options[i].text));
      return clip(chosen.join(', '), MAX_VALUE);
    }
    if (el.isContentEditable && (role === 'textbox' || role === 'searchbox')) return clip(norm(el.textContent), MAX_VALUE);
    if (role === 'slider' || role === 'spinbutton' || role === 'progressbar' || role === 'meter') {
      var v = attr(el, 'aria-valuenow');
      if (v != null) return v;
    }
    if (role === 'combobox') {
      var av = attr(el, 'aria-valuetext');
      if (av) return clip(av, MAX_VALUE);
    }
    return undefined;
  }

  function describe(el, role, opts, frameAttr) {
    var node = { ref: newRef(el), role: role, name: clip(nameFrom(el, false, []), MAX_NAME) };
    var v = valueOf(el, role);
    if (v !== undefined && (VALUE_ROLES[role] || tagOf(el) === 'select' || tagOf(el) === 'input')) node.value = v;
    if (CHECKED_ROLES[role]) {
      var c = checkedState(el, role);
      if (c !== undefined && role !== 'option' && role !== 'treeitem') node.checked = c;
    }
    var sel = tagOf(el) === 'option' ? !!el.selected : attr(el, 'aria-selected') === 'true' ? true : attr(el, 'aria-selected') === 'false' ? false : undefined;
    if (sel !== undefined && (role === 'option' || role === 'tab' || role === 'treeitem' || role === 'gridcell' || role === 'row' || role === 'cell')) node.selected = sel;
    var ex = attr(el, 'aria-expanded');
    if (ex === 'true') node.expanded = true;
    else if (ex === 'false') node.expanded = false;
    else if (tagOf(el) === 'details') node.expanded = !!el.open;
    else if (tagOf(el) === 'summary' && el.parentElement && tagOf(el.parentElement) === 'details') node.expanded = !!el.parentElement.open;
    if (isDisabled(el)) node.disabled = true;
    var active = snapActiveEl !== undefined ? snapActiveEl : activeDeep();
    if (el === active) node.focused = true;
    if (el.required === true || attr(el, 'aria-required') === 'true') node.required = true;
    if (role === 'heading') {
      var lvl = attr(el, 'aria-level');
      var n = lvl ? parseInt(lvl, 10) : (/^h([1-6])$/.test(tagOf(el)) ? parseInt(tagOf(el).slice(1), 10) : 2);
      if (n > 0) node.level = n;
    } else if (attr(el, 'aria-level') && (role === 'listitem' || role === 'row' || role === 'treeitem')) {
      node.level = parseInt(attr(el, 'aria-level'), 10) || undefined;
    }
    if (tagOf(el) === 'a' || tagOf(el) === 'area') {
      const h = safe(() => el.href, '');
      if (h) node.href = clip(h, 500);
    }
    var ph = attr(el, 'placeholder');
    if (ph && (tagOf(el) === 'input' || tagOf(el) === 'textarea')) node.placeholder = clip(norm(ph), MAX_NAME);
    if (opts.bounds) node.bounds = boundsOf(el);
    if (frameAttr) node.frame = frameAttr;
    return node;
  }

  function overlayHost() { return overlayState?.host; }

  var LEAF_ROLES = { textbox: 1, searchbox: 1, spinbutton: 1, slider: 1, img: 1, separator: 1, progressbar: 1, meter: 1, math: 1 };
  var textRefs = [];

  function buildSnapshot(opts) {
    var max = Math.min(Math.max(parseInt(opts.maxNodes, 10) || DEFAULT_NODES, 1), HARD_NODES);
    var nodes = [];
    var truncated = false;
    var includeHidden = !!opts.includeHidden;
    var rootDoc = document;
    if (opts.frameId && opts.frameId !== 'f0') {
      listFrames(); // assigns ids
      var w = frameEls.get(String(opts.frameId));
      var fe = w?.deref();
      if (!fe) return fail('not_found', `No such frame: ${clip(String(opts.frameId), 40)}.`);
      rootDoc = frameDoc(fe);
      if (!rootDoc) return fail('unsupported', 'That frame is cross-origin; this engine cannot read inside it.');
    }
    var host = overlayHost();
    // Refs of text runs of the previous snapshot are dropped (they are per snapshot; elements keep theirs).
    for (var tr = 0; tr < textRefs.length; tr++) byRef.delete(textRefs[tr]);
    textRefs = [];

    function emitText(run, refs, parentEl) {
      var txt = norm(run);
      if (!txt) return;
      if (nodes.length >= max) { truncated = true; return; }
      var ref = `${TAG}-${++counter}`;
      byRef.set(ref, weak(parentEl || rootDoc.documentElement));
      textRefs.push(ref);
      var node = { ref: ref, role: 'text', name: clip(txt, MAX_NAME) };
      // A run of text acts through its element (a click on it lands there), so that is where it is said to be.
      if (opts.bounds && parentEl) node.bounds = boundsOf(parentEl);
      nodes.push(node);
      refs.push(ref);
    }

    // Visit the children of `parentEl` (or a shadow root / slot list): runs of text nodes become one `text` node.
    function visitList(kids, refs, parentEl, noText) {
      var run = '';
      for (var i = 0; i < kids.length; i++) {
        var k = kids[i];
        if (k.nodeType === 3) { if (!noText) run += k.nodeValue; continue; }
        if (run) { emitText(run, refs, parentEl); run = ''; }
        if (isEl(k)) visit(k, refs, noText);
        if (nodes.length >= max) { truncated = true; return; }
      }
      if (run) emitText(run, refs, parentEl);
    }

    // Adds the included nodes found at or below `n` to `refs` (generic containers are flattened away).
    function visit(n, refs, noText) {
      if (nodes.length >= max) { truncated = true; return; }
      if (n === host) return;
      if (!includeHidden && subtreeHidden(n)) return;
      var t = tagOf(n);
      var role = roleOf(n);
      var isFrame = t === 'iframe' || t === 'frame';
      var invisible = !includeHidden && selfInvisible(n);
      var include = !invisible && (isFrame || (role !== 'generic' && role !== 'presentation' && role !== 'none'));
      if (!include) {
        visitList(childNodesOf(n), refs, n, noText);
        return;
      }
      var node = describe(n, role, opts, isFrame ? frameIdOf(n) : null);
      nodes.push(node);
      refs.push(node.ref);
      var mine = [];
      if (isFrame) {
        var d = frameDoc(n);
        if (d?.documentElement) visit(d.documentElement, mine, false);
      } else if (NAME_FROM_CONTENT[role]) {
        // The text is the name. Nested widgets (a link inside a heading, a button inside a cell) stay visible.
        var kids = childNodesOf(n);
        for (var j = 0; j < kids.length; j++) if (isEl(kids[j])) visit(kids[j], mine, true);
      } else if (!LEAF_ROLES[role]) {
        visitList(childNodesOf(n), mine, n, false);
      }
      if (mine.length) node.children = mine;
    }

    var top = [];
    if (rootDoc.documentElement) visit(rootDoc.documentElement, top, false);
    return {
      ok: true,
      url: rootDoc === document ? location.href : safe(() => rootDoc.URL, ''),
      title: safe(() => rootDoc.title, '') || '',
      documentId: TAG,
      frames: listFrames(),
      nodes: nodes,
      truncated: truncated
    };
  }

  function snapshot(opts) {
    snapStyleCache = new WeakMap();
    snapLabelCache = new WeakMap();
    snapActiveEl = activeDeep();
    try { return buildSnapshot(opts && typeof opts === 'object' ? opts : {}); } catch (e) { return fail('internal', `snapshot failed: ${e?.message}`); } finally {
      snapStyleCache = null;
      snapLabelCache = null;
      snapActiveEl = undefined;
    }
  }

  function frames() {
    try { return { ok: true, frames: listFrames() }; } catch (e) { return fail('internal', String(e?.message)); }
  }

  // ------------------------------------------------------------------------------------ geometry
  function centerOf(el) {
    var r = boundsOf(el);
    return { x: r.x, y: r.y, w: r.w, h: r.h, cx: round1(r.x + r.w / 2), cy: round1(r.y + r.h / 2) };
  }
  function inViewportNow(c) {
    return c.cx >= 0 && c.cy >= 0 && c.cx <= globalThis.innerWidth && c.cy <= globalThis.innerHeight;
  }
  function deepElementFromPoint(x, y) {
    var el = document.elementFromPoint(x, y);
    // The overlay's press target (Visible hands) is the agent's own layer, never what the agent aims at: look beneath it.
    var oh = overlayHost();
    if (oh && el === oh) {
      var all = typeof document.elementsFromPoint === 'function' ? document.elementsFromPoint(x, y) : [];
      el = null;
      for (var ai = 0; ai < all.length; ai++) if (all[ai] !== oh) { el = all[ai]; break; }
    }
    var guard = 0;
    while (el && (tagOf(el) === 'iframe' || tagOf(el) === 'frame') && guard++ < 16) {
      var d = frameDoc(el);
      if (!d) break;
      var r = el.getBoundingClientRect();
      var inner = d.elementFromPoint(x - r.left - (el.clientLeft || 0), y - r.top - (el.clientTop || 0));
      if (!inner) break;
      el = inner;
    }
    return el;
  }
  function hitTest(el, c) {
    var h = safe(() => deepElementFromPoint(c.cx, c.cy), null);
    if (!h) return false;
    return h === el || el.contains(h) || (h.contains?.(el)) || (h.getRootNode && h.getRootNode() !== h.ownerDocument && h.getRootNode().host && el.contains(h.getRootNode().host));
  }
  function rectResult(el) {
    var c = centerOf(el);
    return { ok: true, x: c.x, y: c.y, w: c.w, h: c.h, cx: c.cx, cy: c.cy, inViewport: inViewportNow(c), hit: hitTest(el, c) };
  }

  function withEl(ref, fn) {
    var r = lookup(ref);
    if (!r.ok) return r;
    try { return fn(r.el); } catch (e) { return fail('internal', String(e?.message || e)); }
  }

  function scrollIntoView(ref) {
    quietGrab();
    return withEl(ref, (el) => {
      try { el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch (_e) { el.scrollIntoView(); }
      return rectResult(el);
    });
  }
  function rect(ref) { quietGrab(); return withEl(ref, rectResult); }
  function resolve(ref) {
    return withEl(ref, (el) => { var role = roleOf(el); return { ok: true, role: role, name: clip(nameFrom(el, false, []), MAX_NAME), tag: tagOf(el) }; });
  }
  function focus(ref) {
    return withEl(ref, (el) => {
      try { el.focus({ preventScroll: true }); } catch (_e) { el.focus(); }
      return { ok: true, focused: el === activeDeep() || el.contains(activeDeep()) };
    });
  }
  function metrics() {
    var de = document.documentElement || {};
    return {
      ok: true, innerW: globalThis.innerWidth, innerH: globalThis.innerHeight,
      scrollW: Math.max(de.scrollWidth || 0, (document.body?.scrollWidth) || 0),
      scrollH: Math.max(de.scrollHeight || 0, (document.body?.scrollHeight) || 0),
      scrollX: globalThis.scrollX || 0, scrollY: globalThis.scrollY || 0, dpr: globalThis.devicePixelRatio || 1,
      url: location.href, title: document.title || '', documentId: TAG
    };
  }

  // ------------------------------------------------------------------------------------ value changes
  function nativeSetter(el) {
    var proto = tagOf(el) === 'textarea' ? win(el).HTMLTextAreaElement.prototype : tagOf(el) === 'select' ? win(el).HTMLSelectElement.prototype : win(el).HTMLInputElement.prototype;
    var d = Object.getOwnPropertyDescriptor(proto, 'value');
    return d?.set;
  }
  function setNativeValue(el, v) {
    var set = nativeSetter(el);
    if (set) set.call(el, v); else el.value = v;
  }
  function fire(el, type, init) {
    var w = win(el);
    var ev;
    init = init || {};
    init.bubbles = init.bubbles !== false;
    init.composed = true;
    if (type === 'input' || type === 'beforeinput') {
      try { ev = new w.InputEvent(type, init); } catch (_e) { ev = new w.Event(type, init); }
    } else {
      ev = new w.Event(type, init);
    }
    return el.dispatchEvent(ev);
  }
  function isTextField(el) {
    var t = tagOf(el);
    if (t === 'textarea') return true;
    if (t !== 'input') return false;
    var ty = lower(attr(el, 'type') || 'text');
    return ty !== 'checkbox' && ty !== 'radio' && ty !== 'button' && ty !== 'submit' && ty !== 'reset' && ty !== 'image' && ty !== 'file' && ty !== 'hidden' && ty !== 'range' && ty !== 'color';
  }
  function isEditable(el) { return isTextField(el) || el.isContentEditable === true; }

  function doFill(el, text, clear) {
    text = String(text == null ? '' : text);
    if (el.disabled || el.readOnly) return fail('bad_args', `That field is ${el.disabled ? 'disabled' : 'read-only'}.`);
    try { el.focus({ preventScroll: true }); } catch (_e) { /* ignore */ }
    if (isTextField(el)) {
      var next = clear === false ? String(el.value || '') + text : text;
      var max = parseInt(attr(el, 'maxlength') || '', 10);
      if (max > 0 && next.length > max) next = next.slice(0, max);
      setNativeValue(el, next);
      try { var n = el.value.length; el.setSelectionRange(n, n); } catch (_e) { /* not supported by this type */ }
      fire(el, 'input', { data: text, inputType: clear === false ? 'insertText' : 'insertReplacementText' });
      fire(el, 'change');
      return { ok: true, value: lower(attr(el, 'type')) === 'password' ? undefined : clip(el.value, MAX_VALUE) };
    }
    if (el.isContentEditable) {
      var sel = win(el).getSelection?.();
      if (clear !== false) {
        try { win(el).document.execCommand('selectAll', false, null); } catch (_e) { /* ignore */ }
      } else if (sel?.rangeCount) {
        try { sel.collapseToEnd(); } catch (_e) { /* ignore */ }
      }
      var done = false;
      try { done = win(el).document.execCommand('insertText', false, text); } catch (_e) { done = false; }
      if (!done) {
        el.textContent = clear === false ? (el.textContent || '') + text : text;
        fire(el, 'input', { data: text, inputType: 'insertText' });
      }
      return { ok: true, value: clip(norm(el.textContent), MAX_VALUE) };
    }
    return fail('bad_args', 'That element cannot be filled. Use click, select or check instead.');
  }
  function fillFn(ref, text, clear) { return withEl(ref, (el) => doFill(el, text, clear)); }

  function doSelect(el, values) {
    if (tagOf(el) !== 'select') return fail('unsupported', 'Only a <select> can be set with select; click the options of a custom menu instead.');
    if (el.disabled) return fail('bad_args', 'That menu is disabled.');
    if (!Array.isArray(values) || !values.length) return fail('bad_args', 'values must be a non-empty list.');
    var opts = Array.prototype.slice.call(el.options);
    var picked = [];
    for (var i = 0; i < values.length; i++) {
      var want = String(values[i]);
      var o = opts.filter((x) => x.value === want)[0] ||
        opts.filter((x) => norm(x.label || x.text) === norm(want))[0] ||
        opts.filter((x) => lower(norm(x.label || x.text)) === lower(norm(want)))[0];
      if (!o) return fail('bad_args', `No option matches "${clip(want, 60)}".`);
      if (o.disabled) return fail('bad_args', `The option "${clip(want, 60)}" is disabled.`);
      picked.push(o);
      if (!el.multiple) break;
    }
    if (!el.multiple && values.length > 1) return fail('bad_args', 'This menu allows one choice.');
    if (el.multiple) opts.forEach((o) => { o.selected = picked.indexOf(o) >= 0; });
    else picked[0].selected = true, el.selectedIndex = opts.indexOf(picked[0]);
    try { el.focus({ preventScroll: true }); } catch (_e) { /* ignore */ }
    fire(el, 'input');
    fire(el, 'change');
    return { ok: true, selected: picked.map((o) => o.value) };
  }
  function selectFn(ref, values) { return withEl(ref, (el) => doSelect(el, values)); }

  function doSetChecked(el, on) {
    var role = roleOf(el);
    var t = tagOf(el);
    on = !!on;
    if (t === 'input' && (lower(attr(el, 'type')) === 'checkbox' || lower(attr(el, 'type')) === 'radio')) {
      if (el.disabled) return fail('bad_args', 'That control is disabled.');
      if (lower(attr(el, 'type')) === 'radio' && !on) return fail('bad_args', 'A radio button cannot be unchecked; check another one in the group.');
      if (el.checked !== on) { click(el, {}); }
      return { ok: true, checked: !!el.checked };
    }
    if (CHECKED_ROLES[role] && role !== 'option' && role !== 'treeitem') {
      var cur = attr(el, 'aria-checked') === 'true';
      if (cur !== on) click(el, {});
      return { ok: true, checked: attr(el, 'aria-checked') === 'true' };
    }
    return fail('bad_args', 'That element is not a checkbox, radio button or switch.');
  }
  function setCheckedFn(ref, on) { return withEl(ref, (el) => doSetChecked(el, on)); }

  // ------------------------------------------------------------------------------------ untrusted input
  function modsOf(list) {
    var m = { ctrlKey: false, shiftKey: false, altKey: false, metaKey: false };
    (list || []).forEach((x) => {
      var k = lower(x);
      if (k === 'control' || k === 'ctrl') m.ctrlKey = true;
      else if (k === 'shift') m.shiftKey = true;
      else if (k === 'alt' || k === 'option') m.altKey = true;
      else if (k === 'meta' || k === 'cmd' || k === 'command') m.metaKey = true;
    });
    return m;
  }
  function mouse(el, type, x, y, o) {
    var w = win(el);
    var init = {
      bubbles: true, cancelable: type !== 'mouseenter' && type !== 'mouseleave', composed: true, view: w,
      clientX: x, clientY: y, screenX: x, screenY: y, button: o.button || 0, buttons: o.buttons || 0, detail: o.detail || 0,
      ctrlKey: o.mods.ctrlKey, shiftKey: o.mods.shiftKey, altKey: o.mods.altKey, metaKey: o.mods.metaKey
    };
    var ev;
    if (type.indexOf('pointer') === 0 && typeof w.PointerEvent === 'function') {
      init.pointerId = 1; init.pointerType = 'mouse'; init.isPrimary = true;
      ev = new w.PointerEvent(type, init);
    } else {
      ev = new w.MouseEvent(type, init);
    }
    return el.dispatchEvent(ev);
  }
  function localPoint(el, x, y) {
    // x,y in top viewport px -> coordinates in el's own document viewport
    var o = parentFrameOffset(el.ownerDocument);
    return { x: x - o.x, y: y - o.y };
  }
  function focusableAncestor(el) {
    for (var p = el; p; p = p.parentElement) {
      if (isFocusable(p)) return p;
    }
    return null;
  }
  var FOCUSABLE = 'a[href],area[href],button,input:not([type=hidden]),select,textarea,summary,iframe,[tabindex],[contenteditable=""],[contenteditable="true"]';
  function isFocusable(el) {
    if (!el.matches?.(FOCUSABLE)) return false;
    if (el.disabled) return false;
    var ti = attr(el, 'tabindex');
    if (ti != null && parseInt(ti, 10) < 0 && !el.matches('a[href],area[href],button,input,select,textarea,summary')) return true; // programmatically focusable
    return true;
  }
  function click(el, o) {
    var c = centerOf(el);
    var p = localPoint(el, o.x != null ? o.x : c.cx, o.y != null ? o.y : c.cy);
    return clickAt(el, p.x, p.y, o);
  }
  function clickAt(el, x, y, o) {
    var mods = o.mods || modsOf();
    var button = o.button || 0;
    var buttons = button === 2 ? 2 : button === 1 ? 4 : 1;
    var count = o.count || 1;
    hoverSeq(el, x, y, mods);
    for (var i = 1; i <= count; i++) {
      var down = mouse(el, 'pointerdown', x, y, { button: button, buttons: buttons, detail: i, mods: mods });
      var md = mouse(el, 'mousedown', x, y, { button: button, buttons: buttons, detail: i, mods: mods });
      if (md !== false || down !== false) {
        var f = focusableAncestor(el);
        if (f) { try { f.focus({ preventScroll: true }); } catch (_e) { /* ignore */ } }
        else if (win(el).document.activeElement && win(el).document.activeElement !== win(el).document.body) { try { win(el).document.activeElement.blur(); } catch (_e) { /* ignore */ } }
      }
      mouse(el, 'pointerup', x, y, { button: button, buttons: 0, detail: i, mods: mods });
      mouse(el, 'mouseup', x, y, { button: button, buttons: 0, detail: i, mods: mods });
      if (button === 0) mouse(el, 'click', x, y, { button: 0, buttons: 0, detail: i, mods: mods });
      else if (button === 2) mouse(el, 'contextmenu', x, y, { button: 2, buttons: 0, detail: i, mods: mods });
      else mouse(el, 'auxclick', x, y, { button: button, buttons: 0, detail: i, mods: mods });
    }
    if (count >= 2 && button === 0) mouse(el, 'dblclick', x, y, { button: 0, buttons: 0, detail: 2, mods: mods });
  }
  function hoverSeq(el, x, y, mods) {
    mouse(el, 'pointerover', x, y, { mods: mods });
    mouse(el, 'pointerenter', x, y, { mods: mods });
    mouse(el, 'mouseover', x, y, { mods: mods });
    mouse(el, 'mouseenter', x, y, { mods: mods });
    mouse(el, 'pointermove', x, y, { mods: mods });
    mouse(el, 'mousemove', x, y, { mods: mods });
  }

  var KEY_ALIASES = {
    ctrl: 'Control', control: 'Control', cmd: 'Meta', command: 'Meta', meta: 'Meta', option: 'Alt', alt: 'Alt', shift: 'Shift',
    esc: 'Escape', escape: 'Escape', return: 'Enter', enter: 'Enter', del: 'Delete', delete: 'Delete', backspace: 'Backspace',
    tab: 'Tab', space: ' ', spacebar: ' ', up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight',
    arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight', home: 'Home', end: 'End',
    pageup: 'PageUp', pagedown: 'PageDown', insert: 'Insert'
  };
  var KEY_CODES = {
    Enter: 13, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39,
    Home: 36, End: 35, PageUp: 33, PageDown: 34, ' ': 32, Insert: 45, Control: 17, Shift: 16, Alt: 18, Meta: 91
  };
  /** "Control+a" -> {key:"a", mods:["Control"]}. */
  function parseChord(s) {
    s = String(s == null ? '' : s);
    if (!s) return null;
    if (s === '+') return { key: '+', mods: [] };
    var parts = s.split('+');
    var key = parts.pop();
    if (key === '' && parts.length) { key = '+'; parts.pop(); }
    var mods = parts.map((p) => { var k = KEY_ALIASES[lower(p)]; return k && (k === 'Control' || k === 'Shift' || k === 'Alt' || k === 'Meta') ? k : null; });
    if (mods.some((m) => !m)) return null;
    var kk = KEY_ALIASES[lower(key)] || (key.length === 1 ? key : key);
    return { key: kk, mods: mods };
  }
  function codeOf(key) {
    if (/^[a-z]$/i.test(key)) return `Key${key.toUpperCase()}`;
    if (/^[0-9]$/.test(key)) return `Digit${key}`;
    if (key === ' ') return 'Space';
    return key;
  }
  function keyEvent(target, type, key, mods, extra) {
    var w = win(target);
    var kc = KEY_CODES[key] || (key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0);
    var init = {
      key: key, code: codeOf(key), bubbles: true, cancelable: true, composed: true, view: w,
      ctrlKey: mods.ctrlKey, shiftKey: mods.shiftKey, altKey: mods.altKey, metaKey: mods.metaKey,
      keyCode: kc, which: kc, charCode: type === 'keypress' ? (key === 'Enter' ? 13 : key.charCodeAt(0)) : 0
    };
    if (extra) for (var k in extra) init[k] = extra[k];
    return target.dispatchEvent(new w.KeyboardEvent(type, init));
  }
  function insertText(el, text) {
    if (!isEditable(el)) return;
    var before = new (win(el).InputEvent)('beforeinput', { bubbles: true, cancelable: true, composed: true, data: text, inputType: 'insertText' });
    if (!el.dispatchEvent(before)) return;
    if (el.isContentEditable && !isTextField(el)) {
      var ok = false;
      try { ok = win(el).document.execCommand('insertText', false, text); } catch (_e) { ok = false; }
      if (!ok) { el.textContent = (el.textContent || '') + text; fire(el, 'input', { data: text, inputType: 'insertText' }); }
      return;
    }
    var max = parseInt(attr(el, 'maxlength') || '', 10);
    if (max > 0 && String(el.value || '').length >= max) return;
    var done = false;
    try {
      var s = el.selectionStart, e = el.selectionEnd;
      if (s != null && e != null) { el.setRangeText(text, s, e, 'end'); done = true; }
    } catch (_err) { done = false; }
    if (!done) setNativeValue(el, String(el.value || '') + text);
    fire(el, 'input', { data: text, inputType: 'insertText' });
  }
  function deleteBack(el, forward) {
    if (!isEditable(el)) return;
    if (el.isContentEditable && !isTextField(el)) {
      try { win(el).document.execCommand(forward ? 'forwardDelete' : 'delete', false, null); } catch (_e) { /* ignore */ }
      return;
    }
    var s = el.selectionStart, e = el.selectionEnd;
    if (s == null) { setNativeValue(el, String(el.value || '').slice(0, -1)); fire(el, 'input', { inputType: 'deleteContentBackward' }); return; }
    if (s === e) { if (forward) e = Math.min(e + 1, el.value.length); else s = Math.max(s - 1, 0); }
    if (s === e) return;
    try { el.setRangeText('', s, e, 'end'); } catch (_err) { setNativeValue(el, el.value.slice(0, s) + el.value.slice(e)); }
    fire(el, 'input', { inputType: forward ? 'deleteContentForward' : 'deleteContentBackward' });
  }
  function focusOrder(doc) {
    var list = Array.prototype.slice.call(doc.querySelectorAll(FOCUSABLE)).filter((e) => {
      if (e.disabled || e.hidden) return false;
      var ti = attr(e, 'tabindex');
      if (ti != null && parseInt(ti, 10) < 0) return false;
      var cs = styleOf(e);
      return !(cs && (cs.display === 'none' || cs.visibility === 'hidden'));
    });
    var pos = list.filter((e) => parseInt(attr(e, 'tabindex') || '0', 10) > 0).sort((a, b) => parseInt(attr(a, 'tabindex'), 10) - parseInt(attr(b, 'tabindex'), 10));
    var zero = list.filter((e) => !(parseInt(attr(e, 'tabindex') || '0', 10) > 0));
    return pos.concat(zero);
  }
  function pressKey(target, chord) {
    var c = parseChord(chord);
    if (!c) return fail('bad_args', `Unknown key "${clip(String(chord), 40)}". Use a key name such as Enter, Tab or Control+a.`);
    var mods = modsOf(c.mods);
    var key = c.key;
    var isMod = key === 'Control' || key === 'Shift' || key === 'Alt' || key === 'Meta';
    var shiftNeeded = key.length === 1 && key !== key.toLowerCase() && key === key.toUpperCase();
    if (shiftNeeded) mods.shiftKey = true;
    var t = target || activeDeep() || document.body;
    var go = keyEvent(t, 'keydown', key, mods);
    if (go && !isMod) {
      var printable = key.length === 1 && !mods.ctrlKey && !mods.metaKey && !mods.altKey;
      if (printable || key === 'Enter') keyEvent(t, 'keypress', key, mods);
      defaultKeyAction(t, key, mods, printable);
    }
    keyEvent(t, 'keyup', key, mods);
    return { ok: true, trusted: false };
  }
  function defaultKeyAction(t, key, mods, printable) {
    var tg = tagOf(t);
    if (printable) { insertText(t, key); return; }
    if (mods.ctrlKey || mods.metaKey) {
      if (lower(key) === 'a' && isTextField(t)) { try { t.select(); } catch (_e) { /* ignore */ } }
      return;
    }
    if (key === 'Backspace') deleteBack(t, false);
    else if (key === 'Delete') deleteBack(t, true);
    else if (key === 'Enter') {
      if (tg === 'textarea' || (t.isContentEditable && !isTextField(t))) { insertText(t, '\n'); return; }
      if (tg === 'a' || tg === 'button' || tg === 'summary' || (tg === 'input' && /^(button|submit|reset|image|checkbox|radio|file)$/.test(lower(attr(t, 'type'))))) { click(t, {}); return; }
      if (tg === 'input' && t.form) {
        var btn = t.form.querySelector('button:not([type=button]):not([type=reset]), input[type=submit], input[type=image]');
        if (btn && !btn.disabled) click(btn, {});
        else if (t.form.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset])').length <= 1) {
          if (typeof t.form.requestSubmit === 'function') t.form.requestSubmit(); else t.form.submit();
        }
      }
    } else if (key === ' ') {
      if (tg === 'button' || tg === 'summary' || (tg === 'input' && /^(button|submit|reset|checkbox|radio)$/.test(lower(attr(t, 'type'))))) click(t, {});
    } else if (key === 'Tab') {
      var doc = t.ownerDocument || document;
      var order = focusOrder(doc);
      if (!order.length) return;
      var i = order.indexOf(t);
      var n = mods.shiftKey ? (i <= 0 ? order.length - 1 : i - 1) : (i + 1) % order.length;
      try { order[n].focus(); } catch (_e) { /* ignore */ }
    } else if (key === 'Escape') {
      if (tg === 'dialog' && t.open && t.close) t.close();
    }
  }

  function scrollParent(el, dy, dx) {
    for (var p = el; p && p.nodeType === 1; p = p.parentElement) {
      var cs = styleOf(p);
      if (!cs) continue;
      var oy = /(auto|scroll|overlay)/.test(cs.overflowY) && p.scrollHeight > p.clientHeight + 1;
      var ox = /(auto|scroll|overlay)/.test(cs.overflowX) && p.scrollWidth > p.clientWidth + 1;
      if ((dy && oy) || (dx && ox)) return p;
    }
    return null;
  }

  function targetOf(args) {
    // -> {el, x, y} in top-viewport coordinates, or an error
    if (args && args.ref != null) {
      var r = lookup(args.ref);
      if (!r.ok) return r;
      var c = centerOf(r.el);
      if (!inViewportNow(c)) {
        try { r.el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); } catch (_e) { r.el.scrollIntoView(); }
        c = centerOf(r.el);
      }
      return { ok: true, el: r.el, x: c.cx, y: c.cy };
    }
    if (args?.point && isFinite(args.point.x) && isFinite(args.point.y)) {
      var el = deepElementFromPoint(args.point.x, args.point.y);
      if (!el) return fail('not_found', 'Nothing is at that point.');
      return { ok: true, el: el, x: args.point.x, y: args.point.y };
    }
    return fail('bad_args', 'This action needs a ref or a point.');
  }

  function scriptInput(action, args) {
    quietGrab();
    try {
      args = args && typeof args === 'object' ? args : {};
      var mods = modsOf(args.modifiers);
      var t;
      switch (action) {
        case 'click': case 'dblclick': case 'rightclick': case 'hover': {
          t = targetOf(args); if (!t.ok) return t;
          var lp = localPoint(t.el, t.x, t.y);
          if (action === 'hover') hoverSeq(t.el, lp.x, lp.y, mods);
          else clickAt(t.el, lp.x, lp.y, { mods: mods, count: action === 'dblclick' ? 2 : 1, button: action === 'rightclick' ? 2 : 0 });
          return { ok: true, trusted: false };
        }
        case 'focus': {
          t = targetOf(args); if (!t.ok) return t;
          try { t.el.focus({ preventScroll: true }); } catch (_e) { t.el.focus(); }
          return { ok: true, trusted: false };
        }
        case 'fill': {
          if (args.ref == null) return fail('bad_args', 'fill needs a ref.');
          var rf = lookup(args.ref); if (!rf.ok) return rf;
          var res = doFill(rf.el, args.text, args.clear !== false);
          if (res.ok) res = { ok: true, trusted: false };
          return res;
        }
        case 'type': {
          if (typeof args.text !== 'string') return fail('bad_args', 'type needs text.');
          var el;
          if (args.ref != null || args.point) {
            t = targetOf(args); if (!t.ok) return t;
            el = t.el;
            clickAt(el, localPoint(el, t.x, t.y).x, localPoint(el, t.x, t.y).y, { mods: mods });
          } else {
            el = activeDeep() || document.body;
          }
          var tgt = isEditable(el) ? el : (activeDeep() || el);
          if (args.clear === true && isEditable(tgt)) {
            if (isTextField(tgt)) { setNativeValue(tgt, ''); fire(tgt, 'input', { inputType: 'deleteContentBackward' }); }
            else { try { win(tgt).document.execCommand('selectAll', false, null); win(tgt).document.execCommand('delete', false, null); } catch (_e) { /* ignore */ } }
          }
          var chars = Array.from(args.text);
          for (var i = 0; i < chars.length; i++) {
            var ch = chars[i];
            var m2 = { ctrlKey: mods.ctrlKey, altKey: mods.altKey, metaKey: mods.metaKey, shiftKey: mods.shiftKey || (ch !== ch.toLowerCase() && ch === ch.toUpperCase() && /[A-Z]/.test(ch)) };
            if (ch === '\n') { pressKey(tgt, 'Enter'); continue; }
            var proceed = keyEvent(tgt, 'keydown', ch, m2);
            if (proceed) {
              if (keyEvent(tgt, 'keypress', ch, m2)) insertText(tgt, ch);
            }
            keyEvent(tgt, 'keyup', ch, m2);
          }
          return { ok: true, trusted: false };
        }
        case 'press': {
          var pt = null;
          if (args.ref != null) { var pr = lookup(args.ref); if (!pr.ok) return pr; pt = pr.el; try { pt.focus({ preventScroll: true }); } catch (_e) { /* ignore */ } }
          var chord = args.key;
          if (mods.ctrlKey || mods.shiftKey || mods.altKey || mods.metaKey) {
            var names = [];
            if (mods.ctrlKey) names.push('Control');
            if (mods.altKey) names.push('Alt');
            if (mods.shiftKey) names.push('Shift');
            if (mods.metaKey) names.push('Meta');
            chord = `${names.join('+')}+${chord}`;
          }
          return pressKey(pt, chord);
        }
        case 'select': {
          if (args.ref == null) return fail('bad_args', 'select needs a ref.');
          var rs = lookup(args.ref); if (!rs.ok) return rs;
          var out = doSelect(rs.el, args.values);
          return out.ok ? { ok: true, trusted: false } : out;
        }
        case 'check': case 'uncheck': {
          if (args.ref == null) return fail('bad_args', `${action} needs a ref.`);
          var rc = lookup(args.ref); if (!rc.ok) return rc;
          var oc = doSetChecked(rc.el, action === 'check');
          return oc.ok ? { ok: true, trusted: false } : oc;
        }
        case 'scroll': {
          var d = args.delta || {};
          var dx = Number(d.x) || 0, dy = Number(d.y) || 0;
          var base = (args.ref != null || args.point) ? targetOf(args) : { ok: true, el: document.scrollingElement || document.documentElement, x: 0, y: 0 };
          if (!base.ok) return base;
          var lp2 = localPoint(base.el, base.x, base.y);
          var wheel = new (win(base.el).WheelEvent)('wheel', { bubbles: true, cancelable: true, composed: true, clientX: lp2.x, clientY: lp2.y, deltaX: dx, deltaY: dy, deltaMode: 0, view: win(base.el) });
          if (base.el.dispatchEvent(wheel)) {
            var sp = scrollParent(base.el, dy, dx);
            if (sp) sp.scrollBy(dx, dy); else win(base.el).scrollBy(dx, dy);
          }
          return { ok: true, trusted: false };
        }
        case 'drag': {
          t = targetOf(args); if (!t.ok) return t;
          var dest = args.to ? targetOf(args.to) : null;
          if (!dest?.ok) return dest || fail('bad_args', 'drag needs a `to` target.');
          var a = localPoint(t.el, t.x, t.y), b = localPoint(dest.el, dest.x, dest.y);
          mouse(t.el, 'pointerdown', a.x, a.y, { button: 0, buttons: 1, mods: mods });
          mouse(t.el, 'mousedown', a.x, a.y, { button: 0, buttons: 1, mods: mods });
          var dt = null;
          try { dt = new (win(t.el).DataTransfer)(); } catch (_e) { dt = null; }
          var dnd = (el, type, p) => {
            var ev = new (win(el).DragEvent || win(el).MouseEvent)(type, { bubbles: true, cancelable: true, composed: true, clientX: p.x, clientY: p.y, dataTransfer: dt, view: win(el) });
            return el.dispatchEvent(ev);
          };
          if (win(t.el).DragEvent && t.el.closest?.('[draggable=true]')) {
            dnd(t.el, 'dragstart', a); dnd(t.el, 'drag', a);
            dnd(dest.el, 'dragenter', b); dnd(dest.el, 'dragover', b); dnd(dest.el, 'drop', b); dnd(t.el, 'dragend', b);
          }
          mouse(dest.el, 'pointermove', b.x, b.y, { buttons: 1, mods: mods });
          mouse(dest.el, 'mousemove', b.x, b.y, { buttons: 1, mods: mods });
          mouse(dest.el, 'pointerup', b.x, b.y, { button: 0, mods: mods });
          mouse(dest.el, 'mouseup', b.x, b.y, { button: 0, mods: mods });
          return { ok: true, trusted: false };
        }
        default:
          return fail('bad_args', `Unknown input action "${clip(String(action), 40)}".`);
      }
    } catch (e) {
      return fail('internal', String(e?.message || e));
    }
  }

  // ------------------------------------------------------------------------------------ overlay
  var SVG_NS = 'http://www.w3.org/2000/svg';
  // Visible hands (Labs): the trail keeps the cursor's last few targets, each fainter than the one before.
  var TRAIL_MAX = 3;
  var TRAIL_FADE = [0.55, 0.35, 0.18];
  // How long the press target stays away after the agent measured or acted, so the agent's own input never lands on it.
  var GRAB_QUIET_MS = 1500;
  // After a press the target stays under the pointer until the button comes back up (or this long at most), so the
  // release and its click land on the target too, never on the page beneath it.
  var GRAB_HOLD_MS = 2000;
  var HINT_MAX = 80;
  // X-ray (Labs): at most this many outlines, the visible ones first in document order.
  var XRAY_MAX = 60;
  var XRAY_SEL = 'iframe,frame,img,video,audio,embed,object,input[type=image]';
  // How long Option (Alt) is held alone before the outlines show: a quick tap or a shortcut never shows them.
  var XRAY_HOLD_MS = 350;
  var xrayHold = { armed: false, timer: 0, held: false };
  function ensureOverlay() {
    if (overlayState?.host.isConnected) return overlayState;
    var root = document.documentElement;
    if (!root) return null;
    var host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    // The host covers the viewport and takes no presses; no paint containment, which would clip the fixed layer to it.
    host.style.cssText = 'all:initial;position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;contain:layout style;';
    var shadow = host.attachShadow({ mode: 'closed' });
    var style = document.createElement('style');
    style.textContent =
      ':host{all:initial}.fr{position:fixed;inset:0;pointer-events:none;box-sizing:border-box;border:3px solid transparent;border-radius:2px;display:none}' +
      '.fr.agent{display:block;border-color:#6d5efc;box-shadow:inset 0 0 14px rgba(109,94,252,.35)}' +
      '.fr.person{display:block;border-color:#22a06b;box-shadow:inset 0 0 14px rgba(34,160,107,.3)}' +
      '.hl{position:fixed;display:none;box-sizing:border-box;border:2px solid #6d5efc;background:rgba(109,94,252,.12);border-radius:4px;pointer-events:none}' +
      '.lb{position:absolute;left:-2px;bottom:100%;margin-bottom:3px;background:#6d5efc;color:#fff;font:600 12px/1.3 system-ui,sans-serif;padding:2px 7px;border-radius:5px;white-space:nowrap;max-width:320px;overflow:hidden;text-overflow:ellipsis}' +
      '.lb.low{bottom:auto;top:100%;margin:3px 0 0}' +
      '.cu{position:fixed;display:none;width:22px;height:22px;pointer-events:none;transition:left .18s ease,top .18s ease;filter:drop-shadow(0 1px 2px rgba(0,0,0,.45))}' +
      '.tr{position:fixed;pointer-events:none;box-sizing:border-box;border:2px dashed #6d5efc;border-radius:5px;transition:opacity .3s ease}' +
      '.tr.dot{width:8px;height:8px;border:0;border-radius:50%;background:#6d5efc}' +
      '.gb{position:fixed;display:none;width:22px;height:22px;margin:0;padding:0;border:0;border-radius:50%;background:transparent;cursor:grab;pointer-events:auto;outline:none}' +
      '.gb:hover{background:rgba(109,94,252,.18);box-shadow:0 0 0 2px rgba(109,94,252,.45)}' +
      '.xr{position:fixed;box-sizing:border-box;border:2px solid #e8590c;border-radius:3px;background:rgba(232,89,12,.08);pointer-events:none}' +
      '.xl{position:absolute;left:-2px;top:-19px;background:#e8590c;color:#fff;font:600 11px/1.4 system-ui,sans-serif;padding:0 6px;border-radius:4px;white-space:nowrap;max-width:240px;overflow:hidden;text-overflow:ellipsis}' +
      '.xl.low{top:auto;bottom:-19px}' +
      '.hn{position:fixed;display:none;pointer-events:none;background:#1f1d2b;color:#fff;font:500 12px/1.3 system-ui,sans-serif;padding:3px 8px;border-radius:6px;white-space:nowrap;max-width:320px;overflow:hidden;text-overflow:ellipsis;box-shadow:0 1px 4px rgba(0,0,0,.35)}';
    var fr = document.createElement('div'); fr.className = 'fr';
    var hl = document.createElement('div'); hl.className = 'hl';
    var lb = document.createElement('div'); lb.className = 'lb'; hl.appendChild(lb);
    var tw = document.createElement('div');
    var cu = document.createElementNS(SVG_NS, 'svg'); cu.setAttribute('class', 'cu'); cu.setAttribute('viewBox', '0 0 22 22');
    var path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', 'M3 2l14 7.5-6 1.8-2.2 6.2z'); path.setAttribute('fill', '#6d5efc'); path.setAttribute('stroke', '#fff'); path.setAttribute('stroke-width', '1.5'); path.setAttribute('stroke-linejoin', 'round');
    cu.appendChild(path);
    var gb = document.createElement('button');
    gb.className = 'gb'; gb.type = 'button'; gb.tabIndex = -1; gb.title = 'Grab to pause the agent';
    var hn = document.createElement('div'); hn.className = 'hn';
    var xw = document.createElement('div');
    shadow.appendChild(style); shadow.appendChild(fr); shadow.appendChild(xw); shadow.appendChild(hl); shadow.appendChild(tw); shadow.appendChild(cu); shadow.appendChild(gb); shadow.appendChild(hn);
    root.appendChild(host);
    overlayState = { host: host, fr: fr, hl: hl, lb: lb, cu: cu, tw: tw, gb: gb, hn: hn, xw: xw, xray: false, xrayRaf: 0, held: false, holdTimer: 0, ref: null, listening: false, cursor: null, grab: false, grabEvent: '', quietUntil: 0, quietTimer: 0 };
    // The page sees none of the press: it is the person talking to Mini, not to the page.
    var swallow = (e) => { e.stopPropagation(); if (e.cancelable) e.preventDefault(); };
    ['pointerup', 'mousedown', 'mouseup', 'dblclick', 'contextmenu', 'touchstart', 'touchend'].forEach((n) => { gb.addEventListener(n, swallow); });
    gb.addEventListener(globalThis.PointerEvent ? 'pointerdown' : 'mousedown', (e) => {
      swallow(e);
      var st = overlayState;
      if (!st || !e.isTrusted || !grabLive(st)) return;
      st.grab = false;
      // Keep the target where it is until the release: hiding it now would hand the release and its click to the page.
      st.held = true;
      try { if (e.pointerId !== undefined && gb.setPointerCapture) gb.setPointerCapture(e.pointerId); } catch (_e) { /* ignore */ }
      clearTimeout(st.holdTimer);
      st.holdTimer = setTimeout(() => { releaseGrab(st); }, GRAB_HOLD_MS);
      placeGrab();
      try { globalThis.dispatchEvent(new Event(st.grabEvent)); } catch (_e) { /* ignore */ }
    });
    // The click that ends the press is the last part of it: swallow it, then let the target go.
    gb.addEventListener('click', (e) => {
      swallow(e);
      var st = overlayState;
      if (st?.held) setTimeout(() => { releaseGrab(st); }, 0);
    });
    return overlayState;
  }
  function placeHighlight() {
    var s = overlayState;
    if (!s?.ref) return;
    var r = lookup(s.ref);
    if (!r.ok) { s.hl.style.display = 'none'; return; }
    var b = boundsOf(r.el);
    s.hl.style.display = 'block';
    s.hl.style.left = `${b.x}px`; s.hl.style.top = `${b.y}px`; s.hl.style.width = `${b.w}px`; s.hl.style.height = `${b.h}px`;
    s.lb.className = b.y < 28 ? 'lb low' : 'lb';
  }
  /** The press is over: the target goes, unless the overlay has asked for presses again meanwhile. */
  function releaseGrab(st) {
    if (!st?.held) return;
    st.held = false;
    clearTimeout(st.holdTimer);
    if (overlayState === st) placeGrab();
  }
  /** Whether the press target is up: asked for, with an event to send, a cursor to sit on, and not stepping aside. */
  function grabLive(s) { return !!(s.grab && s.grabEvent && s.cursor && Date.now() >= s.quietUntil); }
  /** The press target sits on the cursor's body, down and right of its tip: the tip is where the agent clicks. */
  function placeGrab() {
    var s = overlayState;
    if (!s) return;
    // Mid-press the target holds still, whatever else changed, until the button comes back up.
    if (s.held) return;
    if (!grabLive(s)) {
      s.gb.style.display = 'none';
      // Stepping aside: come back once the agent has been quiet for a moment.
      var wait = s.quietUntil - Date.now();
      if (s.grab && wait > 0) { clearTimeout(s.quietTimer); s.quietTimer = setTimeout(() => { if (overlayState === s) placeGrab(); }, wait + 10); }
      return;
    }
    s.gb.style.display = 'block';
    s.gb.style.left = `${s.cursor.x + 4}px`;
    s.gb.style.top = `${s.cursor.y + 5}px`;
  }
  function placeHint() {
    var s = overlayState;
    if (!s?.hn.textContent) return;
    var x = s.cursor ? s.cursor.x + 18 : 12;
    var y = s.cursor ? s.cursor.y + 18 : 12;
    s.hn.style.left = `${Math.max(0, Math.min(x, (globalThis.innerWidth || 0) - 40))}px`;
    s.hn.style.top = `${Math.max(0, y)}px`;
  }
  /** The agent is measuring or acting: the press target steps aside, and comes back when the agent goes quiet. */
  function quietGrab() {
    var s = overlayState;
    if (!s) return;
    s.quietUntil = Date.now() + GRAB_QUIET_MS;
    placeGrab();
  }
  function finiteBox(b) { return !!b && Number.isFinite(b.x) && Number.isFinite(b.y) && Number.isFinite(b.w) && Number.isFinite(b.h) && b.w > 0 && b.h > 0; }
  function drawTrail(list) {
    var s = overlayState;
    while (s.tw.firstChild) s.tw.removeChild(s.tw.firstChild);
    if (!Array.isArray(list)) return;
    var n = 0;
    for (var i = 0; i < list.length && n < TRAIL_MAX; i++) {
      var t = list[i];
      if (!t || !Number.isFinite(t.x) || !Number.isFinite(t.y)) continue;
      var m = document.createElement('div');
      m.style.opacity = String(TRAIL_FADE[n]);
      if (finiteBox(t.box)) {
        m.className = 'tr';
        m.style.left = `${t.box.x - 4}px`; m.style.top = `${t.box.y - 4}px`; m.style.width = `${t.box.w + 8}px`; m.style.height = `${t.box.h + 8}px`;
      } else {
        m.className = 'tr dot';
        m.style.left = `${t.x - 4}px`; m.style.top = `${t.y - 4}px`;
      }
      s.tw.appendChild(m);
      n++;
    }
  }
  /** The origin an element loads from, or null for the page's own origin, inline data, or no address at all. */
  function xrayOrigin(el) {
    var tag = el.tagName;
    var src = '';
    if (tag === 'IMG') src = el.currentSrc || el.getAttribute('src') || '';
    else if (tag === 'VIDEO' || tag === 'AUDIO') src = el.currentSrc || el.getAttribute('src') || '';
    else if (tag === 'OBJECT') src = el.getAttribute('data') || '';
    else src = el.getAttribute('src') || '';
    src = String(src).trim().split(/\s+/)[0];
    if (!src) return null;
    var u;
    try { u = new URL(src, (el.ownerDocument || document).baseURI); } catch (_e) { return null; }
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (u.origin === globalThis.location.origin) return null;
    return u.hostname.replace(/^www\./, '');
  }
  var XRAY_DEPTH = 3;
  var xrayScrolled = new WeakSet();
  /**
   * X-ray's candidates, in document order: each matching element in `root`, its open shadow roots and its same-origin
   * frames (to XRAY_DEPTH), with the offset and clip that place it in the top viewport. A same-origin frame's own box is
   * a candidate only when it loads from another origin; its contents are scanned either way. Scanned frames get a
   * scroll listener (once) so the outlines follow their scrolling too.
   */
  function xrayCandidates(root, ox, oy, clip, depth, out) {
    var kids = root.childNodes ? Array.prototype.slice.call(root.childNodes) : [];
    for (var i = 0; i < kids.length && out.length < XRAY_MAX * 4; i++) {
      var n = kids[i];
      if (!isEl(n)) continue;
      if (safe(() => n.matches(XRAY_SEL), false)) out.push({ el: n, ox: ox, oy: oy, clip: clip });
      var t = tagOf(n);
      if ((t === 'iframe' || t === 'frame') && depth < XRAY_DEPTH) {
        var d = frameDoc(n);
        if (d && d.documentElement) {
          var fr = n.getBoundingClientRect();
          var fx = ox + fr.left + (n.clientLeft || 0), fy = oy + fr.top + (n.clientTop || 0);
          var fw = n.clientWidth || fr.width, fh = n.clientHeight || fr.height;
          var c = { l: fx, t: fy, r: fx + fw, b: fy + fh };
          if (clip) c = { l: Math.max(c.l, clip.l), t: Math.max(c.t, clip.t), r: Math.min(c.r, clip.r), b: Math.min(c.b, clip.b) };
          var dv = safe(() => d.defaultView, null);
          if (dv && !xrayScrolled.has(dv)) { xrayScrolled.add(dv); safe(() => dv.addEventListener('scroll', scheduleXray, true)); }
          if (c.r > c.l && c.b > c.t) xrayCandidates(d.documentElement, fx, fy, c, depth + 1, out);
        }
      }
      if (n.shadowRoot) xrayCandidates(n.shadowRoot, ox, oy, clip, depth, out);
      xrayCandidates(n, ox, oy, clip, depth, out);
    }
    return out;
  }
  /** X-ray: outline the visible things that load from another origin, each labelled with its host. */
  function drawXray() {
    var s = overlayState;
    if (!s) return;
    s.xrayRaf = 0;
    while (s.xw.firstChild) s.xw.removeChild(s.xw.firstChild);
    if (!s.xray && !xrayHold.held) return;
    var vw = globalThis.innerWidth || 0;
    var vh = globalThis.innerHeight || 0;
    var els;
    try { els = xrayCandidates(document.documentElement, 0, 0, null, 0, []); } catch (_e) { return; }
    var n = 0;
    for (var i = 0; i < els.length && n < XRAY_MAX; i++) {
      var it = els[i], el = it.el;
      var host = xrayOrigin(el);
      if (!host) continue;
      var br = el.getBoundingClientRect();
      var l = it.ox + br.left, t = it.oy + br.top, rr = l + br.width, bb = t + br.height;
      if (br.width < 8 || br.height < 8) continue;
      if (it.clip) { l = Math.max(l, it.clip.l); t = Math.max(t, it.clip.t); rr = Math.min(rr, it.clip.r); bb = Math.min(bb, it.clip.b); }
      if (rr - l < 8 || bb - t < 8 || bb <= 0 || rr <= 0 || t >= vh || l >= vw) continue;
      var box = document.createElement('div');
      box.className = 'xr';
      box.style.left = `${l}px`; box.style.top = `${t}px`; box.style.width = `${rr - l}px`; box.style.height = `${bb - t}px`;
      var lab = document.createElement('div');
      lab.className = t < 22 ? 'xl low' : 'xl';
      lab.textContent = clip(host, 80);
      box.appendChild(lab);
      s.xw.appendChild(box);
      n++;
    }
  }
  function scheduleXray() {
    var s = overlayState;
    if (!s || (!s.xray && !xrayHold.held) || s.xrayRaf) return;
    var raf = globalThis.requestAnimationFrame || ((f) => setTimeout(f, 16));
    s.xrayRaf = raf(drawXray);
  }
  function listenView(s) {
    if (s.listening) return;
    globalThis.addEventListener('scroll', onViewChange, true);
    globalThis.addEventListener('resize', onViewChange, true);
    s.listening = true;
  }
  function onViewChange() { placeHighlight(); scheduleXray(); }
  /** X-ray, hold to see: the outlines while Option (Alt) is held alone. Only the person's own keys count. */
  function holdShow() {
    xrayHold.timer = 0;
    if (!xrayHold.armed) return;
    var s = ensureOverlay();
    if (!s) return;
    xrayHold.held = true;
    listenView(s);
    drawXray();
  }
  function holdEnd() {
    clearTimeout(xrayHold.timer);
    xrayHold.timer = 0;
    if (!xrayHold.held) return;
    xrayHold.held = false;
    if (overlayState) drawXray();
  }
  function onHoldKey(e) {
    if (!e.isTrusted || !xrayHold.armed) return;
    if (e.type === 'keydown') {
      if (e.key === 'Alt' && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (!e.repeat && !xrayHold.timer && !xrayHold.held) xrayHold.timer = setTimeout(holdShow, XRAY_HOLD_MS);
      } else holdEnd();
    } else if (e.key === 'Alt') holdEnd();
  }
  function onHoldBlur(e) { if (e.target === globalThis || e.target === document) holdEnd(); }
  // A hidden page never sees the key-up, so hiding it ends the hold just as losing focus does.
  function onHoldHidden() { if (document.visibilityState === 'hidden') holdEnd(); }
  function armHold(on) {
    if (on === xrayHold.armed) return;
    xrayHold.armed = on;
    var add = on ? 'addEventListener' : 'removeEventListener';
    globalThis[add]('keydown', onHoldKey, true);
    globalThis[add]('keyup', onHoldKey, true);
    globalThis[add]('blur', onHoldBlur, true);
    document[add]('visibilitychange', onHoldHidden, true);
    if (!on) holdEnd();
  }
  // Ask from where it asked (Labs). Only trusted presses count, read in this world, so the page can neither see the
  // listening nor fake a press; only the pressed element and the time are kept, never what was typed.
  var ASK_PRESSED_MAX = 5000;
  var ASK_RING_MS = 65000;
  var ASK_CONTROL = 'button,a[href],input,select,textarea,summary,label,[role=button],[role=link],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=switch],[role=checkbox],[role=radio],[role=tab],[role=option]';
  var askState = { armed: false, el: null, at: 0, ring: null, marks: {} };
  // The mark a yes leaves on the button (key `mark:<permissions>:<outline key>`): the same glyphs the Browser's page-script path
  // draws (apps/browser/src/core/askAnchor.ts), in a 16 px box.
  var ASK_GLYPHS = {
    camera: 'M2 5.2h7.6v5.6H2zM9.6 7.2l4-2.2v6l-4-2.2',
    microphone: 'M6 3.8a2 2 0 0 1 4 0v3.6a2 2 0 0 1-4 0zM3.6 7.6a4.4 4.4 0 0 0 8.8 0M8 12v2',
    geolocation: 'M8 14s4.4-4 4.4-7.4a4.4 4.4 0 0 0-8.8 0C3.6 10 8 14 8 14zM6.6 6.6a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0-2.8 0',
    notifications: 'M4 11V7.4a4 4 0 0 1 8 0V11l1.2 1.4H2.8zM6.6 13.6a1.5 1.5 0 0 0 2.8 0',
    'display-capture': 'M2 3h12v8H2zM6 14h4M8 11v3',
    allowed: 'M3.4 8.4l3 3 6.2-6.8',
  };
  // An outline key with this prefix holds the page's pointer input while the request waits (askDraw); the wheel is not held.
  var ASK_HOLD_KEY = 'hold:';
  var ASK_HELD_EVENTS = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu', 'touchstart'];
  // Round thirty-seven: the person's own keys are held too while the page is held, unless they land on what asked (apps/browser
  // core/askAnchor.ts ASK_HELD_KEYS, ASK_PASSED_KEYS). Tab, a modifier alone and Ctrl or Cmd shortcuts other than Enter go through.
  var ASK_HELD_KEYS = ['keydown', 'keypress', 'keyup', 'beforeinput', 'paste', 'cut'];
  var ASK_PASSED_KEYS = ['Tab', 'Shift', 'Control', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Fn', 'OS'];
  /** Whether the outline `g` holds this key event: trusted, not on what asked, and not one of the keys let through. */
  function askKeyHeld(g, e) {
    if (!g?.held || !e.isTrusted) return false;
    var path = safe(() => e.composedPath(), null) || [e.target];
    if (!path.length) path = [e.target];
    for (let i = 0; i < path.length; i++) if (path[i] === g.el) return false;
    if (typeof e.key === 'string') {
      if (ASK_PASSED_KEYS.indexOf(e.key) >= 0) return false;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key !== 'Enter') return false;
    }
    return true;
  }
  var ASK_GLYPH_ALIAS = { location: 'geolocation', 'audio-capture': 'microphone', 'video-capture': 'camera', screen: 'display-capture' };
  function askOwnLayer(n) {
    if (askState.ring && n === askState.ring.host) return true;
    for (var k in askState.marks) if (askState.marks[k].host === n) return true;
    return false;
  }
  function askControl(e) {
    var path = safe(() => e.composedPath(), null) || [e.target];
    for (var i = 0; i < path.length; i++) {
      var n = path[i];
      if (!isEl(n)) continue;
      if (n === overlayHost() || askOwnLayer(n) || (marksState && n === marksState.host)) return null;
      if (safe(() => n.matches(ASK_CONTROL), false)) return n;
    }
    return isEl(path[0]) ? path[0] : null;
  }
  function onAskPress(e) {
    if (!e.isTrusted || !askState.armed) return;
    if (e.type === 'keydown' && e.key !== 'Enter' && e.key !== ' ') return;
    // A key the hold keeps from the page is never remembered as the control the person used (round thirty-seven).
    if (e.type === 'keydown' && askKeyHeld(askState.ring, e)) return;
    var el = askControl(e);
    if (!el) return;
    askState.el = weak(el);
    askState.at = Date.now();
  }
  function armAsk(on) {
    if (on === askState.armed) return;
    askState.armed = on;
    var add = on ? 'addEventListener' : 'removeEventListener';
    globalThis[add](globalThis.PointerEvent ? 'pointerdown' : 'mousedown', onAskPress, true);
    globalThis[add]('keydown', onAskPress, true);
    if (!on) { askState.el = null; askState.at = 0; }
  }
  function askPressed() {
    var r = askState.el;
    var el = r && typeof r.deref === 'function' ? r.deref() : r;
    return el?.isConnected ? el : null;
  }
  function askClearMark(id) {
    var m = askState.marks[id];
    if (!m) return 0;
    delete askState.marks[id];
    try { m.host.remove(); } catch (_e) { /* ignore */ }
    return 1;
  }
  function askRingDown() {
    var g = askState.ring;
    if (!g) return 0;
    try { g.host.remove(); } catch (_e) { /* ignore */ }
    if (g.unkey) g.unkey();
    askState.ring = null;
    return 1;
  }
  function askClear(key) {
    if (key && key.indexOf('mark:') === 0) return askClearMark(key.slice(5));
    var n = 0;
    // No key: everything this layer drew, the marks included.
    if (!key) for (var id in askState.marks) n += askClearMark(id);
    if (!askState.ring || (key && askState.ring.key !== key)) return n;
    return n + askRingDown();
  }
  /** The outline drawn under `key`, while it is still up: renewed for another 65 s (the request still waits). */
  function askRenew(key) {
    var g = askState.ring;
    if (!g || g.key !== key || !g.el.isConnected || !g.host.isConnected || Date.now() > g.end) return null;
    g.end = Date.now() + ASK_RING_MS;
    return g;
  }
  /**
   * After a yes: the outline drawn under `ringKey` becomes a small mark on the control's top right corner, one glyph per
   * permission, in its own closed layer that ignores the pointer, follows the control, and goes with the document, the control,
   * or `clear` with `mark:<ringKey>`. Only on a control (never a frame). The outline goes.
   */
  function askMark(ringKey, perms) {
    var g = askState.ring;
    if (!g || g.key !== ringKey || !g.el.isConnected || g.kind !== 'element') return null;
    var el = g.el;
    askRingDown();
    askClearMark(ringKey);
    var root = document.documentElement;
    if (!root) return null;
    var NS = 'http://www.w3.org/2000/svg';
    var host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647;';
    var shadow = host.attachShadow({ mode: 'closed' });
    var chip = document.createElement('div');
    chip.style.cssText = 'position:fixed;left:0;top:0;display:flex;gap:1px;align-items:center;padding:2px 3px;border-radius:999px;background:rgba(255,255,255,.94);color:rgba(10,132,255,.95);box-shadow:0 0 0 1px rgba(10,132,255,.45),0 1px 3px rgba(0,0,0,.18);pointer-events:none;line-height:0';
    var list = perms.length ? perms.slice(0, 3) : ['allowed'];
    for (let i = 0; i < list.length; i++) {
      const svg = document.createElementNS(NS, 'svg');
      const attrs = { width: '11', height: '11', viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
      for (const a in attrs) svg.setAttribute(a, attrs[a]);
      const path = document.createElementNS(NS, 'path');
      path.setAttribute('d', ASK_GLYPHS[ASK_GLYPH_ALIAS[list[i]] || list[i]] || ASK_GLYPHS.allowed);
      svg.appendChild(path);
      chip.appendChild(svg);
    }
    shadow.appendChild(chip);
    root.appendChild(host);
    var m = { host: host };
    askState.marks[ringKey] = m;
    var gone = () => { if (askState.marks[ringKey] === m) askClearMark(ringKey); };
    globalThis.addEventListener('pagehide', gone, { once: true });
    var raf = globalThis.requestAnimationFrame || ((f) => setTimeout(f, 100));
    var place = () => {
      if (askState.marks[ringKey] !== m) return;
      if (!el.isConnected || !host.isConnected) { gone(); return; }
      var b = el.getBoundingClientRect();
      var w = chip.offsetWidth || 16;
      var h = chip.offsetHeight || 15;
      chip.style.transform = `translate(${b.left + b.width - w + 4}px,${b.top - h + 5}px)`;
      raf(place);
    };
    place();
    return { el: el, kind: g.kind, name: g.name };
  }
  function askDraw(el, key, kind, name) {
    // Only the outline before it goes; marks left by earlier yeses stay.
    askRingDown();
    var root = document.documentElement;
    if (!root) return;
    var host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647;';
    var shadow = host.attachShadow({ mode: 'closed' });
    var ring = document.createElement('div');
    // The outline, and behind it a soft veil over the rest of the page while the request waits (apps/browser core/askAnchor.ts
    // ASK_VEIL_SHADOW): one more spread of the same shadow, so it goes with the outline. It ignores the pointer like the outline.
    ring.style.cssText = 'position:fixed;left:0;top:0;box-sizing:border-box;border:2px solid rgba(10,132,255,.95);border-radius:8px;box-shadow:0 0 0 4px rgba(10,132,255,.28),0 0 0 20000px rgba(12,14,20,.22);pointer-events:none';
    shadow.appendChild(ring);
    // Round twenty-nine: an outline whose key starts with `hold:` also holds the page's pointer input while the request waits
    // (apps/browser core/askAnchor.ts ASK_HOLD_KEY). Four clear panes in this layer cover the page around what asked: a press on
    // them goes no further and pulses the outline once. What asked stays clear, the wheel goes through, and the panes go with
    // the outline. Only presses are held; nothing is read from them.
    var panes = [];
    var pulseOnce = () => {};
    if (typeof key === 'string' && key.indexOf(ASK_HOLD_KEY) === 0) {
      const halo = '0 0 0 4px rgba(10,132,255,.28),0 0 0 20000px rgba(12,14,20,.22)';
      const big = '0 0 0 10px rgba(10,132,255,.42),0 0 0 20000px rgba(12,14,20,.22)';
      const pulse = () => {
        try {
          if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
          if (ring.animate) ring.animate([{ boxShadow: halo }, { boxShadow: big }, { boxShadow: halo }], { duration: 700 });
        } catch (_e) { /* ignore */ }
      };
      const held = (e) => {
        if (e.type !== 'touchstart' && e.cancelable) e.preventDefault();
        e.stopPropagation();
        if (e.type === (globalThis.PointerEvent ? 'pointerdown' : 'mousedown')) pulse();
      };
      pulseOnce = pulse;
      for (let q = 0; q < 4; q++) {
        const pane = document.createElement('div');
        pane.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:auto;background:transparent;cursor:default';
        pane.setAttribute('data-hold', '');
        for (let v = 0; v < ASK_HELD_EVENTS.length; v++) pane.addEventListener(ASK_HELD_EVENTS[v], held, { passive: false });
        shadow.appendChild(pane);
        panes.push(pane);
      }
    }
    var holdAt = (b) => {
      if (!panes.length) return;
      var W = globalThis.innerWidth || 0;
      var H = globalThis.innerHeight || 0;
      var x = Math.max(0, Math.min(W, b.left - 4));
      var y = Math.max(0, Math.min(H, b.top - 4));
      var r = Math.max(x, Math.min(W, b.left + b.width + 4));
      var d = Math.max(y, Math.min(H, b.top + b.height + 4));
      var set = (p, l, t, w, h) => { p.style.left = `${l}px`; p.style.top = `${t}px`; p.style.width = `${w}px`; p.style.height = `${h}px`; };
      set(panes[0], 0, 0, W, y);
      set(panes[1], 0, d, W, H - d);
      set(panes[2], 0, y, x, d - y);
      set(panes[3], r, y, W - r, d - y);
    };
    root.appendChild(host);
    var g = { host: host, key: key || '', end: Date.now() + ASK_RING_MS, el: el, kind: kind || 'element', name: name || '', held: panes.length > 0, pulse: pulseOnce, unkey: null };
    askState.ring = g;
    if (g.held) {
      // Round thirty-seven: the keys wait too, at the window in the capture phase, and go with the outline (askRingDown).
      const keyHeld = (e) => {
        if (askState.ring !== g) { g.unkey(); return; }
        if (!askKeyHeld(g, e)) return;
        if (e.cancelable) e.preventDefault();
        e.stopImmediatePropagation();
        if (e.type === 'keydown' && !e.repeat) g.pulse();
      };
      g.unkey = () => { for (let u = 0; u < ASK_HELD_KEYS.length; u++) globalThis.removeEventListener(ASK_HELD_KEYS[u], keyHeld, true); g.unkey = null; };
      for (let k = 0; k < ASK_HELD_KEYS.length; k++) globalThis.addEventListener(ASK_HELD_KEYS[k], keyHeld, true);
    }
    var raf = globalThis.requestAnimationFrame || ((f) => setTimeout(f, 100));
    var place = () => {
      if (askState.ring !== g) return;
      if (Date.now() > g.end || !el.isConnected || !host.isConnected) { askRingDown(); return; }
      var b = el.getBoundingClientRect();
      ring.style.transform = `translate(${b.left - 4}px,${b.top - 4}px)`;
      ring.style.width = `${b.width + 8}px`;
      ring.style.height = `${b.height + 8}px`;
      holdAt(b);
      raf(place);
    };
    place();
  }
  function askVisible(r, vw, vh) { return r.width > 0 && r.height > 0 && r.left < vw && r.top < vh && r.right > 0 && r.bottom > 0; }
  function anchor(args) {
    try {
      args = args && typeof args === 'object' ? args : {};
      if (args.arm === true || args.arm === false) { armAsk(args.arm); return { ok: true, armed: askState.armed }; }
      var key = typeof args.key === 'string' ? args.key.slice(0, 80) : '';
      if (args.clear === true) return { ok: true, cleared: askClear(key) };
      if (typeof args.origin !== 'string') return fail('bad_args', 'anchor needs arm, clear or origin.');
      var vw = globalThis.innerWidth || 0;
      var vh = globalThis.innerHeight || 0;
      var none = { ok: true, kind: 'none', vw: vw, vh: vh, armed: askState.armed };
      var want = originOf(args.origin);
      if (want === 'null' || !/^https?:/.test(want)) return none;
      const at = (r, kind, name, extra) => {
        var rb = r.getBoundingClientRect();
        var out = { ok: true, kind: kind, box: { x: round1(rb.left), y: round1(rb.top), w: round1(rb.width), h: round1(rb.height) }, name: name, vw: vw, vh: vh, armed: askState.armed };
        for (var x in extra) out[x] = extra[x];
        return out;
      };
      if (key && args.draw === true) {
        // `mark:<permissions>:<outline key>`: a yes turns that outline into the mark (above).
        const mk = /^mark:([a-z+-]{1,60}):(.+)$/.exec(key);
        if (mk) {
          const made = askMark(mk[2], mk[1].split('+'));
          return made ? at(made.el, made.kind, made.name, { marked: true }) : none;
        }
        // The key of the outline already up: the request still waits, so it is renewed, and says where it is now.
        const kept = askRenew(key);
        if (kept) return at(kept.el, kept.kind, kept.name, { renewed: true });
      }
      var el = null;
      var kind = 'none';
      if (want !== location.origin) {
        var fs = document.querySelectorAll('iframe,frame');
        var hit = [];
        for (var i = 0; i < fs.length; i++) {
          if (originOf(fs[i].src || '') === want && askVisible(fs[i].getBoundingClientRect(), vw, vh)) hit.push(fs[i]);
        }
        if (hit.length === 1) { el = hit[0]; kind = 'frame'; }
      } else {
        var within = Math.min(Math.max(Number(args.pressedWithin) || 0, 0), ASK_PRESSED_MAX);
        var pressed = askPressed();
        if (pressed && within > 0 && Date.now() - askState.at <= within && askVisible(pressed.getBoundingClientRect(), vw, vh)) { el = pressed; kind = 'element'; }
      }
      if (!el) return none;
      var name = kind === 'element' ? clip(norm(safe(() => nameFrom(el), '')), MAX_NAME) : '';
      if (args.draw === true) askDraw(el, key, kind, name);
      var b = el.getBoundingClientRect();
      return { ok: true, kind: kind, box: { x: round1(b.left), y: round1(b.top), w: round1(b.width), h: round1(b.height) }, name: name, vw: vw, vh: vh, armed: askState.armed };
    } catch (e) {
      return fail('internal', String(e?.message || e));
    }
  }
  function clearOverlay() {
    var s = overlayState;
    if (!s) return;
    if (s.listening) {
      globalThis.removeEventListener('scroll', onViewChange, true);
      globalThis.removeEventListener('resize', onViewChange, true);
    }
    clearTimeout(s.quietTimer);
    clearTimeout(s.holdTimer);
    try { s.host.remove(); } catch (_e) { /* ignore */ }
    overlayState = null;
  }
  function overlay(args) {
    try {
      args = args && typeof args === 'object' ? args : {};
      if (args.xrayHold === true || args.xrayHold === false) {
        armHold(args.xrayHold);
        // Arming alone adds nothing to the page: the layer is made on the first hold.
        if (Object.keys(args).every((k) => k === 'xrayHold')) return { ok: true };
      }
      if (args.clear === true) { holdEnd(); clearOverlay(); return { ok: true }; }
      if (args.grab === true && (typeof args.grabEvent !== 'string' || !args.grabEvent || args.grabEvent.length > 200)) {
        return fail('bad_args', 'grab needs the event to send on a press.');
      }
      var s = ensureOverlay();
      if (!s) return fail('unsupported', 'The page has no document to draw on yet.');
      if (args.cursor && isFinite(args.cursor.x) && isFinite(args.cursor.y)) {
        s.cursor = { x: Number(args.cursor.x), y: Number(args.cursor.y) };
        s.cu.style.display = 'block';
        s.cu.style.left = `${args.cursor.x - 3}px`;
        s.cu.style.top = `${args.cursor.y - 2}px`;
      } else if (args.cursor === null) {
        s.cursor = null;
        s.cu.style.display = 'none';
      }
      if (args.highlight !== undefined) {
        if (args.highlight === null) { s.ref = null; s.hl.style.display = 'none'; }
        else {
          var r = lookup(args.highlight);
          if (!r.ok) return r;
          s.ref = args.highlight;
          if (typeof args.label === 'string') s.lb.textContent = clip(args.label, 80);
          else s.lb.textContent = '';
          s.lb.style.display = s.lb.textContent ? 'block' : 'none';
          placeHighlight();
          listenView(s);
        }
      } else if (typeof args.label === 'string' && s.ref) {
        s.lb.textContent = clip(args.label, 80);
        s.lb.style.display = s.lb.textContent ? 'block' : 'none';
      }
      if (args.frame === 'agent' || args.frame === 'person') s.fr.className = `fr ${args.frame}`;
      else if (args.frame === null) s.fr.className = 'fr';
      if (args.trail !== undefined) drawTrail(args.trail);
      if (args.grab === true) { s.grab = true; s.grabEvent = args.grabEvent; }
      else if (args.grab === false) s.grab = false;
      if (typeof args.hint === 'string') { s.hn.textContent = clip(norm(args.hint), HINT_MAX); s.hn.style.display = s.hn.textContent ? 'block' : 'none'; }
      else if (args.hint === null) { s.hn.textContent = ''; s.hn.style.display = 'none'; }
      if (args.xray === true) { s.xray = true; listenView(s); drawXray(); }
      else if (args.xray === false) { s.xray = false; drawXray(); }
      placeGrab();
      placeHint();
      return { ok: true };
    } catch (e) {
      return fail('internal', String(e?.message || e));
    }
  }

  // ------------------------------------------------------------------------------------ marks
  // Gathered highlights on the live page: the person's own marks, found as text and drawn as boxes in a closed layer from
  // this isolated world. Nothing is added to the page's DOM but the one host, and nothing goes into CSS.highlights, which
  // the page could read back.
  var MARKS_MAX = 60;
  var MARK_TEXT_MAX = 4000;
  var MARK_KEY_MAX = 80;
  var MARK_RECTS_MAX = 600;
  var MARK_LONG = 120;
  var MARK_EDGE = 40;
  var MARK_GLOW_MS = 1600;
  var MARK_COLORS = { yellow: 'rgba(255,212,0,.42)', blue: 'rgba(64,156,255,.36)', pink: 'rgba(255,92,170,.34)', green: 'rgba(52,199,89,.36)' };
  // On a page drawn dark the words are light: a thinner wash keeps the main ones at 4.5 to 1.
  var MARK_COLORS_DARK = { yellow: 'rgba(255,212,0,.28)', blue: 'rgba(64,156,255,.36)', pink: 'rgba(255,92,170,.34)', green: 'rgba(52,199,89,.3)' };
  var pageIsDark = () => /dark/.test(safe(() => getComputedStyle(document.documentElement).colorScheme, '') || '') && !safe(() => matchMedia('(prefers-color-scheme: light)').matches, true);
  var MARK_SKIP = { script: 1, style: 1, noscript: 1, template: 1, textarea: 1, select: 1, option: 1 };
  var marksState = null;
  /** Where marks can be found: the document, each open shadow root and each same-origin frame (to XRAY_DEPTH), with the frames above. */
  function markRoots(root, frames, depth, out) {
    out.push({ root: root, frames: frames });
    var all = safe(() => root.querySelectorAll('*'), []);
    for (var i = 0; i < all.length && out.length < 200; i++) {
      var n = all[i];
      if (n.shadowRoot) markRoots(n.shadowRoot, frames, depth, out);
      var t = tagOf(n);
      if ((t === 'iframe' || t === 'frame') && depth < XRAY_DEPTH) {
        var d = frameDoc(n);
        if (d && d.documentElement) markRoots(d, frames.concat([n]), depth + 1, out);
      }
    }
    return out;
  }
  /** One root's text, whitespace folded and lower-cased, with where each character came from. */
  function markIndex(root) {
    var doc = root.ownerDocument || root;
    var nodes = [];
    var text = '';
    var map = [];
    var walker = safe(() => doc.createTreeWalker(root, 4), null);
    if (!walker) return { text: text, map: map, nodes: nodes };
    var space = true;
    for (var n = walker.nextNode(); n && text.length < 2000000; n = walker.nextNode()) {
      var p = n.parentNode;
      if (p && p.nodeType === 1 && MARK_SKIP[tagOf(p)]) continue;
      var data = n.data || '';
      var ni = nodes.length;
      nodes.push(n);
      for (var i = 0; i < data.length; i++) {
        var c = data[i];
        if (/\s/.test(c)) {
          if (!space) { text += ' '; map.push(ni, i); space = true; }
          continue;
        }
        var lc = c.toLowerCase();
        text += lc.length === 1 ? lc : c;
        map.push(ni, i);
        space = false;
      }
    }
    return { text: text, map: map, nodes: nodes };
  }
  function markNeedle(s) { return String(s).replace(/\s+/g, ' ').trim().split('').map((c) => { var l = c.toLowerCase(); return l.length === 1 ? l : c; }).join(''); }
  function markRange(ix, doc, a, b) {
    var r = safe(() => doc.createRange(), null);
    if (!r) return null;
    try {
      r.setStart(ix.nodes[ix.map[2 * a]], ix.map[2 * a + 1]);
      r.setEnd(ix.nodes[ix.map[2 * (b - 1)]], ix.map[2 * (b - 1) + 1] + 1);
    } catch (_e) { return null; }
    return r;
  }
  function markFind(roots, needle) {
    for (var i = 0; i < roots.length; i++) {
      var ix = roots[i].ix;
      var at = ix.text.indexOf(needle);
      var end = at + needle.length;
      if (at < 0 && needle.length > MARK_LONG) {
        var h = ix.text.indexOf(needle.slice(0, MARK_EDGE));
        if (h >= 0) {
          var tail = needle.slice(-MARK_EDGE);
          var t = ix.text.indexOf(tail, h + MARK_EDGE);
          if (t >= 0 && t + MARK_EDGE - h <= needle.length * 1.5) { at = h; end = t + MARK_EDGE; }
        }
      }
      if (at < 0) continue;
      var r = markRange(ix, roots[i].doc, at, end);
      if (r) return { range: r, frames: roots[i].frames };
    }
    return null;
  }
  /** The offset and clip of a range's frames in the top viewport, or null when a frame has gone. */
  function markPlace(frames) {
    var ox = 0, oy = 0, c = null;
    for (var i = 0; i < frames.length; i++) {
      var f = frames[i];
      if (!f.isConnected) return null;
      var fr = f.getBoundingClientRect();
      var fx = ox + fr.left + (f.clientLeft || 0), fy = oy + fr.top + (f.clientTop || 0);
      var b = { l: fx, t: fy, r: fx + (f.clientWidth || fr.width), b: fy + (f.clientHeight || fr.height) };
      c = c ? { l: Math.max(b.l, c.l), t: Math.max(b.t, c.t), r: Math.min(b.r, c.r), b: Math.min(b.b, c.b) } : b;
      ox = fx; oy = fy;
    }
    return { ox: ox, oy: oy, clip: c };
  }
  function drawMarks() {
    var s = marksState;
    if (!s) return;
    s.raf = 0;
    if (!s.host.isConnected && document.documentElement) document.documentElement.appendChild(s.host);
    while (s.layer.firstChild) s.layer.removeChild(s.layer.firstChild);
    s.boxes = [];
    var vw = globalThis.innerWidth || 0, vh = globalThis.innerHeight || 0;
    var n = 0;
    var glowing = s.glow && Date.now() < s.glow.until ? s.glow.key : null;
    var wash = pageIsDark() ? MARK_COLORS_DARK : MARK_COLORS;
    for (var i = 0; i < s.marks.length && n < MARK_RECTS_MAX; i++) {
      var m = s.marks[i];
      if (!m.hit) continue;
      var pl = markPlace(m.hit.frames);
      if (!pl) continue;
      var rects = safe(() => m.hit.range.getClientRects(), []);
      for (var j = 0; j < rects.length && n < MARK_RECTS_MAX; j++) {
        var r = rects[j];
        if (r.width < 1 || r.height < 1) continue;
        var l = pl.ox + r.left, t = pl.oy + r.top, rr = l + r.width, bb = t + r.height;
        if (pl.clip) { l = Math.max(l, pl.clip.l); t = Math.max(t, pl.clip.t); rr = Math.min(rr, pl.clip.r); bb = Math.min(bb, pl.clip.b); }
        if (rr - l < 1 || bb - t < 1 || bb <= 0 || rr <= 0 || t >= vh || l >= vw) continue;
        s.boxes.push({ l: l, t: t, r: rr, b: bb, key: m.key });
        var box = document.createElement('div');
        box.className = glowing === m.key ? 'mk glow' : 'mk';
        box.style.cssText = `left:${l}px;top:${t}px;width:${rr - l}px;height:${bb - t}px;background:${wash[m.color]}`;
        s.layer.appendChild(box);
        n++;
      }
    }
  }
  function scheduleMarks() {
    var s = marksState;
    if (!s || s.raf) return;
    var raf = globalThis.requestAnimationFrame || ((f) => setTimeout(f, 16));
    s.raf = raf(drawMarks);
  }
  function marksClear() {
    var s = marksState;
    if (!s) return;
    marksState = null;
    clearInterval(s.tick);
    globalThis.removeEventListener('scroll', scheduleMarks, true);
    globalThis.removeEventListener('resize', scheduleMarks, true);
    for (var i = 0; i < s.wins.length; i++) safe(() => s.wins[i].removeEventListener('scroll', scheduleMarks, true));
    if (s.onClick) {
      globalThis.removeEventListener('click', s.onClick, false);
      for (let j = 0; j < s.wins.length; j++) safe(() => s.wins[j].removeEventListener('click', s.onClick, false));
    }
    clearTimeout(s.pressTimer);
    safe(() => s.host.remove());
  }
  function marksLayer() {
    var host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'all:initial;position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483646;';
    var shadow = host.attachShadow({ mode: 'closed' });
    var style = document.createElement('style');
    style.textContent = '.mk{position:fixed;box-sizing:border-box;border-radius:2px;mix-blend-mode:multiply;pointer-events:none}' +
      '.mk.glow{box-shadow:0 0 0 3px rgba(255,170,0,.55);animation:mkg .8s ease-in-out 2 alternate}' +
      '@keyframes mkg{to{box-shadow:0 0 0 6px rgba(255,170,0,.15)}}' +
      '@media (prefers-reduced-motion:reduce){.mk.glow{animation:none}}';
    var layer = document.createElement('div');
    shadow.appendChild(style);
    shadow.appendChild(layer);
    return { host: host, layer: layer };
  }
  const MARK_PRESS_KEEP_MS = 3000;
  const MARK_PRESS_WAIT_MS = 260;
  const MARK_PRESS_GAP_MS = 300;
  const MARK_INTERACTIVE = 'a[href],button,input,select,textarea,label,summary,option,video,audio,[contenteditable=""],[contenteditable="true"],[role="button"],[role="link"],[role="menuitem"],[role="tab"],[role="checkbox"],[role="switch"],[role="option"]';
  /** A point in window `w` as a point in the top viewport, or null when a frame between them cannot be read. */
  const markTopPoint = (w, x, y) => {
    for (let d = 0; w && w !== globalThis && d < 8; d++) {
      const fe = safe(() => w.frameElement, null);
      if (!fe) return null;
      const r = fe.getBoundingClientRect();
      x += r.left + (fe.clientLeft || 0);
      y += r.top + (fe.clientTop || 0);
      w = safe(() => fe.ownerDocument.defaultView, null);
    }
    return w === globalThis ? { x: x, y: y } : null;
  };
  /** Whether the person's click is a press on a mark: what it pressed, or null. */
  const markHit = (s, e) => {
    if (!e.isTrusted || e.button !== 0 || e.detail > 1 || e.defaultPrevented) return null;
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
    var w = safe(() => e.view, null) || globalThis;
    var sel = safe(() => w.getSelection(), null);
    if (sel?.isCollapsed === false) return null;
    var t = e.target;
    var el = t?.nodeType === 1 ? t : t?.parentElement;
    if (el && safe(() => el.closest(MARK_INTERACTIVE), null)) return null;
    var p = markTopPoint(w, e.clientX, e.clientY);
    if (!p) return null;
    for (let i = s.boxes.length - 1; i >= 0; i--) {
      const b = s.boxes[i];
      if (p.x >= b.l && p.x <= b.r && p.y >= b.t && p.y <= b.b) return b.key;
    }
    return null;
  };
  const markClick = (e) => {
    const s = marksState;
    if (!s?.pressEvent) return;
    // A second click of a double click cancels the first: the person was selecting a word.
    if (e.isTrusted && e.detail > 1) { clearTimeout(s.pressTimer); s.pressTimer = 0; return; }
    var key = markHit(s, e);
    if (!key) return;
    clearTimeout(s.pressTimer);
    s.pressTimer = setTimeout(() => {
      if (marksState !== s) return;
      s.pressTimer = 0;
      var now = Date.now();
      if (now - s.lastPress < MARK_PRESS_GAP_MS) return;
      s.lastPress = now;
      s.pressed = { key: key, at: now };
      s.glow = { key: key, until: now + MARK_GLOW_MS };
      setTimeout(scheduleMarks, MARK_GLOW_MS + 20);
      drawMarks();
      try { globalThis.dispatchEvent(new Event(s.pressEvent)); } catch (_e) { /* ignore */ }
    }, MARK_PRESS_WAIT_MS);
  };
  function marks(args) {
    try {
      args = args && typeof args === 'object' ? args : {};
      if (args.clear === true) { marksClear(); return { ok: true }; }
      if (args.take === true) {
        const ts = marksState;
        const pr = ts?.pressed && Date.now() - ts.pressed.at <= MARK_PRESS_KEEP_MS ? ts.pressed.key : null;
        if (ts) ts.pressed = null;
        return { ok: true, key: pr };
      }
      if (typeof args.focus === 'string') {
        var s = marksState;
        var m = s ? s.marks.find((x) => x.key === args.focus.slice(0, MARK_KEY_MAX) && x.hit) : null;
        if (!m) return { ok: true, found: false };
        var el = m.hit.range.startContainer;
        el = el && el.nodeType === 1 ? el : el?.parentElement;
        for (var fi = m.hit.frames.length - 1; fi >= 0; fi--) safe(() => m.hit.frames[fi].scrollIntoView({ block: 'center' }));
        if (el) safe(() => el.scrollIntoView({ block: 'center' }));
        s.glow = { key: m.key, until: Date.now() + MARK_GLOW_MS };
        setTimeout(scheduleMarks, MARK_GLOW_MS + 20);
        drawMarks();
        return { ok: true, found: true };
      }
      if (!Array.isArray(args.set)) return fail('bad_args', 'marks needs set, focus, take or clear.');
      if (args.pressEvent !== undefined && (typeof args.pressEvent !== 'string' || !args.pressEvent || args.pressEvent.length > 200)) {
        return fail('bad_args', 'pressEvent must be a short event name.');
      }
      var list = [];
      for (var i = 0; i < args.set.length && list.length < MARKS_MAX; i++) {
        var e = args.set[i];
        if (!e || typeof e !== 'object' || typeof e.text !== 'string') return fail('bad_args', 'Each mark needs text.');
        var color = MARK_COLORS[e.color] ? e.color : 'yellow';
        list.push({ key: typeof e.key === 'string' ? e.key.slice(0, MARK_KEY_MAX) : '', text: e.text.slice(0, MARK_TEXT_MAX), color: color, hit: null });
      }
      var prev = marksState;
      marksClear();
      if (!list.length) return { ok: true, found: [] };
      var roots = markRoots(document, [], 0, []).map((r) => ({ frames: r.frames, doc: r.root.ownerDocument || r.root, ix: markIndex(r.root) }));
      var found = [];
      for (var k = 0; k < list.length; k++) {
        var needle = markNeedle(list[k].text);
        list[k].hit = needle.length >= 2 ? markFind(roots, needle) : null;
        found.push(!!list[k].hit);
      }
      if (found.some(Boolean)) {
        var lay = marksLayer();
        var st = { host: lay.host, layer: lay.layer, marks: list, raf: 0, tick: 0, wins: [], glow: prev ? prev.glow : null, boxes: [],
          pressEvent: args.pressEvent || '', onClick: null, pressTimer: 0, pressed: prev ? prev.pressed : null, lastPress: prev ? prev.lastPress : 0 };
        marksState = st;
        document.documentElement.appendChild(st.host);
        globalThis.addEventListener('scroll', scheduleMarks, true);
        globalThis.addEventListener('resize', scheduleMarks, true);
        for (var w = 0; w < roots.length; w++) {
          var dv = roots[w].frames.length ? safe(() => roots[w].doc.defaultView, null) : null;
          if (dv && st.wins.indexOf(dv) < 0) { st.wins.push(dv); safe(() => dv.addEventListener('scroll', scheduleMarks, true)); }
        }
        if (st.pressEvent) {
          st.onClick = markClick;
          globalThis.addEventListener('click', st.onClick, false);
          for (let cw = 0; cw < st.wins.length; cw++) safe(() => st.wins[cw].addEventListener('click', st.onClick, false));
        }
        // Layout can move text without a scroll (images loading, a menu opening): look again about once a second.
        st.tick = setInterval(scheduleMarks, 1000);
        drawMarks();
      }
      return { ok: true, found: found };
    } catch (e) {
      return fail('internal', String(e?.message || e));
    }
  }

  // ------------------------------------------------------------------------------------ watch
  // The change signal of a pending wait: a MutationObserver that exists only while armed. Its notice is a DOM event
  // whose name is a per-launch secret the host passes in; page-hooks.js (page world) forwards it over the
  // nonce-checked channel. The first change of a quiet stretch goes at once, later ones within WATCH_GAP_MS are
  // coalesced into one trailing notice. The lease disarms it by itself when the host never does.
  var WATCH_GAP_MS = 50;
  var WATCH_MAX_MS = 120000;
  // Attributes that can show, hide or relabel content; others (data-*, most of ARIA) churn without changing what a
  // wait looks for.
  var WATCH_ATTRS = ['class', 'style', 'hidden', 'open', 'disabled', 'value', 'checked', 'selected', 'aria-hidden', 'aria-expanded', 'aria-busy', 'aria-label'];
  var watchState = null;

  function unwatch() {
    var s = watchState;
    if (!s) return;
    watchState = null;
    try { s.mo.disconnect(); } catch (_e) { /* ignore */ }
    clearTimeout(s.timer);
    clearTimeout(s.lease);
  }
  // Records of the agent's own overlay (its host element; its closed shadow root is not observed at all).
  function ownRecord(r) {
    var hosts = [overlayHost(), askState.ring && askState.ring.host, marksState && marksState.host].filter(Boolean);
    if (!hosts.length) return false;
    if (hosts.indexOf(r.target) >= 0) return true;
    var moved = Array.prototype.slice.call(r.addedNodes || []).concat(Array.prototype.slice.call(r.removedNodes || []));
    return moved.length > 0 && moved.every((n) => hosts.indexOf(n) >= 0);
  }
  function notify(s) {
    s.timer = 0;
    s.sent = Date.now();
    try { globalThis.dispatchEvent(new Event(s.event)); } catch (_e) { /* ignore */ }
  }
  function onMutations(records) {
    var s = watchState;
    if (!s || s.timer) return;
    var mine = true;
    for (let i = 0; i < records.length; i++) if (!ownRecord(records[i])) { mine = false; break; }
    if (mine) return;
    var wait = s.sent + WATCH_GAP_MS - Date.now();
    if (wait <= 0) notify(s);
    else s.timer = setTimeout(() => { if (watchState === s) notify(s); }, wait);
  }
  /** watch(leaseMs, event): arm (or extend) the observer for `leaseMs`; watch(0) disarms. -> {ok, armed} */
  function watch(leaseMs, event) {
    try {
      if (!leaseMs) { unwatch(); return { ok: true, armed: false }; }
      if (typeof leaseMs !== 'number' || !(leaseMs > 0) || typeof event !== 'string' || !event || event.length > 200) {
        return fail('bad_args', 'watch takes a lease in ms and an event name.');
      }
      var doc = globalThis.document;
      if (!doc || typeof MutationObserver !== 'function') return fail('unsupported', 'This document cannot be watched.');
      if (watchState && watchState.event !== event) unwatch();
      if (!watchState) {
        const mo = new MutationObserver(onMutations);
        mo.observe(doc, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: WATCH_ATTRS });
        watchState = { mo: mo, event: event, timer: 0, lease: 0, sent: 0 };
      }
      clearTimeout(watchState.lease);
      watchState.lease = setTimeout(unwatch, Math.min(leaseMs, WATCH_MAX_MS));
      return { ok: true, armed: true };
    } catch (e) {
      unwatch();
      return fail('internal', String(e?.message || e));
    }
  }

  // ------------------------------------------------------------------------------------ stored
  // X-ray, "Stored about you": how much the top document's origin keeps in local and session storage, as a count of keys
  // and their size (UTF-16, keys and values), never a key or a value. null where the page cannot use that storage
  // (opaque origins, storage turned off). The host adds the cookies, which it reads from the engine.
  const STORED_MAX_KEYS = 10000;
  const storageSize = (name) => {
    try {
      const st = globalThis[name];
      if (!st) return null;
      const n = st.length;
      let bytes = 0;
      const upto = Math.min(n, STORED_MAX_KEYS);
      for (let i = 0; i < upto; i++) {
        const k = st.key(i);
        if (k == null) continue;
        const v = st.getItem(k);
        bytes += (k.length + (v ? v.length : 0)) * 2;
      }
      return n > upto ? { keys: n, bytes: bytes, partial: true } : { keys: n, bytes: bytes };
    } catch (_e) {
      return null;
    }
  };
  const stored = () => ({ ok: true, local: storageSize('localStorage'), session: storageSize('sessionStorage') });

  // ------------------------------------------------------------------------------------ export
  var api = {
    version: 1,
    snapshot: snapshot,
    frames: frames,
    resolve: resolve,
    rect: rect,
    scrollIntoView: scrollIntoView,
    focus: focus,
    fill: fillFn,
    select: selectFn,
    setChecked: setCheckedFn,
    scriptInput: scriptInput,
    overlay: overlay,
    anchor: anchor,
    marks: marks,
    stored: stored,
    watch: watch,
    metrics: metrics
  };
  try {
    Object.defineProperty(globalThis, '__miniAutomation', { value: Object.freeze(api), writable: false, configurable: false, enumerable: false });
  } catch (_e) {
    globalThis.__miniAutomation = api;
  }
})();
