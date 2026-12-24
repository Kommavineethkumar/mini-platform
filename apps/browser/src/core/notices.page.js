// The page side of Say no to cookie notices (Labs, `labsNotices`; docs/design/cookie-notices.md). It runs in the page itself, so it is
// plain JavaScript with no imports; core/notices.ts sends its text and checks every answer.
//
// What it promises the page: it presses the site's own buttons and nothing else. No element is removed, hidden or changed, and no
// switch is ever turned on. What it promises the person: only a button whose whole label says no, inside a notice that is on screen.
// When anything is unclear the notice stays.
((key, opt, W, TOOLS) => {
  if (window[key]) return true;

  const FIXED = /^(?:fixed|sticky)$/, DIALOG = "dialog,[role=dialog],[role=alertdialog],[aria-modal=true]";
  const CLICK = "button,[role=button],input[type=button],input[type=submit],a";
  const MAX_CLICK = 400, MAX_LABEL = 90, MAX_WORDS = 6000, MAX_SWITCHES = 60, MAX_LOOKS = 90, MAX_WINDOWS = 4;
  const SETTLE = 120, GONE_IN = 1100, PANEL_IN = 2500, LEAVE_IN = 600;
  const id = opt.id;

  let state = "looking", why = "", how = "no", end = Date.now() + opt.ms, windows = 1, looks = 0, tries = 0, stopped = false;
  /** Seen, to be pressed on the next look if it is still there: a tool may put its button up before it listens to it. */
  let ready = null;
  /** The settings Mini opened: when, and the tool's row if it has one. */
  let opened = null;
  /** What must be gone for the press to have worked. */
  let boxes = [], pressedAt = 0;
  let timer = 0, dueAt = 0, dirtyAt = 0, watcher = null, noted = "";
  const watchedRoots = new Set();

  const all = (root, sel, max = 200) => { try { return Array.prototype.slice.call(root.querySelectorAll(sel), 0, max); } catch { return []; } };
  const hostOf = (n) => n.parentElement || (n.parentNode?.nodeType === 11 ? n.parentNode.host : null) || null;
  const inside = (el, box) => { for (let n = el, i = 0; n && i < 80; n = hostOf(n), i++) if (n === box) return true; return false; };
  const styleOf = (el) => (el.ownerDocument.defaultView || window).getComputedStyle(el);
  const clean = (s) => String(s || "").slice(0, 400).normalize("NFC").replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u00ad\u200b-\u200f\u2060\ufeff]/g, "").replace(/\s+/g, " ").trim()
    .replace(/^[\s\u00d7\u2715\u2716>»→←‹›«"“”„]+|[\s.!:;…>»→←‹›«"“”„]+$/gu, "").toLowerCase();
  const labelOf = (el) => {
    const said = el.tagName === "INPUT" ? el.value : (el.textContent || "").length > 400 ? "" : el.textContent;
    return clean(said) || clean(el.getAttribute("aria-label")) || clean(el.getAttribute("title"));
  };
  const wordsOf = (box) => {
    return `${box.getAttribute("aria-label") || ""} ${box.textContent || ""}`.slice(0, MAX_WORDS + 1).normalize("NFC");
  };

  /** Drawn, and not see-through: by its own box, never by the site's word for it. */
  function drawn(el) {
    if (!el?.isConnected) return false;
    // In a frame: only while the frame itself is there. What is in a hidden one still has a size.
    if (el.ownerDocument !== document) { const w = el.ownerDocument.defaultView, f = w?.frameElement; if (!f || !onScreen(f)) return false; }
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    if (styleOf(el).visibility !== "visible") return false;
    for (let n = el, i = 0; n && i < 8; n = hostOf(n), i++) if (Number(styleOf(n).opacity) < 0.05) return false;
    return true;
  }
  function onScreen(el) {
    if (!drawn(el)) return false;
    const w = el.ownerDocument.defaultView || window, r = el.getBoundingClientRect();
    return r.bottom > 1 && r.right > 1 && r.top < w.innerHeight - 1 && r.left < w.innerWidth - 1;
  }
  /** Nothing lies over it: what is drawn at its middle is the button. */
  function onTop(el) {
    const r = el.getBoundingClientRect(), root = el.getRootNode(), doc = root.elementFromPoint ? root : el.ownerDocument;
    let hit = null;
    try { hit = doc.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); } catch { return true; }
    return !hit || inside(hit, el) || hit.shadowRoot === root;
  }

  const bare = (h) => String(h).toLowerCase().replace(/^www\./, "");
  const sameSite = (h) => { const a = bare(h), b = bare(location.hostname); return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`); };
  const stays = (target) => !target || /^_(?:self|top|parent)$/i.test(target);
  const FIELD = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]):not([type=search]):not([type=image]),textarea,select";
  function linkStays(a) {
    const href = (a.getAttribute("href") || "").trim();
    return !a.hasAttribute("download") && stays(a.getAttribute("target")) && (!href || href[0] === "#" || /^javascript:/i.test(href));
  }
  /** A button that acts in this page. Never a link that goes somewhere, a download, another window, or a form with something to fill in. */
  function pressable(el) {
    if (el.disabled || el.getAttribute("aria-disabled") === "true") return false;
    const link = el.closest("a");
    if (link && !linkStays(link)) return false;
    const form = sends(el) && el.form;
    if (!form) return true;
    if (!stays(el.getAttribute("formtarget") || form.getAttribute("target"))) return false;
    let to;
    try { to = new URL(el.getAttribute("formaction") || form.getAttribute("action") || location.href, location.href); } catch { return false; }
    return /^https?:$/.test(to.protocol) && sameSite(to.hostname) && !all(form, FIELD, 40).some(drawn);
  }
  const sends = (el) => (el.tagName === "BUTTON" && (el.getAttribute("type") || "submit").toLowerCase() === "submit") || (el.tagName === "INPUT" && el.type === "submit");

  /** A password or a payment is being typed, or the keyboard is in a frame Mini can't see into: nothing is pressed meanwhile. */
  function busyTyping() {
    let a = document.activeElement;
    while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
    if (!a || a === document.body) return false;
    if (/^I?FRAME$/.test(a.tagName)) return !/^sp_message_iframe/.test(a.id);
    if (a.tagName !== "INPUT") return false;
    const says = `${a.getAttribute("autocomplete") || ""} ${a.name || ""} ${a.id || ""}`;
    return a.type === "password" || /\bcc-|one-time-code|card.?(?:num|no\b|holder)|\bcvc|\bcvv|\biban\b/i.test(says);
  }

  /** Whether a label may be pressed for no. `named`: the tool's own mark says it is the "no" button. */
  function saysNo(label, { weak = true, named = false } = {}) {
    if (!label || label.length > MAX_LABEL) return false;
    if (W.PAY.test(label)) return false;
    if (W.NO.test(label) || (weak && W.NO_HERE.test(label))) return true;
    return named && !W.YES.test(label);
  }
  const buttonsIn = (box) => all(box, CLICK, MAX_CLICK);
  const pick = (list, test) => list.find((el) => test(el) && drawn(el) && pressable(el)) || null;
  /** Its reader's name may not say the opposite of what is drawn on it. */
  const honest = (el) => { const spoken = clean(el.getAttribute("aria-label")); return !spoken || !W.PAY.test(spoken) && (W.NO.test(spoken) || W.NO_HERE.test(spoken) || !W.YES.test(spoken)); };
  const asksMoney = (list) => list.some((el) => { const l = labelOf(el); return l && l.length < MAX_LABEL && W.PAY.test(l) && drawn(el); });

  /** Where a tool puts its notice: the page, its open shadow root, or its frame when that is of the same site. */
  function scopesOf(t) {
    if (t.root) return all(document, t.root, 3).map((h) => h.shadowRoot).filter(Boolean);
    if (t.frame) return all(document, t.frame, 4).filter(onScreen).map((f) => { try { return f.contentDocument; } catch { return null; } }).filter(Boolean);
    return [document];
  }

  const isOn = (s) => (s.tagName === "INPUT" ? s.checked : s.getAttribute("aria-checked") === "true");
  /** The switches of a settings panel that say yes to something optional. `null` when the panel isn't plain enough to be sure. */
  function optional(panel) {
    if (all(panel, "input[type=radio]", 20).some(drawn)) return null;
    const switches = all(panel, "input[type=checkbox],[role=switch],[role=checkbox]", MAX_SWITCHES + 1);
    if (!switches.length || switches.length > MAX_SWITCHES) return null;
    const named = (s) => {
      const root = s.getRootNode(), by = (s.getAttribute("aria-labelledby") || "").split(/\s+/).slice(0, 4).map((x) => { const e = x ? root.getElementById?.(x) : null; return e?.textContent || ""; }).join(" ");
      return clean(`${s.getAttribute("aria-label") || ""} ${by} ${s.labels?.[0]?.textContent || ""}`);
    };
    const around = (s) => { const row = s.closest("li,tr,label,fieldset") || s.parentElement; return `${named(s)} ${row ? (row.textContent || "").slice(0, 300) : ""}`; };
    if (switches.some((s) => W.TURNED.test(around(s)))) return null;
    return switches.filter((s) => isOn(s) && !s.disabled && s.getAttribute("aria-disabled") !== "true" && !W.NEEDED.test(named(s)));
  }

  /** What to press in one notice. `null`: nothing here. `{leave}`: a notice, and Mini has no way to say no in it. */
  function stepIn(scope, shown, t) {
    const list = shown.flatMap(buttonsIn).filter((el, i, l) => l.indexOf(el) === i);
    if (asksMoney(list)) return { leave: true };
    const marked = (sel) => (sel ? all(scope, sel, 10).filter((el) => shown.some((b) => inside(el, b))) : []);
    const no = pick([...marked(t.no), ...marked(t.panelNo)], (el) => saysNo(labelOf(el), { named: true }) && honest(el)) || pick(list, (el) => saysNo(labelOf(el)) && honest(el));
    if (no) return { el: no, boxes: shown, last: true };
    if (opened) {
      const save = pick([...marked(t.save), ...list], (el) => { const l = labelOf(el); return l.length <= MAX_LABEL && !W.PAY.test(l) && W.SAVE.test(l); });
      const panel = save && shown.find((b) => inside(save, b));
      return save && panel ? { el: save, boxes: shown, last: true, panel } : null;
    }
    const more = pick(marked(t.more), (el) => { const l = labelOf(el); return !W.PAY.test(l) && (W.MORE.test(l) || !W.YES.test(l)); }) || pick(list, (el) => W.MORE.test(labelOf(el)));
    return more ? { el: more, boxes: shown, last: false } : { leave: true };
  }

  function knownStep() {
    let left = null;
    for (const t of TOOLS) {
      for (const scope of scopesOf(t)) {
        if (scope !== document && scope.nodeType === 11) watchRoot(scope);
        const shown = all(scope, [t.box, t.panel].filter(Boolean).join(","), 8).filter(onScreen);
        if (!shown.length) continue;
        const step = stepIn(scope, shown, t);
        if (step?.el) return { ...step, tool: t.name };
        if (step) left = step;
      }
    }
    return left;
  }

  /** The box a button sits in, if it is one that lies over the page (or a cookie banner at the very top) and is plainly about cookies. */
  function noticeAround(el, strong) {
    for (let n = hostOf(el), i = 0; n && i < 14; n = hostOf(n), i++) {
      if (n === document.body || n === document.documentElement) return null;
      const s = styleOf(n), modal = n.matches(DIALOG), over = FIXED.test(s.position) || (s.position === "absolute" && Number(s.zIndex) >= 100);
      const top = !modal && !over && /cookie|consent|gdpr/i.test(`${n.id} ${typeof n.className === "string" ? n.className : ""} ${n.getAttribute("aria-label") || ""}`)
        && n.getBoundingClientRect().top + (window.scrollY || 0) < 200 && !n.closest("main,article");
      if (!modal && !over && !top) continue;
      const words = wordsOf(n);
      if (!W.ABOUT.test(words)) continue;
      if (words.length > MAX_WORDS || W.OTHER.test(words) || !(strong || W.ALSO.test(words)) || all(n, FIELD, 40).some(drawn)) return null;
      return onScreen(n) ? n : null;
    }
    return null;
  }
  const edges = (list) => (list.length <= MAX_CLICK * 2 ? list : [...list.slice(0, MAX_CLICK), ...list.slice(-MAX_CLICK)]);
  function clickables() {
    const out = edges(Array.prototype.slice.call(document.querySelectorAll(CLICK)));
    // An open shadow root right under the page: where notices that aren't in the list put themselves.
    for (const c of Array.prototype.slice.call(document.body?.children || [], -40)) if (c.shadowRoot) { watchRoot(c.shadowRoot); out.push(...all(c.shadowRoot, CLICK, MAX_CLICK)); }
    return out;
  }
  function generalStep() {
    const list = clickables().filter((el) => (el.textContent || "").length <= 400).map((el) => ({ el, label: labelOf(el) })).filter((b) => b.label && b.label.length <= MAX_LABEL);
    const found = (test, last) => {
      for (const { el, label } of list) {
        const strong = W.NO.test(label);
        if (!test(label) || !onScreen(el) || !pressable(el) || !honest(el)) continue;
        const box = noticeAround(el, strong && last);
        if (!box || !onTop(el)) continue;
        if (asksMoney(buttonsIn(box))) return { leave: true };
        return { el, boxes: [box], last, ...(last && W.SAVE.test(label) && !saysNo(label) ? { panel: box } : {}) };
      }
      return null;
    };
    return found((l) => saysNo(l), true) || (opened ? found((l) => W.SAVE.test(l) && !W.PAY.test(l), true) : found((l) => W.MORE.test(l), false));
  }

  function finish(s, reason) { state = s; why = reason || ""; if (s !== "done") quiet(); }
  /** Nothing of Mini's goes on in the page after this. */
  function quiet() {
    stopped = true; clearTimeout(timer); timer = 0;
    if (watcher) watcher.disconnect();
    watcher = null;
    for (const e of ["pointerdown", "keydown"]) window.removeEventListener(e, handled, true);
  }

  /** Press a button so that all it can do is act in this page. An engine lets a page open windows for a while after the Browser ran a
   *  script in it, as if the person had pressed; so while the button's own code runs, windows, links that leave and downloads are off. */
  function tap(el) {
    const w = el.ownerDocument.defaultView || window, own = Object.getOwnPropertyDescriptor(w, "open"), none = () => null;
    const halt = (e) => { const a = (e.composedPath ? e.composedPath() : []).find((n) => n?.nodeType === 1 && n.matches("a[href],area[href]")); if (a && !linkStays(a)) e.preventDefault(); };
    // Where the page made `open` unchangeable, nothing is pressed: this throws, and the notice is left.
    Object.defineProperty(w, "open", { value: none, configurable: true, writable: true, enumerable: true });
    w.addEventListener("click", halt, true);
    try { el.click(); } finally {
      w.removeEventListener("click", halt, true);
      if (w.open === none) { if (own) Object.defineProperty(w, "open", own); else delete w.open; }
    }
  }

  function press(step) {
    const first = !step.last;
    tries += step.last ? 1 : 0;
    boxes = step.boxes; pressedAt = Date.now() + 1; ready = null;
    const away = step.last && sends(step.el) && !!step.el.form;
    state = away ? "leaving" : "pressing";
    if (step.panel) how = "choices";
    const later = (fn, ms) => setTimeout(() => { if (stopped) return; try { fn(); } catch { finish("left", "unsure"); } }, ms);
    const go = () => {
      pressedAt = Date.now();
      if (first) opened = { at: pressedAt };
      tap(step.el);
      again(SETTLE);
    };
    later(() => {
      if (!step.el.isConnected || !drawn(step.el) || !pressable(step.el) || busyTyping() || document.visibilityState === "hidden") {
        state = "looking"; if (step.last) tries--;
        return again(SETTLE);
      }
      if (!step.panel) return go();
      const on = optional(step.panel);
      if (!on) return finish("left", "unsure");
      for (const s of on) tap(s);
      // Many sites draw a switch a moment after it was pressed. One that is still on then is never pressed a second time.
      pressedAt = Date.now();
      later(() => (on.some((s) => s.isConnected && isOn(s)) || optional(step.panel) === null ? finish("left", "unsure") : go()), 80);
    }, away ? LEAVE_IN : 0);
  }

  function look() {
    if (stopped) return;
    const now = Date.now();
    looks++;
    if (state === "pressing" || state === "leaving") {
      const there = boxes.some(onScreen);
      if (opened && tries === 0) { state = "looking"; return again(SETTLE); }
      if (!there) { state = "done"; ready = null; opened = null; return again(400); }
      if (now - pressedAt < (state === "leaving" ? GONE_IN * 3 : GONE_IN)) return again(150);
      if (tries >= 2 || state === "leaving") return finish("left", "stuck");
      state = "looking";
    }
    if (now > end || looks > MAX_LOOKS) {
      if (state === "done") return quiet();
      return finish(noted || opened ? "left" : "none", opened ? "stuck" : noted);
    }
    // Hidden for a moment, as when a menu of Mini's lies over it: that time doesn't count. MAX_LOOKS still ends it.
    if (document.visibilityState === "hidden") { end = Math.max(end, now + 3000); return again(500); }
    if (busyTyping()) return again(500);
    const step = knownStep() || generalStep();
    if (step?.el) {
      // It came back after both tries, or its settings never closed.
      if (tries >= 2) return finish("left", "stuck");
      if (ready?.el === step.el && now - ready.at >= SETTLE - 20) return press(step);
      if (ready?.el !== step.el) ready = { el: step.el, at: now };
      return again(SETTLE);
    }
    ready = null;
    if (opened && now - opened.at > PANEL_IN) return finish("left", "stuck");
    noted = step ? "nochoice" : "";
    again(opened ? 200 : now - dirtyAt < 300 ? 300 : 1500);
  }
  function again(ms) {
    if (stopped) return;
    const at = Date.now() + ms;
    if (timer && dueAt <= at) return;
    clearTimeout(timer);
    dueAt = at;
    timer = setTimeout(() => { timer = 0; try { look(); } catch { finish("left", "unsure"); } }, ms);
  }

  const changed = () => { dirtyAt = Date.now(); again(looks > 40 ? 600 : SETTLE); };
  function watchRoot(root) {
    if (!watcher || watchedRoots.has(root) || watchedRoots.size > 12) return;
    watchedRoots.add(root);
    watcher.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "open", "aria-hidden"] });
  }
  /** The person is answering it themselves, or has just asked for the site's cookie settings: it is theirs. */
  function handled(e) {
    if (!e.isTrusted || (e.type === "keydown" && e.key !== "Enter" && e.key !== " ")) return;
    const path = e.composedPath ? e.composedPath().filter((n) => n?.nodeType === 1).slice(0, 40) : [];
    const on = path.find((n) => n.matches(CLICK));
    const kinds = TOOLS.map((t) => t.root || (t.frame ? "" : [t.box, t.panel].filter(Boolean).join(","))).filter(Boolean).join(",");
    if (path.some((n) => boxes.includes(n) || n.matches(kinds)) || (on && W.ABOUT.test(labelOf(on))) || (on && noticeAround(on, false))) { finish(state === "done" ? "done" : "left", "yours"); quiet(); }
  }

  /** Whether a notice, or a site's cookie settings, is on screen. */
  function open() {
    if (TOOLS.some((t) => scopesOf(t).some((s) => all(s, [t.box, t.panel].filter(Boolean).join(","), 8).some(onScreen)))) return true;
    return all(document, `${DIALOG},[id*=cookie i],[class*=cookie i],[id*=consent i],[class*=consent i]`, 80)
      .some((n) => (n.matches(DIALOG) || FIXED.test(styleOf(n).position)) && onScreen(n) && W.ABOUT.test(wordsOf(n)))
      || clickables().some((el) => (el.textContent || "").length <= 400 && onScreen(el) && noticeAround(el, false));
  }
  /** The person wants the notice back: press the site's own way to it, if the page has one. */
  function bringBack() {
    quiet();
    if (open()) return true;
    let el = null;
    for (const t of TOOLS) if (!el && t.again) for (const s of scopesOf(t)) el = el || pick(all(s, t.again, 5), () => true);
    if (!el) el = pick(clickables().reverse(), (b) => { const l = labelOf(b); return l.length <= MAX_LABEL && W.MORE.test(l) && (W.ABOUT.test(l) || /privacy|datenschutz|confidentialit|privacidad|privacidade|prywatno|プライバシー|गोपनीयता/i.test(l)); });
    if (!el) return false;
    setTimeout(() => { try { if (el.isConnected) tap(el); } catch { /* the page's own trouble */ } }, 0);
    return true;
  }

  const say = (fresh) => {
    if (fresh && windows < MAX_WINDOWS && (state === "none" || (!stopped && state === "looking") || (state === "left" && why === "nochoice"))) {
      windows++; end = Date.now() + opt.ms; looks = Math.min(looks, 40);
      if (stopped) { stopped = false; state = "looking"; why = ""; begin(); }
    }
    return { id, state, why, how, host: location.host, over: stopped };
  };
  function begin() {
    watchedRoots.clear();
    watcher = new MutationObserver(changed);
    watchRoot(document);
    for (const e of ["pointerdown", "keydown"]) window.addEventListener(e, handled, true);
    again(0);
  }
  Object.defineProperty(window, key, { value: Object.freeze({ say, stop: () => { quiet(); return true; }, bringBack, open }), enumerable: false });
  begin();
  return true;
})
