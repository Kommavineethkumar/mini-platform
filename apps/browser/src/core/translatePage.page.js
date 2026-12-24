// The page side of Translate a page (Labs, `labsTranslate`; docs/design/translate-page.md). It runs in the page itself, so it is
// plain JavaScript with no imports; core/translatePage.ts sends its text and checks every answer.
//
// What it promises the page: a passage is a run of words in one block, with its links and bold words as numbered markers. When its
// translation comes back, the block's own nodes get the new words and are moved only if the order changed. Nothing is ever built
// from the answer but text. The page's own nodes are never removed, so a page that redraws itself (React, Vue) still finds them.
// The original words and order are kept here and put back exactly. Where the page writes over a passage, the page wins.
(function (key, opt) {
  if (window[key]) return true;

  var LETTER = /\p{L}/u, SAID = /[\p{L}\p{N}]/u, WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}]/u;
  // Never read and never changed. Between words they are one marker that stays where the sentence puts it.
  var LEAVE = /^(?:code|pre|kbd|samp|tt|var|svg|math|canvas|video|audio|picture|img|iframe|frame|object|embed|input|textarea|select|option|optgroup|datalist|meter|progress|map)$/;
  var FIELDS = /^(?:svg|math|canvas|video|audio|picture|img|iframe|frame|object|embed|input|textarea|select|datalist|meter|progress|map|br)$/;
  // Not part of a sentence at all: they stay where they are and take no marker.
  var NOTHING = /^(?:script|style|noscript|template|link|meta|title|head|base)$/;
  // How an element that sits in the line with the words is drawn (nothing at all, before it is).
  var INLINE = /^(?:$|none$|contents$|inline|ruby)/;
  var ICONS = /icon|symbol|glyph|awesome|fontello|dashicons/i;
  var MAX_NODES = 40000, MAX_PASSAGES = 6000, MAX_MARKERS = 30, MAX_CHARS = opt.maxChars, MAX_ROOTS = 40;

  var passages = new Map(), nextId = 1;
  var ownerOfText = new WeakMap(), ownersOfBox = new WeakMap();
  /** Per parent: words the page put back over a translation there. They are left alone from then on. */
  var putBack = new WeakMap();
  /** Per original text: how often a translation of it was thrown away by a page redrawing itself. */
  var lost = new Map();
  /** Per parent: its own `lang` and `dir`, and how many passages in it are shown translated. */
  var tongues = new WeakMap();
  var dirty = new Set(), wholePage = true, stirred = true, showing = true, writing = false;
  var roots = new Set(), noTranslate = false, frame = null, peeked = null, peekUsed = false;

  /** Per parent: how often the page changed the words of a passage there. A clock or a ticker is soon left alone. */
  var restless = new WeakMap();
  var removed = false, looks = 0;

  /** The element a node is drawn by, and the way up, through shadow roots. (A link has a `host` of its own: never ask it.) */
  var elOf = function (n) { return n.nodeType === 11 ? n.host : n; };
  var up = function (n) { return n.parentNode || (n.nodeType === 11 ? n.host : null); };
  var bump = function (el) { restless.set(el, (restless.get(el) || 0) + 1); };
  var squash = function (s) { return s.replace(/[ \t\n\r\f]+/g, " "); };
  var styleOf = function (el) { return window.getComputedStyle(el); };

  // ------------------------------------------------------------------ what may be read

  function left(el) {
    var tag = el.localName;
    if (LEAVE.test(tag) || el.getAttribute("translate") === "no" || (el.classList && el.classList.contains("notranslate"))) return true;
    var edit = el.getAttribute("contenteditable");
    if ((edit !== null && edit !== "false") || el.getAttribute("role") === "textbox") return true;
    return false;
  }
  /** An icon font draws a word ("home") or a private character as a picture. */
  function icon(el, style) {
    var t = el.textContent || "";
    if (t.length > 40) return false;
    return ICONS.test((style.fontFamily || "").split(",")[0]) || (/[\uE000-\uF8FF]/.test(t) && !LETTER.test(t));
  }
  /** An element in the line that says nothing: a picture, a field, an icon, something not shown. */
  function mute(n) {
    if (n.nodeType !== 1) return false;
    if (FIELDS.test(n.localName) || !SAID.test(n.textContent || "")) return true;
    var style = styleOf(n);
    return style.display === "none" || icon(n, style);
  }
  function leftAbove(el) {
    for (var n = el, i = 0; n && i < 400; i++) {
      if (n.nodeType === 1 && (left(n) || NOTHING.test(n.localName))) return true;
      n = up(n);
    }
    return false;
  }

  // ------------------------------------------------------------------ passages

  /** One box: the block the run sits in, or an inline element inside it. `kids` are the page's own nodes, in the page's order. */
  function box(el, kids) { return { el: el, kids: kids, texts: [], own: [], moved: false }; }

  /** Write a run as text with markers, and note which node each marker stands for. Null when it is too tangled to put back safely. */
  function read(run, parent, pre) {
    var marks = [], boxes = [], ok = true, words = "";
    var visit = function (el, kids, depth) {
      var b = box(el, kids), out = "";
      boxes.push(b);
      for (var i = 0; i < kids.length && ok; i++) {
        var k = kids[i];
        if (k.nodeType === 3) {
          b.texts.push({ node: k, was: k.data, now: null });
          out += k.data;
          words += k.data;
          continue;
        }
        if (k.nodeType !== 1 || NOTHING.test(k.localName)) continue;
        if (marks.length >= MAX_MARKERS || depth > 10) { ok = false; break; }
        var n = marks.length + 1;
        marks.push({ el: k, box: null });
        // Whatever says nothing, or may not be read, is one marker: the sentence only says where it goes.
        if (mute(k) || left(k) || k.shadowRoot) {
          out += "\u27e6" + n + "/\u27e7";
          continue;
        }
        out += "\u27e6" + n + "\u27e7";
        var inside = Array.prototype.slice.call(k.childNodes);
        marks[n - 1].box = boxes.length;
        out += visit(k, inside, depth + 1) + "\u27e6/" + n + "\u27e7";
      }
      return out;
    };
    var text = visit(parent, run, 0);
    if (!ok || /[\u27e6\u27e7]/.test(words)) return null;
    if (!pre) text = squash(text);
    return { text: text.trim(), lead: /^\s*/.exec(text)[0], tail: /\s*$/.exec(text)[0], marks: marks, boxes: boxes };
  }

  function worth(words) {
    if (!LETTER.test(words)) return false;
    if (/^(?:https?:\/\/|www\.)\S+$/i.test(words) || /^[^\s@]+@[^\s@]+$/.test(words)) return false;
    return WIDE.test(words) || (words.match(/\p{L}/gu) || []).length > 1;
  }

  var blank = function (n) { return n.nodeType === 3 ? !n.data.trim() : n.nodeType !== 1 || NOTHING.test(n.localName); };

  /** `block` is the element the run is in when nothing but words is in it; `alone` when this run is all of them. */
  function addRun(run, parent, block, alone) {
    // A passage that is one link or one bold line is read inside it: fewer markers, fewer mistakes.
    for (var i = 0; i < 12; i++) {
      while (run.length && (blank(run[0]) || mute(run[0]))) run = run.slice(1);
      while (run.length && (blank(run[run.length - 1]) || mute(run[run.length - 1]))) run = run.slice(0, -1);
      if (run.length !== 1 || run[0].nodeType !== 1) break;
      if (left(run[0]) || run[0].shadowRoot) return;
      parent = run[0];
      alone = true;
      run = Array.prototype.slice.call(parent.childNodes);
    }
    if (!run.length || passages.size >= MAX_PASSAGES || (run.length === 1 && run[0].nodeType === 1)) return;
    var style = styleOf(elOf(parent));
    if (style.display === "none" || icon(elOf(parent), style)) return;
    var r = read(run, parent, /^(?:pre|break-spaces)/.test(style.whiteSpace || ""));
    if (!r || !worth(r.text.replace(/\u27e6\/?\d+\/?\u27e7/g, " ").trim())) return;
    // Words the Browser has in hand already: only something new next to them makes a new passage.
    var had = new Set(), fresh = false;
    r.boxes.forEach(function (b) { b.texts.forEach(function (t) { var o = ownerOfText.get(t.node); if (o && passages.has(o.id)) had.add(o); else if (t.was.trim()) fresh = true; }); });
    if (had.size) {
      if (!fresh) return;
      bump(parent);
      had.forEach(drop);
      return addRun(run, parent, block, alone);
    }
    var p = { id: nextId++, parent: parent, block: block, alone: alone, text: r.text, lead: r.lead, tail: r.tail, marks: r.marks, boxes: r.boxes, state: "new", why: "", shown: false, tree: null };
    var back = putBack.get(parent);
    if ((back && back.has(p.text)) || (lost.get(p.text) || 0) > 2 || (restless.get(parent) || 0) > 3) p.state = "left";
    else if (p.text.length > MAX_CHARS) { p.state = "kept"; p.why = "long"; }
    passages.set(p.id, p);
    p.boxes.forEach(function (b) {
      b.texts.forEach(function (t) { ownerOfText.set(t.node, p); });
      var list = ownersOfBox.get(b.el);
      if (list) list.push(p); else ownersOfBox.set(b.el, [p]);
    });
  }

  /** Take a passage back out, with its original words where the page has not written over them. */
  function drop(p) {
    hide(p);
    passages.delete(p.id);
    if (peeked === p) peeked = null;
    p.boxes.forEach(function (b) {
      b.texts.forEach(function (t) { if (ownerOfText.get(t.node) === p) ownerOfText.delete(t.node); });
      var list = ownersOfBox.get(b.el);
      if (list) { var i = list.indexOf(p); if (i >= 0) list.splice(i, 1); }
    });
  }

  /** A row of links with nothing said between them is a menu, not a sentence: each is a passage of its own. */
  function split(run) {
    var says = run.filter(function (n) { return n.nodeType === 1 ? !NOTHING.test(n.localName) && SAID.test(n.textContent || "") : n.nodeType === 3 && SAID.test(n.data); });
    if (says.length < 2 || !says.every(function (n) { return n.nodeType === 1 && /^(?:a|button)$/.test(n.localName); })) return [run];
    return says.map(function (n) { return [n]; });
  }
  /** Walk a block for passages, bounded. Elements that sit in the line with the words join the run; anything else ends it.
   *  `shallow`: only the block's own words, not the blocks inside it. */
  function walk(top, shallow) {
    var budget = { n: MAX_NODES }, inline = new Map();
    var isInline = function (el, depth) {
      var known = inline.get(el);
      if (known !== undefined) return known;
      var d = styleOf(el).display || "", yes = INLINE.test(d);
      // What a web component draws is read in its own root, never as part of the sentence around it.
      if (el.shadowRoot && !left(el)) yes = false;
      if (yes && !left(el) && depth < 12) {
        for (var c = el.firstElementChild, i = 0; yes && c && i < 200; c = c.nextElementSibling, i++) if (!NOTHING.test(c.localName) && !isInline(c, depth + 1)) yes = false;
      }
      inline.set(el, yes);
      return yes;
    };
    var stack = [top];
    while (stack.length && budget.n > 0) {
      var el = stack.pop();
      if (el.shadowRoot) { watch(el.shadowRoot); stack.push(el.shadowRoot); }
      var runs = [], run = [], blocks = [], kids = el.childNodes;
      for (var i = 0; i < kids.length && budget.n-- > 0; i++) {
        var k = kids[i];
        if (k.nodeType === 8) {
          // A framework's marks around a part it may take away whole: words on either side of one are not one sentence.
          if (/^(?:\/?\$[?!]?|\[|\])$/.test(k.data)) { runs.push(run); run = []; } else run.push(k);
          continue;
        }
        if (k.nodeType === 3) { run.push(k); continue; }
        if (k.nodeType !== 1) continue;
        if (NOTHING.test(k.localName)) { run.push(k); continue; }
        if (k.localName === "br") { runs.push(run); run = []; continue; }
        if (isInline(k, 0)) { run.push(k); continue; }
        runs.push(run); run = [];
        if (/^i?frame$/.test(k.localName)) noteFrame(k);
        if (!left(k)) blocks.push(k);
      }
      runs.push(run);
      runs = runs.filter(function (r) { return !r.every(blank); });
      runs = Array.prototype.concat.apply([], runs.map(split));
      var only = el.nodeType === 1 && !blocks.length;
      runs.forEach(function (r) { addRun(r, el, only ? el : null, only && runs.length === 1); });
      if (!shallow) for (var b = blocks.length - 1; b >= 0; b--) stack.push(blocks[b]);
    }
  }
  function noteFrame(f) {
    var r = f.getBoundingClientRect(), area = r.width * r.height;
    if (area > 40000 && (!frame || area > frame.area)) frame = { area: area, src: String(f.src || "").slice(0, 2000) };
  }

  function scan() {
    if (wholePage) {
      wholePage = false;
      dirty.clear();
      var html = document.documentElement, body = document.body;
      var meta = document.querySelector('meta[name="google"][content="notranslate"]');
      noTranslate = !!meta || !html || left(html) || (!!body && left(body));
      if (body && !noTranslate) walk(body);
      return;
    }
    var todo = Array.from(dirty);
    dirty.clear();
    var tops = [];
    todo.forEach(function (n) {
      var el = n.nodeType === 3 ? n.parentNode : n, shallow = el !== n;
      // Out to the block the words sit in.
      for (var i = 0; el && el.nodeType === 1 && i < 12 && el.localName !== "body" && INLINE.test(styleOf(el).display || ""); i++) { el = el.parentNode; shallow = true; }
      if (el && el.isConnected && !leftAbove(el)) tops.push({ el: el, shallow: shallow });
    });
    tops.forEach(function (t, i) {
      if (!tops.some(function (o, j) { return i !== j && !o.shallow && (o.el === t.el ? t.shallow || j < i : o.el.contains(t.el)); })) walk(t.el, t.shallow);
    });
  }

  // ------------------------------------------------------------------ putting words in and taking them out

  /** Read an answer's markers into a tree, or null when one is missing, doubled, crossed, or out of the box it belongs in. */
  function parse(p, answer) {
    var top = [], open = [{ n: 0, kids: top }], seen = {}, count = 0, at = 0, m;
    var mark = /\u27e6(\/?)(\d{1,3})(\/?)\u27e7/g;
    var say = function (s) { if (/[\u27e6\u27e7]/.test(s)) return false; if (s) open[open.length - 1].kids.push(s); return true; };
    while ((m = mark.exec(answer))) {
      if (!say(answer.slice(at, m.index))) return null;
      at = mark.lastIndex;
      var n = +m[2], here = open[open.length - 1];
      if (m[1]) { if (m[3] || here.n !== n) return null; open.pop(); continue; }
      var want = p.marks[n - 1];
      if (!want || seen[n] || !!want.box === !!m[3] || want.el.parentNode !== boxOf(p, here.n).el) return null;
      seen[n] = true;
      count++;
      var node = { n: n, kids: [] };
      here.kids.push(node);
      if (!m[3]) open.push(node);
    }
    if (!say(answer.slice(at)) || open.length !== 1 || count !== p.marks.length) return null;
    return top;
  }
  var boxOf = function (p, n) { return p.boxes[n ? p.marks[n - 1].box : 0]; };

  /** Every node the passage was read from is still where it was, with the page's own words. */
  function intact(p) {
    return p.boxes.every(function (b) {
      return b.kids.every(function (k) { return k.parentNode === b.el; }) && b.texts.every(function (t) { return t.node.data === t.was; });
    });
  }
  /** Put `list` in this order before `end`, moving only what is out of place. */
  function order(el, list, end) {
    for (var i = list.length - 1; i >= 0; i--) {
      if (list[i].nextSibling !== end || list[i].parentNode !== el) el.insertBefore(list[i], end);
      end = list[i];
    }
  }

  function fill(p, b, kids) {
    var said = function (k) { return typeof k === "string"; };
    var els = b.kids.filter(function (k) { return k.nodeType === 1 && p.marks.some(function (m) { return m.el === k; }); });
    var want = kids.filter(function (k) { return !said(k); }).map(function (k) { return p.marks[k.n - 1].el; });
    var set = function (t, s) { t.now = s; if (t.node.data !== s) t.node.data = s; };
    var extra = function (s, before) { var node = document.createTextNode(s); b.own.push({ node: node, now: s }); b.el.insertBefore(node, before); return node; };
    if (els.every(function (e, i) { return e === want[i]; })) {
      // The same order: each stretch of words goes into the page's own text between the same two neighbours.
      var gap = 0, words = els.map(function () { return ""; }).concat("");
      kids.forEach(function (k) { if (said(k)) words[gap] += k; else gap++; });
      var slots = words.map(function () { return []; }), at = 0;
      b.kids.forEach(function (k) {
        if (els[at] === k) { at++; return; }
        b.texts.forEach(function (t) { if (t.node === k) slots[at].push(t); });
      });
      var end = b.kids[b.kids.length - 1];
      words.forEach(function (s, i) {
        if (slots[i].length) slots[i].forEach(function (t, j) { set(t, j ? "" : s); });
        else if (s) extra(s, els[i] || (end ? end.nextSibling : null));
      });
    } else {
      // Another order: the page's own nodes are lined up anew. Words take its text nodes in turn; spare ones stay, empty.
      var last = b.kids[b.kids.length - 1].nextSibling, pool = b.texts.slice(), line = [];
      kids.forEach(function (k) {
        if (!said(k)) { line.push(p.marks[k.n - 1].el); return; }
        var t = pool.shift();
        if (t) { set(t, k); line.push(t.node); } else line.push(extra(k, last));
      });
      pool.forEach(function (t) { set(t, ""); line.push(t.node); });
      b.moved = true;
      order(b.el, line, last);
    }
    kids.forEach(function (k) { if (!said(k) && p.marks[k.n - 1].box) fill(p, boxOf(p, k.n), k.kids); });
  }

  function show(p) {
    if (p.shown || !p.tree) return p.shown;
    // The page has moved on under the original: read it again rather than show a translation of what is gone.
    if (!intact(p)) { drop(p); mark(p.parent); return false; }
    var top = p.tree.slice();
    if (typeof top[0] === "string") top[0] = p.lead + top[0]; else if (p.lead) top.unshift(p.lead);
    if (typeof top[top.length - 1] === "string") top[top.length - 1] += p.tail; else if (p.tail) top.push(p.tail);
    fill(p, p.boxes[0], top);
    p.shown = true;
    if (p.block) speak(p.block);
    return true;
  }
  function hide(p) {
    if (!p.shown) return;
    p.shown = false;
    p.boxes.forEach(function (b) {
      b.own.forEach(function (o) { if (o.node.data === o.now && o.node.parentNode) o.node.parentNode.removeChild(o.node); });
      b.own = [];
      b.texts.forEach(function (t) { if (t.now !== null && t.node.data === t.now && t.now !== t.was) t.node.data = t.was; t.now = null; });
      if (b.moved && b.kids.every(function (k) { return k.parentNode === b.el; })) {
        var tail = null;
        for (var n = b.el.lastChild; n; n = n.previousSibling) if (b.kids.indexOf(n) >= 0) { tail = n.nextSibling; break; }
        order(b.el, b.kids, tail);
      }
      b.moved = false;
    });
    if (p.block) hush(p.block);
  }
  /** The block says which language it is in now, and which way it reads. */
  function speak(el) {
    var t = tongues.get(el);
    if (t) { t.n++; return; }
    t = { n: 1, lang: el.getAttribute("lang"), dir: el.getAttribute("dir"), turned: styleOf(el).direction !== opt.dir };
    tongues.set(el, t);
    el.setAttribute("lang", opt.lang);
    if (t.turned) el.setAttribute("dir", opt.dir);
  }
  function hush(el) {
    var t = tongues.get(el);
    if (!t || --t.n > 0) return;
    tongues.delete(el);
    var put = function (name, was, ours) { if (el.getAttribute(name) !== ours) return; if (was === null) el.removeAttribute(name); else el.setAttribute(name, was); };
    put("lang", t.lang, opt.lang);
    if (t.turned) put("dir", t.dir, opt.dir);
  }

  // ------------------------------------------------------------------ the page changing under it

  var observer = typeof MutationObserver === "function" ? new MutationObserver(function (list) { try { heard(list); } catch (e) { /* the next look scans again */ } }) : null;
  function watch(root) {
    if (!observer || roots.has(root) || roots.size >= MAX_ROOTS) return;
    roots.add(root);
    observer.observe(root, { childList: true, characterData: true, subtree: true });
  }
  /** Change the page without hearing it as the page's own change. */
  function own(fn) {
    if (writing) return fn();
    if (observer) heard(observer.takeRecords());
    writing = true;
    try { return fn(); } finally { writing = false; if (observer) observer.takeRecords(); }
  }
  function mark(node) { stirred = true; if (dirty.size > 300) wholePage = true; else dirty.add(node); }

  function overwritten(p) {
    if (p.shown) {
      var back = putBack.get(p.parent) || new Set();
      if (back.size < 200) back.add(p.text);
      putBack.set(p.parent, back);
    }
    bump(p.parent);
    own(function () { drop(p); });
    mark(p.parent);
  }
  function heard(list) {
    if (writing) return;
    for (var i = 0; i < list.length; i++) {
      var m = list[i], t = m.target, p;
      if (m.type === "characterData") {
        p = ownerOfText.get(t);
        if (!p || !passages.has(p.id)) { mark(t); continue; }
        var slot = null;
        p.boxes.forEach(function (b) { b.texts.forEach(function (x) { if (x.node === t) slot = x; }); });
        if (!slot || t.data === (p.shown ? slot.now : slot.was)) continue;
        // A count in the sentence that moves on: the page's new number stays, the words around it too.
        if (p.shown && !LETTER.test(t.data) && !LETTER.test(slot.was)) continue;
        overwritten(p);
        continue;
      }
      (ownersOfBox.get(t) || []).slice().forEach(function (o) {
        if (passages.has(o.id) && o.boxes.some(function (b) { return b.el === t && b.kids.some(function (k) { return k.parentNode !== t; }); })) overwritten(o);
      });
      if (m.removedNodes.length) removed = true;
      for (var j = 0; j < m.addedNodes.length; j++) if (m.addedNodes[j].nodeType === 1 || m.addedNodes[j].nodeType === 3) mark(m.addedNodes[j]);
    }
  }
  /** Passages whose block has left the page. Their nodes get their own words back, in case the page keeps them to show again. */
  function sweep() {
    passages.forEach(function (p) {
      if (p.parent.isConnected) return;
      if (p.shown) { if (lost.size > 4000) lost.clear(); lost.set(p.text, (lost.get(p.text) || 0) + 1); }
      drop(p);
    });
  }

  // ------------------------------------------------------------------ nearest first

  function rectOf(p) {
    if (p.alone) return p.parent.getBoundingClientRect();
    try {
      var r = document.createRange(), kids = p.boxes[0].kids;
      r.setStartBefore(kids[0]);
      r.setEndAfter(kids[kids.length - 1]);
      var q = r.getBoundingClientRect();
      if (q) return q;
    } catch (e) { /* no ranges here: the block's own place will do */ }
    return elOf(p.parent).getBoundingClientRect();
  }
  function seen(p, r) {
    if (r.width <= 1 || r.height <= 1) return false;
    var s = styleOf(elOf(p.parent));
    return s.visibility !== "hidden" && s.visibility !== "collapse" && s.display !== "none" && s.opacity !== "0";
  }

  /** The passages to translate next: what is in view, then what comes just below, then just above. With `all`, everything. */
  function take(n, chars, ahead, all) {
    if (observer) heard(observer.takeRecords());
    if (wholePage || dirty.size || removed) own(function () { removed = false; sweep(); scan(); });
    var out = [], more = false;
    // Every few looks the places are measured again anyway: a menu that opened moved nothing and scrolled nothing.
    if (showing && (stirred || all || ++looks % 5 === 0)) {
      var h = window.innerHeight || 800, w = window.innerWidth || 1200, near = [];
      passages.forEach(function (p) {
        if (p.state !== "new") return;
        var r = rectOf(p), rank = r.bottom > 0 && r.top < h ? 0 : r.top >= h ? (r.top < h + h * ahead ? 1 : 3) : (r.bottom > -h * 0.25 ? 2 : 3);
        if (rank < 3 && (r.right < -w || r.left > 2 * w)) rank = 3;
        if ((rank === 3 && !all) || !seen(p, r)) return;
        near.push({ p: p, rank: rank, top: r.top, left: r.left });
      });
      near.sort(function (a, b) { return a.rank - b.rank || (a.rank === 2 ? b.top - a.top : a.top - b.top) || a.left - b.left; });
      var used = 0;
      for (var i = 0; i < near.length; i++) {
        var p = near[i].p;
        if (out.length >= n || (out.length && used + p.text.length > chars)) { more = true; break; }
        used += p.text.length;
        p.state = "asked";
        out.push({ id: p.id, text: p.text });
      }
      stirred = more;
    }
    return { items: out, more: more, state: state() };
  }

  function state() {
    var found = 0, done = 0, kept = { number: 0, lost: 0, long: 0 };
    passages.forEach(function (p) { found++; if (p.state === "done") done++; else if (p.state === "kept") kept[p.why]++; });
    return { found: found, done: done, kept: kept, noTranslate: noTranslate, peeked: peekUsed, frame: frame ? frame.src : null };
  }

  // ------------------------------------------------------------------ the original, one gesture away

  var pointer = { x: -1, y: -1 }, by = "pointer", armed = 0, held = false;
  function deep(root, x, y) {
    var el = root.elementFromPoint ? root.elementFromPoint(x, y) : null;
    for (var i = 0; el && el.shadowRoot && i < 10; i++) { var inner = el.shadowRoot.elementFromPoint(x, y); if (!inner || inner === el) break; el = inner; }
    return el;
  }
  function passageAt(el, x, y) {
    for (var i = 0; el && i < 14; i++, el = up(el)) {
      var list = (ownersOfBox.get(el) || []).filter(function (p) { return p.shown || p === peeked; });
      if (list.length === 1 && (list[0].alone || el !== list[0].parent)) return list[0];
      for (var j = 0; j < list.length; j++) {
        if (x === null) return list[j];
        var r = rectOf(list[j]);
        if (x >= r.left - 2 && x <= r.right + 2 && y >= r.top - 2 && y <= r.bottom + 2) return list[j];
      }
    }
    return null;
  }
  function target() {
    if (by === "focus") {
      var a = document.activeElement;
      for (var i = 0; a && a.shadowRoot && a.shadowRoot.activeElement && i < 10; i++) a = a.shadowRoot.activeElement;
      return a && a !== document.body ? passageAt(a, null, null) : null;
    }
    return pointer.x < 0 ? null : passageAt(deep(document, pointer.x, pointer.y), pointer.x, pointer.y);
  }
  function peek(p) {
    if (p === peeked) return;
    var was = peeked;
    own(function () { peeked = null; if (was && passages.has(was.id) && showing) show(was); if (p) { hide(p); peeked = p; peekUsed = true; } });
  }
  function letGo() { clearTimeout(armed); armed = 0; held = false; if (peeked) peek(null); }
  function hold() {
    if (armed || held || !showing) return;
    // A moment's wait: Control is also the start of Copy, Find and other shortcuts.
    armed = setTimeout(function () {
      armed = 0;
      var s = window.getSelection ? window.getSelection() : null;
      if (s && !s.isCollapsed && String(s).trim()) return;
      held = true;
      peek(target());
    }, opt.holdMs);
  }
  var hears = [
    [window, "keydown", function (e) { if (e.key === "Control" && !e.repeat) hold(); else if (e.key !== "Control") letGo(); }],
    [window, "keyup", function (e) { if (e.key === "Control") letGo(); }],
    [window, "blur", letGo],
    [document, "visibilitychange", letGo],
    [window, "focusin", function () { by = "focus"; }],
    [window, "pointermove", function (e) {
      if (e.clientX === pointer.x && e.clientY === pointer.y) return;
      pointer = { x: e.clientX, y: e.clientY };
      by = "pointer";
      // The keyboard may still be in Mini's own bar: the pointer says whether Control is down.
      if (!e.ctrlKey) { if (held || armed) letGo(); return; }
      if (!held) { hold(); return; }
      var p = target();
      if (p) peek(p);
    }],
    [document, "scroll", function () { stirred = true; }],
    [window, "resize", function () { stirred = true; }],
  ];
  hears.forEach(function (l) { l[0].addEventListener(l[1], l[2], { capture: true, passive: true }); });

  // ------------------------------------------------------------------ what the Browser may ask

  var flash = null;
  function unflash() {
    if (!flash) return;
    clearTimeout(flash.timer);
    var el = flash.el;
    if (el.getAttribute("style") === flash.ours) { if (flash.was === null) el.removeAttribute("style"); else el.setAttribute("style", flash.was); }
    else { el.style.outline = ""; el.style.outlineOffset = ""; }
    flash = null;
  }
  function ring(el) {
    unflash();
    var was = el.getAttribute("style"), s = el.style;
    s.outlineStyle = "solid"; s.outlineWidth = "3px"; s.outlineColor = "Highlight"; s.outlineOffset = "3px";
    flash = { el: el, was: was, ours: el.getAttribute("style"), timer: setTimeout(unflash, 2400) };
  }

  var api = {
    take: take,
    /** Put translations in. `bad` came back with damaged markers; `gone` is no longer on the page as it was read. */
    apply: function (items) {
      var out = { done: [], bad: [], gone: [] };
      own(function () {
        items.forEach(function (it) {
          var p = passages.get(it.id);
          if (!p || p.state !== "asked") { out.gone.push(it.id); return; }
          if (it.text === p.text) { p.state = "same"; out.done.push(p.id); return; }
          var tree = parse(p, it.text);
          if (!tree) { out.bad.push(p.id); return; }
          if (!intact(p)) { out.gone.push(p.id); drop(p); mark(p.parent); return; }
          p.tree = tree;
          p.state = "done";
          if (showing) show(p);
          out.done.push(p.id);
        });
      });
      return out;
    },
    /** These stay in their own language: `number` (a number changed) or `lost` (dropped, or its markers came back damaged). */
    keep: function (ids, why) { ids.forEach(function (id) { var p = passages.get(id); if (p && p.state === "asked") { p.state = "kept"; p.why = why === "number" ? "number" : "lost"; } }); return true; },
    /** Not translated after all (stopped, or to be asked again): they are up for the next look. */
    release: function (ids) { ids.forEach(function (id) { var p = passages.get(id); if (p && p.state === "asked") p.state = "new"; }); stirred = true; return true; },
    show: function (on) {
      letGo();
      own(function () { showing = on; passages.forEach(function (p) { if (on) show(p); else hide(p); }); });
      stirred = true;
      return true;
    },
    /** Bring the passage kept in its own language into view and ring it for a moment. */
    kept: function (i) {
      var list = Array.from(passages.values()).filter(function (p) { return p.state === "kept" && p.parent.isConnected; });
      if (!list.length) return { at: 0, of: 0 };
      var at = ((i % list.length) + list.length) % list.length, el = elOf(list[at].parent);
      ring(el);
      if (el.scrollIntoView) el.scrollIntoView({ block: "center" });
      return { at: at + 1, of: list.length };
    },
    /** The page as it was, and nothing of this left in it. */
    clear: function () {
      letGo();
      unflash();
      own(function () { passages.forEach(hide); });
      passages.clear();
      if (observer) observer.disconnect();
      hears.forEach(function (l) { l[0].removeEventListener(l[1], l[2], { capture: true }); });
      delete window[key];
      return true;
    },
  };
  if (document.documentElement) watch(document.documentElement);
  Object.defineProperty(window, key, { value: api, configurable: true, enumerable: false, writable: false });
  return true;
})
