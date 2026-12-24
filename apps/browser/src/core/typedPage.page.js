// The page side of Keep what you type (Labs, `labsTyped`; docs/design/typed.md). It runs in the page itself, so it is plain
// JavaScript with no imports; core/typedPage.ts sends its text and checks every answer.
//
// What it promises: a box counts only while the person types in it (events the browser itself vouches for, never a script's), and only
// after `MIN` characters of theirs. It first says how a box is marked, without the words; the words leave the page only for a box the
// Browser said yes to. Nothing is kept in the page or in the site's storage. It writes into a box only when the person pressed Put it back.
((key, doc, MIN, MAX) => {
  if (window[key]) return true;

  const MAX_BOXES = 30, MAX_PEERS = 40, MAX_FIND = 40, MAX_NODES = 20000, MAX_LINES = 5000, PRESS_MS = 4000, REST_MS = 250, SENT_MS = 15000;
  const TEXTBOX = "textarea,input,[contenteditable]", OFF = /^(false|inherit)$/i;
  const cut = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);
  const now = () => performance.now();
  const up = (n) => n.parentNode ? (n.parentNode.nodeType === 11 ? n.parentNode.host || null : n.parentNode) : null;
  const typeOf = (el) => String(el.type || "").toLowerCase();
  const editable = (el) => !!el.getAttribute && el.getAttribute("contenteditable") !== null && !OFF.test(el.getAttribute("contenteditable"));

  /** The larger text box something is in: a text area, a one-line text field, or the whole of a rich text editor. */
  const boxOf = (t) => {
    if (t?.nodeType !== 1) return null;
    if (t.tagName === "TEXTAREA") return t;
    if (t.tagName === "INPUT") return typeOf(t) === "text" ? t : null;
    let host = null;
    for (let n = t, i = 0; n && n.nodeType === 1 && i < 200; n = up(n), i++) if (editable(n)) host = n;
    return host;
  };
  const kindOf = (el) => el.tagName === "TEXTAREA" ? "textarea" : el.tagName === "INPUT" ? "input" : "rich";

  /** A rich editor's words, line by line. Its own markup is never read or kept. */
  const BLOCK = /^(P|DIV|LI|UL|OL|H[1-6]|BLOCKQUOTE|PRE|SECTION|ARTICLE|TABLE|TR|FIGURE|HR)$/;
  const richText = (host) => {
    const lines = [""], keepsBreaks = /^(pre|break)/.test(getComputedStyle(host).whiteSpace || "");
    let fresh = true, left = MAX_NODES, size = 0;
    const line = () => { if (lines.length < MAX_LINES) lines.push(""); fresh = true; };
    const walk = (n, deep) => {
      for (let c = n.firstChild; c && left-- > 0 && size <= MAX && deep < 100; c = c.nextSibling) {
        if (c.nodeType === 3) {
          const parts = keepsBreaks ? c.data.split("\n") : [c.data.replace(/\s+/g, " ")];
          parts.forEach((s, i) => {
            if (i) line();
            let t = s.replace(/[\u200b\u2060\ufeff]/g, "");
            if (fresh && !keepsBreaks) t = t.replace(/^ /, "");
            // Space between two blocks in the page's source is not a line of its own.
            if (!t) return;
            lines[lines.length - 1] += t; size += t.length; fresh = false;
          });
        } else if (c.nodeType === 1) {
          if (c.tagName === "BR") line();
          else if (!/^(SCRIPT|STYLE|TEMPLATE)$/.test(c.tagName) && c.getAttribute("aria-hidden") !== "true" && !c.hasAttribute("data-slate-placeholder")) {
            const block = BLOCK.test(c.tagName);
            if (block && !fresh) line();
            walk(c, deep + 1);
            if (block && !fresh) line();
          }
        }
      }
    };
    walk(host, 0);
    return lines.join("\n").replace(/\u00a0/g, " ").replace(/\s+$/, "");
  };
  const wordsIn = (el) => (kindOf(el) === "rich" ? richText(el) : String(el.value || ""));

  const FIELDS = "input,select,textarea";
  const words = (n) => {
    let out = "", left = 60;
    const walk = document.createTreeWalker(n, 4);
    while (walk.nextNode() && left-- > 0 && out.length < 160) { const p = walk.currentNode.parentElement; if (p && !p.closest("select,textarea,script,style,option,[contenteditable]")) out += ` ${walk.currentNode.data}`; }
    return cut(out, 100);
  };
  const labelOf = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean).slice(0, 4), tree = el.getRootNode();
    const named = by.map((id) => { const n = tree.getElementById?.(id); return n ? words(n) : ""; }).join(" ").trim();
    const own = el.labels?.length ? words(el.labels[0]) : "";
    if (own || named || el.getAttribute("aria-label")) return cut(own || named || el.getAttribute("aria-label"), 100);
    // No label: the words right before it.
    for (let n = el, i = 0; n && i < 3; n = n.parentElement, i++) {
      for (let b = n.previousSibling, j = 0; b && j < 4; b = b.previousSibling, j++) {
        if (b.nodeType === 1 && (b.matches(`${FIELDS},[contenteditable],[role=toolbar]`) || b.querySelector(`${FIELDS},[contenteditable],[role=toolbar],button`))) return "";
        const t = b.nodeType === 3 ? cut(b.data, 100) : b.nodeType === 1 ? words(b) : "";
        if (t) return t;
      }
    }
    return "";
  };
  const marks = (el) => ({
    type: typeOf(el), auto: cut(el.getAttribute("autocomplete"), 80), name: cut(el.getAttribute("name"), 80), id: cut(el.id, 80), label: labelOf(el),
    hint: cut(el.getAttribute("placeholder") || el.getAttribute("aria-placeholder") || el.getAttribute("data-placeholder"), 80),
  });
  const formOf = (el) => el.form || el.closest("form");
  const drawn = (el) => { const r = el.getBoundingClientRect(); return el.isConnected && r.width >= 12 && r.height >= 8; };
  /** Everything else that belongs to the same form (or, where there is none, that is in no form either): a password or a card there rules the box out. */
  const peersOf = (el) => {
    const form = formOf(el), tree = form || el.getRootNode(), out = [];
    for (const p of Array.from(tree.querySelectorAll("input,select,iframe")).slice(0, 400)) {
      if (out.length >= MAX_PEERS) break;
      if (p === el || (!form && formOf(p)) || ((!form || p.tagName === "IFRAME") && !drawn(p))) continue;
      if (p.tagName === "IFRAME") { let host = ""; try { host = new URL(p.src, document.baseURI).hostname; } catch (_) { /* no address */ } out.push({ type: "frame", auto: "", name: cut(p.name, 80), id: cut(host, 80), label: cut(p.title, 80), hint: "" }); continue; }
      if (/^(submit|button|image|reset|checkbox|radio|range|color)$/.test(typeOf(p))) continue;
      out.push(marks(p));
    }
    return out;
  };
  const describe = (el, peers) => {
    const s = getComputedStyle(el), masked = s.webkitTextSecurity || s.getPropertyValue?.("-webkit-text-security") || "";
    const same = Array.from(el.getRootNode().querySelectorAll(kindOf(el) === "rich" ? "[contenteditable]" : el.tagName)).slice(0, 400).filter((x) => boxOf(x) === x);
    return { tag: kindOf(el), ...marks(el), mode: cut(el.getAttribute("inputmode"), 20), role: cut(el.getAttribute("role"), 20), masked: !!masked && masked !== "none", nth: same.indexOf(el), ...(peers ? { peers: peersOf(el), href: String(location.href).slice(0, 4000) } : {}) };
  };

  /** The boxes the person typed in: what they typed (`text`), how much of it (`typed`), and how it ended. */
  let recs = [], count = 0, press = { at: -1e9, form: null };
  const recOf = (el) => recs.find((r) => r.el === el && !r.end);
  const markOf = (el) => [el.tagName, el.getAttribute("name"), /\d{2,}|^:/.test(el.id) ? "" : el.id, el.getAttribute("aria-label"), el.getAttribute("role")].join("|");
  const start = (el) => {
    const mark = markOf(el);
    // An editor that draws itself anew: the same box, another element.
    const twin = recs.find((r) => !r.end && !r.el.isConnected && r.mark === mark);
    if (twin) { twin.el = el; return twin; }
    if (recs.length >= MAX_BOXES) recs.splice(Math.max(0, recs.findIndex((r) => r.typed < MIN)), 1);
    const text = wordsIn(el), r = { n: ++count, el, mark, form: formOf(el), now: text, text, len: text.length, typed: 0, end: "", news: false, sent: -1e9, erased: false, d: null, said: "", sig: 0 };
    recs.push(r);
    return r;
  };
  const about = (r) => {
    if (r.el.isConnected) { const d = describe(r.el, true), said = JSON.stringify(d); if (said !== r.said) { r.said = said; r.d = d; r.sig++; } }
    return r.d;
  };
  const finish = (r, how) => { if (r.typed >= MIN) { r.end = how; r.news = true; } else recs = recs.filter((x) => x !== r); };
  const bare = (s) => s.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

  /** Before a press of a key changes the box: what stands there now is not the person's doing. */
  const before = (el) => {
    const r = recOf(el) || start(el);
    if (r.wait) return r;
    const text = wordsIn(el);
    if (text !== r.now) {
      settle();
      if (r.end) return start(el);
      // The page put something else there: another draft, another chat. What the person typed before stays as it was.
      if (r.typed >= MIN && !bare(text).includes(bare(r.text).slice(0, 40))) { finish(r, "gone"); return start(el); }
      r.len = text.length; r.now = text;
    }
    return r;
  };
  /** After it: what the person added is theirs, and the whole box is what is kept. */
  const after = (r) => {
    clearTimeout(r.wait); r.wait = 0;
    if (r.end) return;
    // The editor drew itself anew because of this very key.
    if (!r.el.isConnected) { const again = find(r.mark); if (!again) return; r.el = again; }
    const text = wordsIn(r.el);
    if (text === r.now) return;
    // Taken away all at once, but not by the person's own deleting: `settle` finds out what became of it.
    if (text.trim().length < 5 && r.text.length >= MIN && !r.erased) return;
    if (text.trim().length < 5 && r.typed >= MIN && r.text.length >= MIN) { finish(r, "cleared"); return; }
    r.typed += Math.max(0, text.length - r.len);
    r.len = text.length; r.now = text;
    // Taken back to a few words: what is kept stays the last that was worth keeping.
    if (text.length < MIN && r.text.length >= MIN) return;
    r.text = text; r.news = true;
    if (r.typed >= MIN && !r.d) about(r);
  };
  const soon = (r) => { if (kindOf(r.el) !== "rich") after(r); else r.wait ||= setTimeout(() => after(r), REST_MS); };

  let mine = false;
  const target = (e) => { const t = e.composedPath ? e.composedPath()[0] : e.target; return boxOf(t && t.nodeType === 3 ? t.parentElement : t); };
  const on = (type, fn) => window.addEventListener(type, (e) => { if (e.isTrusted && !mine && api) { try { fn(e); } catch (_) { /* the page is not ours: leave it alone */ } } }, true);
  const typing = (e) => {
    const el = target(e);
    if (!el || el.readOnly || el.disabled) return;
    const r = before(el), type = String(e.inputType || "");
    if (e.type !== "keydown") r.erased = /^delete/.test(type);
    else if (/^(Backspace|Delete)$/.test(e.key) || ((e.metaKey || e.ctrlKey) && /^x$/i.test(e.key))) r.erased = true;
    else if (e.key.length === 1) r.erased = false;
    if (e.type === "keydown" && e.key === "Enter" && !e.shiftKey && !e.isComposing) press = { at: now(), form: formOf(el) };
    // Editors that write the page themselves send no `input`, so a key is followed up too.
    if (kindOf(el) === "rich") soon(r);
  };
  on("keydown", typing); on("beforeinput", typing); on("paste", typing); on("compositionstart", typing);
  on("input", (e) => {
    const el = target(e);
    if (!el) return;
    let r = recOf(el);
    // Nothing was heard before it (a drop, dictation): only what the event names is the person's.
    if (!r) { r = start(el); r.len = Math.max(0, r.len - String(e.data || "").length); r.now = ""; }
    if (/^delete/.test(String(e.inputType || ""))) r.erased = true;
    soon(r);
  });
  on("click", (e) => {
    const t = e.composedPath ? e.composedPath()[0] : e.target, b = t?.closest?.("button,input[type=submit],input[type=image],input[type=button],[role=button]");
    if (b) press = { at: now(), form: b.form || b.closest("form") };
  });
  // Sent: the form went off by itself, or the page took it over to send it its own way. The Browser sees which when the page moves on.
  on("submit", (e) => { for (const r of recs) if (!r.end && r.el.isConnected && formOf(r.el) === e.target) { r.sent = now(); r.news = true; } });

  /** What became of each box since: emptied by the page, sent, gone from it. */
  const settle = () => {
    for (const r of [...recs]) {
      if (r.end) continue;
      if (r.wait) after(r);
      if (r.end || r.text.length < MIN) continue;
      const t = now(), pressed = t - press.at < PRESS_MS && (!press.form || press.form === r.form), sent = t - r.sent < SENT_MS;
      if (r.el.isConnected) { r.form = formOf(r.el); r.away = undefined; if (wordsIn(r.el).trim().length < 5) finish(r, sent || pressed ? "sent" : "lost"); continue; }
      const again = find(r.mark);
      if (again) { r.el = again; r.away = undefined; if (wordsIn(again).trim().length < 5) finish(r, sent || pressed ? "sent" : "lost"); continue; }
      if (r.away === undefined) { r.away = t; continue; } // An editor may be between two drawings.
      finish(r, sent ? "sent" : pressed ? "closed" : "gone");
    }
  };

  /** Every text box a person could type in now, through open shadow roots. */
  const all = () => {
    const out = [], trees = [document];
    for (let i = 0; i < trees.length && i < 60; i++) {
      for (const el of Array.from(trees[i].querySelectorAll(TEXTBOX)).slice(0, 2000)) if (boxOf(el) === el && !el.readOnly && !el.disabled) out.push(el);
      let left = 6000;
      const walk = document.createTreeWalker(trees[i], 1);
      while (walk.nextNode() && left-- > 0) if (walk.currentNode.shadowRoot) trees.push(walk.currentNode.shadowRoot);
    }
    return out;
  };
  const find = (mark) => { const same = all().filter((el) => markOf(el) === mark && drawn(el)); return same.length === 1 ? same[0] : null; };
  let found = [];

  /** Whether the page shows these words already, outside its boxes: they arrived. The words are not told, only a number made of their beginning. */
  const shows = (sums, size) => {
    const want = new Set(sums), hit = new Set();
    let h = 0, pow = 1, left = 400000;
    for (let i = 1; i < size; i++) pow = Math.imul(pow, 31);
    const ring = [], walk = document.createTreeWalker(document.body, 4);
    while (walk.nextNode() && left > 0 && hit.size < want.size) {
      const p = walk.currentNode.parentElement;
      if (!p || p.closest("script,style,textarea,noscript,template,[contenteditable]")) continue;
      const s = bare(walk.currentNode.data);
      left -= s.length + 1;
      for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        ring.push(c);
        if (ring.length > size) h = (h - Math.imul(ring.shift(), pow)) | 0;
        h = (Math.imul(h, 31) + c) | 0;
        if (ring.length === size && want.has(h)) hit.add(h);
      }
    }
    return [...hit];
  };

  const caretToEnd = (el) => { const s = el.ownerDocument.getSelection(), r = document.createRange(); r.selectNodeContents(el); return (whole) => { if (!whole) r.collapse(false); s.removeAllRanges(); s.addRange(r); }; };
  const holds = (el, text) => bare(wordsIn(el)).includes(bare(text));

  let api = {
    /**
     * What is new since the last time. `told`: what the Browser said of each box, by its number and the way it was marked. Only a box
     * with a yes says its words.
     */
    tick(told) {
      settle();
      const out = [];
      for (const r of [...recs]) {
        if (!r.news || r.text.length < MIN || (r.typed < MIN && !r.end)) continue;
        const d = about(r), said = told.find((x) => x[0] === r.n && x[1] === r.sig), b = { n: r.n, sig: r.sig, end: r.end, sent: now() - r.sent < SENT_MS };
        if (!d) { recs = recs.filter((x) => x !== r); continue; }
        if (!said) { out.push({ ...b, marks: d }); continue; }
        if (said[2]) out.push({ ...b, text: r.text.slice(0, MAX), long: r.text.length > MAX });
        r.news = false;
        if (r.end) recs = recs.filter((x) => x !== r);
      }
      return { doc, href: String(location.href).slice(0, 4000), boxes: out };
    },
    /** The boxes on the page now, how they are marked and how much is in each. Never the words. */
    boxes(sums, size) {
      found = all().filter(drawn).slice(0, MAX_FIND);
      return { doc, boxes: found.map((el, i) => { const { masked, ...m } = describe(el, false); return { ...m, i, len: wordsIn(el).trim().length }; }), shown: sums.length ? shows(sums, size) : [] };
    },
    /** Put the words back where they were. The person pressed for it. `way`: how to tell a rich text editor. */
    put(i, text, way) {
      const el = found[i];
      if (!el?.isConnected || el.readOnly || el.disabled) return { went: "gone" };
      const kind = kindOf(el), there = wordsIn(el), over = !there.trim() || bare(text).includes(bare(there));
      if (kind === "input" && !over) return { went: "busy" };
      if (holds(el, text) && bare(there).length >= bare(text).length) return { went: "ok" };
      mine = true;
      try {
        el.scrollIntoView?.({ block: "center" });
        el.focus({ preventScroll: true });
        if (kind !== "rich") {
          const value = over ? text : `${there.replace(/\s+$/, "")}\n\n${text}`, set = Object.getOwnPropertyDescriptor((kind === "textarea" ? HTMLTextAreaElement : HTMLInputElement).prototype, "value");
          if (set?.set) set.set.call(el, value); else el.value = value;
          el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText", data: text }) : new Event("input", { bubbles: true, composed: true }));
          el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
          el.setSelectionRange?.(value.length, value.length);
        } else {
          // Where the box holds the beginning already, only the rest goes in, so what is there keeps its look.
          const rest = there.trim() && text.startsWith(there) ? text.slice(there.length) : "", select = caretToEnd(el), whole = over && !rest, more = rest || text;
          select(whole);
          let took = false;
          if (way === "paste" && typeof DataTransfer === "function" && typeof ClipboardEvent === "function") {
            // As a paste of plain words: editors that keep their own copy of what they hold take it that way.
            const data = new DataTransfer();
            data.setData("text/plain", more);
            took = !el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
          }
          if (!took) {
            select(whole);
            const lines = more.split("\n").slice(0, MAX_LINES);
            if (!over) document.execCommand("insertParagraph");
            lines.forEach((s, n) => { if (n) document.execCommand("insertParagraph"); if (s) document.execCommand("insertText", false, s); });
          }
        }
      } finally { mine = false; }
      return { went: "ok" };
    },
    /** A moment later: whether the page kept them. */
    kept(i, text) { const el = found[i]; if (!el) return { went: "gone" }; const ok = holds(el, text); return { went: ok ? "ok" : "lost", n: ok ? follow(el, text) : 0 }; },
    /** The switch went off: let go of everything. */
    stop() { recs = []; found = []; try { delete window[key]; } catch (_) { /* gone with the page */ } api = null; return true; },
  };
  /** From here on the box is the person's again, and what they add is kept with it. */
  const follow = (el, text) => { recs = recs.filter((r) => r.el !== el); const r = start(el); r.typed = MIN + text.length; about(r); return r.n; };
  Object.defineProperty(window, key, { value: api, enumerable: false, configurable: true });
  return true;
})
