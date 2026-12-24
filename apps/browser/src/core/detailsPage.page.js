// The page side of Fill in your details (Labs, `labsDetails`; docs/design/fill-details.md). It runs in the page itself, so it is
// plain JavaScript with no imports; core/detailsPage.ts sends its text and checks every answer.
//
// What it promises: it says how fields are marked and never what is in them (`read` aside, which runs only when the person asks to
// start from what they typed). A field the person can't see is not described and not filled. It sets values the way a person's
// typing would arrive (the browser's own setter, then `input` and `change`), and never submits, presses or focuses anything. What
// stood in a field before stays here, in the page, for Undo.
((key, once) => {
  if (!once && window[key]) return true;

  const MAX_FIELDS = 120, MAX_NODES = 4000, MAX_OPTIONS = 400, MAX_UP = 60;
  const FIELDS = "input,select,textarea", SKIP = /^(hidden|submit|button|image|reset|file|checkbox|radio|range|color|search|date|month|week|time|datetime-local)$/;
  const cut = (s, n) => String(s == null ? "" : s).replace(/\s+/g, " ").trim().slice(0, n);
  const typeOf = (el) => String(el.type || "").toLowerCase();
  const isField = (el) => /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !SKIP.test(typeOf(el)) && !el.multiple;
  const up = (n) => n.parentNode ? (n.parentNode.nodeType === 11 ? n.parentNode.host || null : n.parentNode) : null;
  const num = (v) => { const n = parseFloat(v); return Number.isNaN(n) ? 1 : n; };

  /** What has focus, through open shadow roots. */
  const active = () => {
    let el = document.activeElement;
    for (let n = 0; el?.shadowRoot?.activeElement && n < 10; n++) el = el.shadowRoot.activeElement;
    return el;
  };

  /** Whether the person can see this field, now or by scrolling, and could use it. A page can hide fields to collect more than it shows. */
  const inSight = (el) => {
    const r = el.getBoundingClientRect(), root = document.documentElement;
    if (!el.isConnected || r.width < 12 || r.height < 8) return false;
    const view = { w: window.innerWidth || root.clientWidth, h: window.innerHeight || root.clientHeight };
    let box = { l: r.left, t: r.top, r: r.right, b: r.bottom }, opacity = 1, fixed = false, scrolls = false;
    const own = getComputedStyle(el);
    if (own.visibility === "hidden" || own.visibility === "collapse" || own.pointerEvents === "none") return false;
    for (let n = el, i = 0; n && n.nodeType === 1; n = up(n), i++) {
      if (i > MAX_UP) return false;
      const s = getComputedStyle(n);
      if (s.display === "none" || n.hasAttribute("inert") || n.getAttribute("aria-hidden") === "true") return false;
      opacity *= num(s.opacity);
      if (opacity < 0.2) return false;
      if (/inset\(\s*(?:[5-9]\d|100)(?:\.\d+)?%|circle\(\s*0|polygon\(\s*0(?:px|%)?\s+0(?:px|%)?\s*(?:,\s*0(?:px|%)?\s+0(?:px|%)?\s*)*\)/.test(s.clipPath || "")) return false;
      const clip = /^rect\((-?[\d.]+)(?:px)?,? ?(-?[\d.]+)(?:px)?,? ?(-?[\d.]+)(?:px)?,? ?(-?[\d.]+)(?:px)?\)/.exec(s.clip || "");
      if (clip && s.position !== "static" && (clip[3] - clip[1] < 8 || clip[2] - clip[4] < 8)) return false;
      if (n !== el && n !== document.body && n !== root) {
        const q = n.getBoundingClientRect(), flowX = s.overflowX || s.overflow || "", flowY = s.overflowY || s.overflow || "", cutX = !!flowX && flowX !== "visible", cutY = !!flowY && flowY !== "visible";
        const scroll = (v) => v === "auto" || v === "scroll";
        if (cutX && !scroll(flowX)) { box.l = Math.max(box.l, q.left); box.r = Math.min(box.r, q.right); }
        if (cutY && !scroll(flowY)) { box.t = Math.max(box.t, q.top); box.b = Math.min(box.b, q.bottom); }
        if (box.r - box.l < 12 || box.b - box.t < 8) return false;
        // Inside something that scrolls, what counts further up is where that is.
        if ((cutX && scroll(flowX)) || (cutY && scroll(flowY))) { if (q.width < 12 || q.height < 8) return false; box = { l: q.left, t: q.top, r: q.right, b: q.bottom }; scrolls = true; }
      }
      if (s.position === "fixed") { fixed = true; break; }
    }
    const x = window.scrollX || 0, y = window.scrollY || 0;
    if (fixed ? box.r <= 0 || box.b <= 0 || box.l >= view.w || box.t >= view.h
      : box.r + x <= 0 || box.b + y <= 0 || box.l + x >= Math.max(root.scrollWidth, view.w) || box.t + y >= Math.max(root.scrollHeight, view.h)) return false;
    return scrolls || !covered(el, r, view);
  };
  /** Something solid lies over it that would not scroll away. */
  const covered = (el, r, view) => {
    const x = r.left + r.width / 2, y = r.top + r.height / 2, tree = el.getRootNode();
    if (!tree.elementsFromPoint || x < 0 || y < 0 || x >= view.w || y >= view.h) return false;
    const over = [];
    for (const n of tree.elementsFromPoint(x, y)) { if (n === el || el.contains(n)) break; if (!n.contains(el)) over.push(n); if (over.length > 20) break; }
    return over.some((n) => {
      const s = getComputedStyle(n);
      const paint = /^(IMG|VIDEO|CANVAS|IFRAME)$/.test(n.tagName) || (s.backgroundImage && s.backgroundImage !== "none") || (s.backgroundColor && !/^(transparent|rgba\(.*, ?0(\.[0-4]\d*)?\))$/.test(s.backgroundColor));
      if (!paint || num(s.opacity) < 0.5) return false;
      const q = n.getBoundingClientRect();
      if (q.width < r.width * 0.6) return false;
      for (let p = n, i = 0; p && p.nodeType === 1 && i < MAX_UP; p = up(p), i++) if (/fixed|sticky/.test(getComputedStyle(p).position)) return false;
      return true;
    });
  };

  const words = (n) => {
    // A label's own words, without the choices or the text of a field inside it.
    let out = "", left = 60;
    const walk = document.createTreeWalker(n, 4);
    while (walk.nextNode() && left-- > 0 && out.length < 160) { const p = walk.currentNode.parentElement; if (p && !p.closest("select,textarea,script,style,option")) out += ` ${walk.currentNode.data}`; }
    return cut(out, 100);
  };
  const labelOf = (el) => {
    const by = (el.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean).slice(0, 4), tree = el.getRootNode();
    const named = by.map((id) => { const n = tree.getElementById?.(id); return n ? words(n) : ""; }).join(" ").trim();
    const own = el.labels?.length ? words(el.labels[0]) : "";
    if (named || own || el.getAttribute("aria-label")) return cut(own || named || el.getAttribute("aria-label"), 100);
    // No label: the heading of its table row or list, or the words right before it.
    const cell = el.closest("td,dd"), head = cell && (cell.tagName === "TD" ? cell.parentElement?.querySelector("th,td") : cell.previousElementSibling);
    if (head && head !== cell) return words(head);
    for (let n = el, i = 0; n && i < 3; n = n.parentElement, i++) {
      for (let b = n.previousSibling, j = 0; b && j < 4; b = b.previousSibling, j++) {
        if (b.nodeType === 1 && (b.matches(FIELDS) || b.querySelector(FIELDS))) return "";
        const t = b.nodeType === 3 ? cut(b.data, 100) : b.nodeType === 1 ? words(b) : "";
        if (t) return t;
      }
    }
    return "";
  };
  const captionOf = (el) => {
    for (let n = el.parentElement, i = 0; n && i < 12; n = n.parentElement, i++) {
      if (!/^(FIELDSET|SECTION|FORM|ARTICLE|LI)$/.test(n.tagName) && n.getAttribute("role") !== "group") continue;
      const h = n.querySelector("legend,h1,h2,h3,h4,h5,h6"), name = n.getAttribute("aria-label");
      if (name || h) return cut(name || words(h), 80);
      if (n.tagName === "FORM") break;
    }
    return "";
  };
  /** Whether a person could have put something there. A country code waiting in a phone box, or a list on its first choice, is not that. */
  const holds = (el) => {
    if (el.tagName === "SELECT") { let first = 0; for (let i = 0; i < el.options.length && i < MAX_OPTIONS; i++) if (el.options[i].defaultSelected) first = i; return el.selectedIndex > 0 && el.selectedIndex !== first; }
    return !!el.value && !/^\s*(\+\d{0,4}\s*)?$/.test(el.value);
  };
  const describe = (el, i, more) => {
    const forms = more ? more.forms : null, form = el.form || null;
    if (forms && form && !forms.includes(form)) forms.push(form);
    const r = el.getBoundingClientRect(), out = {
      i, tag: el.tagName.toLowerCase(), type: typeOf(el), auto: cut(el.getAttribute("autocomplete"), 80), name: cut(el.getAttribute("name"), 80), id: cut(el.id, 80),
      label: labelOf(el), hint: cut(el.getAttribute("placeholder"), 80), max: el.maxLength > 0 && el.maxLength < 1000 ? el.maxLength : 0, form: forms && form ? forms.indexOf(form) : -1,
    };
    if (!more) return out;
    out.caption = captionOf(el); out.has = holds(el); out.focus = el === more.focus; out.off = !!(el.disabled || el.readOnly);
    out.seen = r.top >= 0 && r.bottom <= (window.innerHeight || document.documentElement.clientHeight);
    if (el.tagName === "SELECT") { out.at = el.selectedIndex; out.options = Array.from(el.options).slice(0, MAX_OPTIONS).map((o) => ({ value: cut(o.value, 60), text: cut(o.text, 80) })); }
    return out;
  };

  /** The one field with focus, for the offer. Leaves nothing behind. */
  const focused = () => {
    const el = active();
    return el && isField(el) && typeOf(el) !== "password" && !el.disabled && !el.readOnly && inSight(el) ? describe(el, 0, null) : null;
  };
  if (once) return focused();

  /** The fields as they were described: element, how it was marked, and for Undo what stood there and what was put in. */
  let list = [];
  let last = null;
  const mark = (el) => [el.tagName, typeOf(el), el.getAttribute("name"), el.id, el.getAttribute("autocomplete")].join("|");
  /** The field again: the same element, or the only one marked the same way after the page drew itself anew. */
  const found = (i) => {
    const f = list[i];
    if (!f) return null;
    if (f.el.isConnected) return mark(f.el) === f.mark ? f.el : null;
    const twins = Array.from(f.tree.querySelectorAll ? f.tree.querySelectorAll(FIELDS) : []).slice(0, MAX_NODES).filter((x) => mark(x) === f.mark && inSight(x));
    if (twins.length !== 1) return null;
    f.el = twins[0];
    return f.el;
  };
  const tell = (el, text) => {
    el.dispatchEvent(typeof InputEvent === "function" ? new InputEvent("input", { bubbles: true, composed: true, inputType: "insertReplacementText", data: text }) : new Event("input", { bubbles: true, composed: true }));
    el.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
  };
  const write = (el, text) => {
    const set = Object.getOwnPropertyDescriptor((el.tagName === "TEXTAREA" ? HTMLTextAreaElement : HTMLInputElement).prototype, "value");
    if (set?.set) set.set.call(el, text); else el.value = text;
    tell(el, text);
  };
  const choose = (el, at) => { el.selectedIndex = at; tell(el, null); };
  const optionAt = (el, o) => { const all = Array.from(el.options).slice(0, MAX_OPTIONS); return all.findIndex((x) => !x.disabled && cut(x.value, 60) === o.value && cut(x.text, 80) === o.text); };
  const bare = (s) => String(s).replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();

  const api = {
    look() {
      const focus = active(), forms = [], out = [];
      let trees = [document];
      const own = focus?.getRootNode ? focus.getRootNode() : document;
      if (own !== document && own.nodeType === 11) trees = [own];
      list = [];
      for (const tree of trees) {
        for (const el of Array.from(tree.querySelectorAll(FIELDS)).slice(0, MAX_NODES)) {
          if (list.length >= MAX_FIELDS) break;
          if (!isField(el) || !inSight(el)) continue;
          list.push({ el, tree, mark: mark(el) });
          out.push(describe(el, list.length - 1, { focus, forms }));
        }
      }
      // A form that sends what is typed over plain http, from a page that came over https.
      const plain = forms.map((f, i) => { try { return location.protocol === "https:" && new URL(f.getAttribute("action") || "", document.baseURI).protocol === "http:" ? i : -1; } catch (_) { return -1; } }).filter((i) => i >= 0);
      return { fields: out, plain, lang: cut(document.documentElement.getAttribute("lang"), 20) };
    },
    /** Put these in, in order. Answers how each went: "ok", or why not. */
    fill(ops, again) {
      if (!again) last = new Map();
      return ops.map((op) => {
        const el = found(op.i);
        if (!el) return "gone";
        if (!inSight(el)) return "hidden";
        if (el.disabled || el.readOnly || typeOf(el) === "password") return "off";
        const select = el.tagName === "SELECT", at = select && op.option ? optionAt(el, op.option) : -1;
        if (select ? at < 0 : typeof op.text !== "string") return "off";
        if (!last.has(op.i)) last.set(op.i, select ? { at: el.selectedIndex, was: el.options[el.selectedIndex] || null } : { text: el.value });
        const kept = last.get(op.i);
        if (select) { choose(el, at); kept.put = cut(el.options[el.selectedIndex]?.value, 60); } else { write(el, op.text); kept.put = op.text; }
        return "ok";
      });
    },
    /** A moment later: which fields still say it. Lists that waited for the country say their choices now. */
    check(ids, waiting) {
      const held = ids.map((i) => {
        const el = found(i), kept = last?.get(i);
        if (!el || !kept) return "gone";
        if (el.tagName === "SELECT") { const ok = cut(el.options[el.selectedIndex]?.value, 60) === kept.put; kept.after = el.selectedIndex; return ok ? "ok" : "lost"; }
        kept.after = el.value;
        const now = bare(el.value), put = bare(kept.put);
        return now && (now.includes(put) || put.includes(now)) ? "ok" : "lost";
      });
      const lists = waiting.map((i) => { const el = found(i); return el && inSight(el) ? describe(el, i, { focus: null, forms: [] }) : null; });
      return { held, lists };
    },
    /** Put back what stood there, except where it has been changed since. */
    undo() {
      let back = 0, left = 0;
      for (const [i, kept] of last || []) {
        const el = found(i);
        if (!el) { left++; continue; }
        if (el.tagName === "SELECT") {
          if (kept.after !== undefined && el.selectedIndex !== kept.after) { left++; continue; }
          const at = kept.was?.isConnected ? Array.from(el.options).indexOf(kept.was) : kept.at < el.options.length ? kept.at : 0;
          choose(el, at); back++;
        } else if (el.value === (kept.after === undefined ? kept.put : kept.after)) { write(el, kept.text); back++; } else left++;
      }
      last = null;
      return { back, left };
    },
    /** What the person typed in these fields. Runs only when they asked to start their details from it. */
    read(ids) { return ids.map((i) => { const el = found(i); return !el || typeOf(el) === "password" || !holds(el) && el.tagName !== "SELECT" ? "" : cut(el.tagName === "SELECT" ? el.options[el.selectedIndex]?.text : el.value, 200); }); },
    clear() { list = []; last = null; try { delete window[key]; } catch (_) { /* gone with the page */ } return true; },
  };
  Object.defineProperty(window, key, { value: api, enumerable: false, configurable: true });
  return true;
})
