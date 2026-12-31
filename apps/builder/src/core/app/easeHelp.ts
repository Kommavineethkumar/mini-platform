// What every made app gets for people who use it with a keyboard or a screen reader (docs/design/builder-ease.md). The page's own
// code comes first: this only adds what it left out, and never takes the place of something it does. It is the same in the preview
// and in the installed app, and the check (ease.ts) runs with it, so what the check reports is what is left.
//
// - A row or a card that only a mouse could open takes Tab, Enter and Space.
// - Tabs move with the arrow keys, a menu opens onto its first item and closes with Escape, a dialog is called by its heading.
// - A message that comes up is said aloud, a bar says how full it is, a field without a label is called by the words beside it.
// - When the page draws itself again after a key press, the person stays where they were, or on what came in its place.
//
// Pure: no DOM at module level. `bootEase` is serialised with `toString()`, so it references nothing outside its body.

/** The source the page runs after the runtime and before the app's own script. */
export const easeBootSource = (): string => `\n(${bootEase.toString()})(window);`;

function bootEase(win: Window & typeof globalThis) {
  const doc = win.document;
  if (!win.MutationObserver || !win.EventTarget || !doc.addEventListener) return;
  /** Most parts of one kind that are looked at in one go, so a page of a thousand rows stays quick. */
  const MANY = 400;
  const NATIVE = "button,a[href],input,select,textarea,summary,label,option,iframe,audio,video";
  const CAN = 'button:not([disabled]),a[href],input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]';
  const TEXT = 'input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"]):not([type="range"]):not([type="file"]):not([type="color"]),textarea';
  const tidy = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();
  const all = (sel: string, root: ParentNode = doc) => Array.from(root.querySelectorAll<HTMLElement>(sel)).slice(0, MANY);
  const seen = (el: Element) => el.getClientRects().length > 0 && win.getComputedStyle(el).visibility !== "hidden";
  const give = (el: Element, name: string, value: string) => { if (el.getAttribute(name) !== value) el.setAttribute(name, value); };
  let n = 0;
  const idOf = (el: Element) => { if (!el.id) el.id = `mini-ease-${++n}`; return el.id; };

  // ---- who hears what ----
  const keys = new WeakSet<EventTarget>();
  const listen = win.EventTarget.prototype.addEventListener;
  win.EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, how?: boolean | AddEventListenerOptions) {
    const on = this || win;
    if (fn && type === "keydown" && (on as Node).nodeType === 1) keys.add(on);
    return listen.call(on, type, fn, how);
  };
  const handled = (el: Element) => { for (let x: Element | null = el; x && x !== doc.body; x = x.parentElement) if (keys.has(x) || (x as HTMLElement).onkeydown) return true; return false; };

  // ---- parts that only a mouse could press ----
  const helped = new WeakSet<Element>();
  const reach = (el: HTMLElement) => {
    if (helped.has(el) || !el.isConnected || el.matches(`${NATIVE},[tabindex],form,dialog,html,body,ul,ol,table,tbody,main,section,nav`) || el.closest(`button,a[href],label,summary,[tabindex],[aria-hidden="true"]`)) return;
    // Its words have a button of their own already: a second stop there would say the same twice.
    const main = tidy((el.querySelector("strong,h2,h3,b") || el).textContent);
    if (!main && !el.getAttribute("aria-label") && !el.title) return;
    const inner = all(CAN, el);
    if (inner.some((x) => x.matches('input[type="checkbox"],input[type="radio"],[data-k^="d:"]') || (tidy(x.textContent) && (main.startsWith(tidy(x.textContent)) || tidy(x.textContent).includes(main))))) return;
    if (inner.length && (keys.has(el) || el.matches("svg"))) return;
    helped.add(el);
    el.setAttribute("tabindex", "0");
    if (!el.getAttribute("role") && !inner.length && !el.matches("li,tr,td,article,svg")) el.setAttribute("role", "button");
  };
  /** Where the page's styles put the hand. Asking the browser for the style of every part, each time the page draws, would be slow. */
  let hand = "", rules = -1;
  const handed = () => {
    const found: string[] = [];
    const read = (list: CSSRuleList) => {
      for (const rule of Array.from(list)) {
        const one = rule as CSSStyleRule & CSSGroupingRule;
        if (one.selectorText && one.style?.cursor === "pointer") found.push(one.selectorText.replace(/:(?:hover|active|focus-visible|focus-within|focus)(?![\w-])/g, ""));
        if (one.cssRules?.length) read(one.cssRules);
      }
    };
    const sheets = Array.from(doc.styleSheets), size = sheets.reduce((sum, x) => { try { return sum + x.cssRules.length; } catch { return sum; } }, 0);
    if (size === rules) return hand;
    rules = size;
    for (const x of sheets) try { read(x.cssRules); } catch { /* a sheet of another site */ }
    hand = [...new Set(found)].filter((x) => { try { doc.querySelector(x); return true; } catch { return false; } }).concat('[style*="cursor"]').join(",");
    return hand;
  };
  const reachAll = () => {
    // The hand over a part is how the page says that it can be pressed, wherever its code listens for it.
    for (const el of Array.from(doc.body.querySelectorAll<HTMLElement>(handed())).slice(0, 1500)) {
      if (helped.has(el) || el.matches(NATIVE) || win.getComputedStyle(el).cursor !== "pointer") continue;
      if ((el.parentElement && win.getComputedStyle(el.parentElement).cursor === "pointer") || !seen(el)) continue;
      reach(el);
    }
  };
  // After the page's own handlers, and only when none of them wanted the key.
  listen.call(win, "keydown", (ev) => {
    const e = ev as KeyboardEvent, el = e.target as HTMLElement | null;
    if (e.defaultPrevented || !el || !el.matches || e.ctrlKey || e.metaKey || e.altKey) return;
    if ((e.key === "Enter" || e.key === " ") && !el.matches(`${NATIVE},[contenteditable]`) && (helped.has(el) || (el.matches('[role="button"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="switch"],[role="radio"],[role="option"]') && !handled(el)))) {
      e.preventDefault();
      if (!e.repeat) el.dispatchEvent(new win.MouseEvent("click", { bubbles: true, cancelable: true, view: win }));
      return;
    }
    walk(e, el);
  });

  // ---- tabs and menus ----
  const walk = (e: KeyboardEvent, el: HTMLElement) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: 0, End: 0 }[e.key];
    const menu = el.closest<HTMLElement>('.menu-list,[role="menu"]');
    if (e.key === "Escape") {
      const open = menu || all(".menu-anchor .menu-list,[role=menu]").find(seen);
      const by = open && openerOf(open);
      if (open && by && seen(open)) {
        e.preventDefault();
        by.click();
        if (seen(open)) open.hidden = true;
        give(by, "aria-expanded", "false");
        by.focus();
      }
      return;
    }
    if (step === undefined || el.matches(`${TEXT},select`) || handled(el)) return;
    const tabs = el.closest<HTMLElement>('[role="tablist"]');
    const list = tabs ? all('[role="tab"]', tabs) : menu ? all("button,a[href],[role=menuitem]", menu) : [];
    const open = list.filter((x) => seen(x) && !(x as HTMLButtonElement).disabled), at = open.indexOf(el);
    if (at < 0 || open.length < 2) return;
    if (tabs && /Up|Down/.test(e.key) && tabs.getAttribute("aria-orientation") !== "vertical") return;
    const side = tabs && /Left|Right/.test(e.key) && win.getComputedStyle(tabs).direction === "rtl" ? -1 : 1;
    const to = e.key === "Home" ? 0 : e.key === "End" ? open.length - 1 : (at + step * side + open.length) % open.length;
    e.preventDefault();
    const next = open[to];
    if (!next) return;
    next.focus();
    if (tabs && next.getAttribute("aria-selected") !== "true") { note(next); next.click(); }
  };
  const openerOf = (menu: Element): HTMLElement | null => (menu.id && doc.querySelector<HTMLElement>(`[aria-controls="${win.CSS ? win.CSS.escape(menu.id) : menu.id}"]`)) || (menu.closest(".menu-anchor") || menu.parentElement)?.querySelector<HTMLElement>("button,[role=button]") || null;
  const menus = () => {
    for (const menu of all(".menu-list")) {
      const by = openerOf(menu);
      if (!by || menu.contains(by)) continue;
      const items = all("button,a[href]", menu), open = seen(menu);
      // A box of filters is not a menu: only a plain list of things to do is.
      if (by.getAttribute("aria-haspopup") === "menu" || (!by.hasAttribute("aria-haspopup") && !menu.querySelector("input,select,textarea,label"))) {
        if (!menu.getAttribute("role")) give(menu, "role", "menu");
        if (menu.getAttribute("role") === "menu") for (const x of items) if (!x.getAttribute("role")) x.setAttribute("role", "menuitem");
        if (!by.hasAttribute("aria-haspopup")) by.setAttribute("aria-haspopup", "menu");
      }
      give(by, "aria-expanded", String(open));
      // Opened by the key that is still being handled: onto its first item.
      if (open && !shown.has(menu) && keyed() && doc.activeElement === by) items.find((x) => seen(x) && !(x as HTMLButtonElement).disabled)?.focus();
      if (open) shown.add(menu); else shown.delete(menu);
    }
  };
  const shown = new Set<Element>();

  // ---- names and states ----
  const named = (el: Element) => Boolean(tidy(el.getAttribute("aria-label")) || el.getAttribute("aria-labelledby"));
  const names = () => {
    for (const el of all('dialog,[role="dialog"]')) {
      const head = named(el) ? null : el.querySelector("h1,h2,h3,legend");
      if (head && tidy(head.textContent)) el.setAttribute("aria-labelledby", idOf(head));
    }
    for (const el of all("section[data-tab]")) {
      const tab = all('[role="tab"]').find((t) => [t.dataset.tab, t.dataset.view, t.getAttribute("aria-controls")].some((x) => x && (x === el.dataset.tab || x === el.id)));
      if (!tab || el.getAttribute("role")) continue;
      el.setAttribute("role", "tabpanel");
      if (!named(el)) el.setAttribute("aria-labelledby", idOf(tab));
    }
    for (const el of all(".toast")) if (!el.getAttribute("role") && !el.getAttribute("aria-live")) el.setAttribute("role", "status");
    for (const el of all(".form-error,.field-error")) if (!el.getAttribute("role") && !el.getAttribute("aria-live")) el.setAttribute("role", "alert");
    // How full each one is, read before the first is marked: a look asked for after a mark has the page worked out again, for every bar.
    const bars = all(".meter-bar").map((el) => [el, Number.parseFloat(el.style.getPropertyValue("--v") || win.getComputedStyle(el).getPropertyValue("--v"))] as const);
    for (const [el, v] of bars) {
      if (el.getAttribute("role") === null && !el.closest("[aria-hidden]")) el.setAttribute("role", "progressbar");
      if (el.getAttribute("role") !== "progressbar" || !Number.isFinite(v) || (el.hasAttribute("aria-valuenow") && !el.hasAttribute("data-ease-v"))) continue;
      el.setAttribute("data-ease-v", "");
      give(el, "aria-valuenow", String(Math.round(Math.min(1, Math.max(0, v)) * 100)));
      if (!named(el)) {
        const near = tidy((el.closest(".item,li,tr,.panel,.tile") || el.parentElement)?.querySelector("strong,h2,h3,.label,label")?.textContent);
        give(el, "aria-label", near.slice(0, 80) || "Progress");
      }
    }
    for (const el of all(`${TEXT},select,input[type="checkbox"],input[type="radio"],input[type="range"],input[type="file"],input[type="color"]`)) {
      const f = el as HTMLInputElement;
      if (named(el) || (f.labels?.length && Array.from(f.labels).some((l) => tidy(l.textContent))) || el.title) continue;
      // The words right before it, in the same place, are its label to the eye; its placeholder goes away with the first letter.
      const before = f.previousElementSibling, cell = f.closest("td"), row = f.closest("li,tr,.item");
      const over = cell ? cell.closest("table")?.querySelectorAll("thead th")[Array.prototype.indexOf.call(cell.parentElement?.children || [], cell)] : null;
      const word = [before && !before.querySelector(CAN) && !before.matches(CAN) ? before.textContent : "", over?.textContent, f.placeholder, /checkbox|radio/.test(f.type) ? (row?.querySelector("strong,.name,.title") || row)?.textContent : ""].map(tidy).find((x) => x && x.length <= 80);
      if (word) el.setAttribute("aria-label", word.replace(/[:*]+$/, "").trim());
    }
  };

  // ---- the person's place ----
  let last = 0;
  /** A key was pressed a moment ago: what happens now is its doing. */
  const keyed = () => Date.now() - last < 1500;
  type Place = { el: HTMLElement; box: HTMLElement | null; at: number; words: string; keys: [string, string][]; from: number | null; to: number | null; i: number };
  let place: Place | null = null;
  const wordsOf = (el: Element) => tidy(el.getAttribute("aria-label") || el.textContent || (el as HTMLInputElement).name || (el as HTMLInputElement).placeholder);
  const ROW = "li,tr,.item,.tile,article,[data-id],[data-key]";
  /** Which row of its list it is in; a part that is no row and in none counts among its own neighbours. */
  const rowAt = (el: Element) => { const row = el.closest(ROW) || el; return row.parentElement ? Array.prototype.indexOf.call(row.parentElement.children, row) : -1; };
  const nearest = (list: HTMLElement[], i: number) => list.slice().sort((a, b) => Math.abs(rowAt(a) - i) - Math.abs(rowAt(b) - i) || rowAt(b) - rowAt(a))[0] || null;
  const note = (el: Element | null) => {
    if (!el || el === doc.body || !el.matches) return;
    const h = el as HTMLInputElement, box = h.closest<HTMLElement>("dialog,[role=dialog]");
    const marks: [string, string][] = Array.from(h.attributes).filter((a) => a.name === "id" || a.name === "name" || a.name === "href" || (a.name.startsWith("data-") && a.value && !/^data-(?:mini|ease)/.test(a.name))).map((a) => [a.name, a.value]);
    let from = null, to = null;
    try { from = h.selectionStart; to = h.selectionEnd; } catch { /* not a field with a caret */ }
    place = { el: h, box, at: Date.now(), words: wordsOf(h), keys: marks, from, to, i: rowAt(h) };
    parents = [];
    for (let x: Element | null = h.parentElement; x && x !== doc.body; x = x.parentElement) parents.push(x as HTMLElement);
  };
  let parents: HTMLElement[] = [];
  const free = (el: HTMLElement) => el.isConnected && !(el as HTMLInputElement).disabled && seen(el) && !el.closest("[inert]") && (!top() || top()?.contains(el));
  const top = () => all("dialog[open]").filter((d) => { try { return d.matches(":modal"); } catch { return true; } }).pop();
  /** Where the person was, as the page looks now: the same part drawn again, the row that took its place, or what stands round it. */
  const again = (p: Place): HTMLElement | null => {
    if (free(p.el)) return p.el;
    const tag = p.el.tagName.toLowerCase(), box = parents.find((x) => x.isConnected && seen(x) && (!top() || top()?.contains(x) || x.contains(top() as Node))) || top() || doc.body;
    const same = all(tag).filter(free);
    const id = p.keys.find(([k]) => k === "id" && !/^mini-/.test(p.el.id));
    const by = (id && same.find((x) => x.id === id[1])) || (p.keys.length && same.find((x) => p.keys.every(([k, v]) => k === "id" || x.getAttribute(k) === v) && (p.keys.some(([k]) => k !== "id") ? wordsOf(x) === p.words || p.keys.some(([k, v]) => /id|key/.test(k) && k !== "id" && v) : false)));
    if (by) return by;
    // The same thing, called something else since the press: a star that is on now.
    const marks = p.keys.filter(([k, v]) => /^data-/.test(k) && v), like = marks.length ? same.filter((x) => marks.every(([k, v]) => x.getAttribute(k) === v)) : [];
    if (like.length === 1 && like[0]) return like[0];
    const kin = same.filter((x) => box.contains(x)), called = kin.filter((x) => wordsOf(x) === p.words);
    if (called.length > 0 && (called.length > 1 || p.words.length > 1)) return nearest(called, p.i);
    // Its row went: the same kind of part in the row that is there now.
    const kind = kin.filter((x) => (x.classList[0] || "") === (p.el.classList[0] || "") && (x.closest(ROW) || p.el.closest(ROW) === null));
    if (kind.length && p.el.classList.length && (p.el.closest(ROW) || kind.length > 1)) return nearest(kind, p.i);
    const back = before.filter((x) => x !== p.el && free(x)).pop();
    if (back) return back;
    const first = all(CAN, box).find((x) => x.tabIndex >= 0 && free(x));
    if (first) return first;
    const head = all("h1,h2", box === doc.body ? doc : box).find(seen) || all("h1,h2,main").find(seen);
    if (head && !head.hasAttribute("tabindex")) { head.setAttribute("tabindex", "-1"); head.style.outline = "none"; }
    return head || null;
  };
  /** The parts the person was on before this one, the last at the end: where they go when this one went for good. */
  let before: HTMLElement[] = [];
  const hold = () => {
    const at = doc.activeElement;
    if (at && at !== doc.body && at !== doc.documentElement) return;
    if (!place || Date.now() - place.at > 60000) return;
    // Somebody with a mouse has no place to lose, unless they were writing.
    const writing = place.el.matches(TEXT) && !place.el.isConnected;
    if (!keyed() && !writing) return;
    if (free(place.el) && !lost) return;
    const to = again(place), p = place;
    if (!to) return;
    to.focus({ preventScroll: writing });
    if (writing && p.from !== null && to.matches(TEXT)) try { (to as HTMLInputElement).setSelectionRange(p.from, p.to); } catch { /* a number or a date has no caret */ }
  };
  let lost = false;
  listen.call(doc, "focusin", (e) => { if (place && place.el !== e.target) before = before.filter((x) => x !== place?.el && x.isConnected).concat(place.el).slice(-6); lost = false; note(e.target as Element); }, true);
  listen.call(doc, "input", (e) => note(e.target as Element), true);
  listen.call(doc, "pointerdown", () => { last = 0; place = null; before = []; }, true);
  listen.call(doc, "keydown", (e) => { if (!/^(?:Shift|Control|Alt|Meta)$/.test((e as KeyboardEvent).key)) { last = Date.now(); if (doc.activeElement !== doc.body) note(doc.activeElement); } }, true);

  // ---- said aloud ----
  let voice: HTMLElement | null = null;
  const say = (text: string) => {
    if (!voice?.isConnected) {
      voice = doc.createElement("div");
      voice.setAttribute("role", "status");
      voice.setAttribute("data-mini-voice", "");
      voice.style.cssText = "position:absolute;width:1px;height:1px;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap";
      doc.body.append(voice);
    }
    voice.textContent = "";
    win.setTimeout(() => { if (voice) voice.textContent = text; }, 60);
  };
  const LIVE = '[role="status"],[role="alert"],[role="log"],[aria-live="polite"],[aria-live="assertive"],output';
  const told = new WeakMap<Element, { kind: string; at: number }>();
  /** A note that came up over the page, or the answer of a sum, with nothing to say so. `came` holds what was added or shown just now. */
  const speak = (changed: readonly Element[], came: readonly Element[]) => {
    const over = new Map<Element, boolean>();
    const floats = (x: Element) => { let is = over.get(x); if (is === undefined) { is = win.getComputedStyle(x).position === "fixed"; over.set(x, is); } return is; };
    for (const el of changed) {
      if (!el.isConnected || el === voice || el.closest(`${LIVE},dialog,[role=dialog],[aria-hidden="true"]`)) continue;
      let part: Element | null = el.closest(".result,[data-result]");
      const sum = part !== null;
      for (let x: Element | null = el, up = 0; !part && x && x !== doc.body && up < 4; x = x.parentElement, up++) if (floats(x)) part = x;
      if (!part || part.matches("nav,header,.menu-list") || part.querySelector(`${LIVE},input,select,textarea`) || !seen(part)) continue;
      // An answer is said to the person who pressed for it. A bar that is always there, a clock say, is no message.
      const text = tidy(part.textContent), kind = sum ? text : text.replace(/\d+/g, "");
      // A note that is still there may get new words.
      const again = told.has(part) && told.get(part)?.kind !== kind;
      if (sum ? !keyed() : !again && !came.some((x) => part?.contains(x))) continue;
      if (text.length < 2 || text.length > 200 || (told.get(part)?.kind === kind && Date.now() - (told.get(part)?.at || 0) < 1500)) continue;
      told.set(part, { kind, at: Date.now() });
      say(text);
      return;
    }
  };

  // ---- once for each time the page draws ----
  let due = false, ready = false, looked = 0, later = false;
  let moved: Element[] = [], came: Element[] = [];
  const soon = () => { if (due || !ready) return; due = true; win.setTimeout(tend, 0); };
  const tend = () => {
    due = false;
    const now = moved, fresh = came;
    moved = [];
    came = [];
    try {
      // The whole page is looked over four times a second at most: one that draws all the time, a timer or a game, stays quick.
      // A row drawn again right under the person's keyboard can't wait.
      const wait = lost && keyed() ? 0 : looked + 250 - Date.now();
      if (wait <= 0) { looked = Date.now(); reachAll(); names(); } else if (!later) { later = true; win.setTimeout(() => { later = false; soon(); }, wait); }
      menus();
      hold();
      speak(now, fresh);
    } catch { /* the page works without it */ }
    watch.takeRecords();
  };
  const watch = new win.MutationObserver((list) => {
    for (const m of list) {
      const el = (m.target.nodeType === 1 ? m.target : m.target.parentElement) as Element | null;
      if (el && moved.length < 40 && !moved.includes(el)) moved.push(el);
      if (el && m.type === "attributes" && came.length < 40) came.push(el);
      m.addedNodes.forEach((x) => { if (x.nodeType === 1 && moved.length < 40) { moved.push(x as Element); came.push(x as Element); } });
    }
    if (place && !free(place.el)) lost = true;
    soon();
  });
  const start = () => {
    if (ready || !doc.body) return;
    ready = true;
    tend();
    watch.observe(doc.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["hidden", "open", "class", "style", "disabled", "data-shown"] });
  };
  if (doc.readyState === "loading") listen.call(doc, "DOMContentLoaded", start, { once: true }); else start();
}
