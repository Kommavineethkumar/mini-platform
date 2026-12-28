// The order people give the records of a made app by hand, and the ones they pin to the top (docs/design/builder-app-order.md). Both
// belong to the records and not to one person's screen, so in a shared app everyone has the same. They are kept in the record itself,
// under two names no field can have: `~:at`, a text that says where it stands, and `~:pin`. Moving one record writes that record
// alone, so two people who move different ones at once both have what they wanted, and who may change a record may move it.
//
// `handKeeper` is put into made apps as text (`toString()`), so it uses nothing from outside itself. The parts further down are for
// Mini's own blocks (everyday.ts, views.ts); the rules for those are in blocks.ts. Pure: no DOM at module level, no Preact.
import type { AppRecord } from "./records";

export const HAND_AT = "~:at", HAND_PIN = "~:pin";

/** What a table's records say of their order. */
export interface Hand {
  /** Where a record stands, as a text: the smaller the higher up. One nobody has moved goes by when it was added, the newest first. */
  key(id: string): string;
  pinned(id: string): boolean;
  /** Whether this person may move or pin it. */
  may(id: string): boolean;
  /** Somebody has put these in an order by hand. */
  any(): boolean;
  /** The workspace everyone of which sees the order, or "". */
  who(): string;
  /** Each gives the way back. */
  pin(id: string, on: boolean): () => void;
  /** Puts it right after one record, or right before the other when there is none to follow. */
  move(id: string, after: string | null, before: string | null): () => void;
}
export interface HandIo {
  rows(table: string): AppRecord[];
  one(table: string, id: string): AppRecord | undefined;
  may(table: string, id: string): boolean;
  who(): string;
  /** Keeps the record as it is now. `from`: as it was. */
  put(table: string, next: AppRecord, from: AppRecord): void;
}

export function handKeeper(io: HandIo): (table: string) => Hand {
  const AT = "~:at", PIN = "~:pin", DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";
  const keyOf = (r: AppRecord | undefined): string => {
    if (!r) return "";
    const at = r[AT];
    if (typeof at === "string" && /^[0-9a-z]{1,500}$/.test(at) && !at.endsWith("0")) return at;
    return `${Math.max(0, 36 ** 9 - 1 - Math.floor(r.createdAt || 0)).toString(36).padStart(9, "0")}${r.id.toLowerCase().replace(/[^0-9a-z]/g, "").slice(0, 40)}i`;
  };
  /** A text between two others, the first smaller than the second; "" stands for the very start and the very end. None ends in 0, so there is always room before it. */
  const mid = (a: string, b: string): string => {
    if (b) {
      let n = 0;
      while ((a[n] ?? "0") === b[n]) n++;
      if (n > 0) return b.slice(0, n) + mid(a.slice(n), b.slice(n));
    }
    const from = a ? DIGITS.indexOf(a[0] as string) : 0, to = b ? DIGITS.indexOf(b[0] as string) : 36;
    if (to - from > 1) return DIGITS[Math.round((from + to) / 2)] as string;
    return b.length > 1 ? (b[0] as string) : (DIGITS[from] as string) + mid(a.slice(1), "");
  };
  /** Two people may put something in the same place at once: one more letter keeps those two apart. */
  const between = (a: string, b: string): string => {
    const at = mid(a, b), more = at + (DIGITS[1 + Math.floor(Math.random() * 35)] as string);
    return !b || more < b ? more : at;
  };
  /** What this page wrote last, by record and name: Undo of several steps in a row goes back to before the first. */
  const wrote = new Map<string, unknown>();
  return (table) => {
    const set = (id: string, name: string, value: unknown): (() => void) => {
      const from = io.one(table, id);
      if (!from) throw new Error("This is not there any more.");
      if (!io.may(table, id)) throw new Error("You cannot change this one.");
      const was = from[name] ?? null, at = `${table}/${id}/${name}`;
      wrote.set(at, value);
      io.put(table, { ...from, [name]: value }, from);
      return () => {
        const now = io.one(table, id);
        // Moved or pinned by somebody else since: that stays.
        if (!now || now[name] !== wrote.get(at) || !io.may(table, id)) return;
        wrote.set(at, was);
        io.put(table, { ...now, [name]: was }, now);
      };
    };
    return {
      key: (id) => keyOf(io.one(table, id)),
      pinned: (id) => io.one(table, id)?.[PIN] === true,
      may: (id) => io.may(table, id),
      any: () => io.rows(table).some((r) => typeof r[AT] === "string"),
      who: io.who,
      pin: (id, on) => set(id, PIN, on ? true : null),
      move: (id, after, before) => {
        const next = keyOf(io.one(table, after ?? before ?? ""));
        if (!next) return () => undefined;
        let low = after ? next : "", high = after ? "" : next;
        // Its neighbour on the other side is of the whole table, also when a search hides it.
        for (const r of io.rows(table)) {
          if (r.id === id) continue;
          const k = keyOf(r);
          if (after ? k > low && (!high || k < high) : k < high && k > low) { if (after) high = k; else low = k; }
        }
        return set(id, AT, between(low, high));
      },
    };
  };
}

const r = String.raw;
const css = JSON.stringify(
  // style-ok: the made app's styles, in the kit's own sizes (kit.ts)
  ".mk-held{position:relative}.mk-grip{position:absolute;z-index:1;top:50%;display:grid;place-items:center;width:28px;height:28px;margin-top:-14px;padding:0;border:0;border-radius:8px;background:none;color:var(--muted);cursor:grab;opacity:.55;transition:opacity 150ms,background-color 150ms}.mk-grip svg,.mk-pinned svg{display:block;fill:currentColor}.mk-grip:hover,.mk-grip:focus-visible,.mk-grip[aria-expanded=true]{background:var(--accent-soft);color:var(--text);opacity:1}.mk-held:hover>.mk-grip{opacity:1}.mk-pinned>svg{display:inline-block;margin-inline-end:6px;vertical-align:-1px;color:var(--accent)}[data-over=top]{box-shadow:0 -2px var(--accent)}[data-over=bottom]{box-shadow:0 2px var(--accent)}[data-over=left]{box-shadow:-3px 0 var(--accent)}[data-over=right]{box-shadow:3px 0 var(--accent)}tr[data-over]{position:relative;z-index:1}.mk-ghost.mk-row{position:fixed;z-index:60;margin:0;border:1px solid var(--border);border-radius:var(--radius,8px);background:var(--card);color:var(--text);pointer-events:none;box-shadow:0 12px 40px rgba(0,0,0,.2);list-style:none}.mk-lifted{opacity:.4}.mk-put{position:fixed;z-index:60;display:grid;min-width:180px;padding:6px;border:1px solid var(--border);border-radius:12px;background:var(--card);box-shadow:0 12px 40px rgba(0,0,0,.14)}.mk-put>button{min-height:34px;padding:0 10px;border:0;border-radius:8px;background:none;color:var(--text);font:inherit;text-align:start;cursor:pointer}.mk-put>button:hover,.mk-put>button:focus-visible{outline:none;background:var(--accent-soft)}.mk-put>hr{width:100%;margin:6px 0;border:0;border-top:1px solid var(--border)}.mk-head{display:flex;align-items:center;justify-content:space-between;gap:12px}.mk-head>h2{min-width:0}.mk-pin{display:inline-flex;align-items:center;gap:6px}.mk-pin svg{fill:currentColor}.mk-pin[aria-pressed=true]{color:var(--accent)}@media (forced-colors:active){[data-over]{outline:2px solid Highlight}}",
);
/** A pin, and six dots to hold on to. */
const PIN = "M10.2 1.5 14.5 5.8 13.4 6.9 12.9 6.6 10.2 9.3 10.1 12.3 9 13.4 5.9 10.3 2.4 13.8 1.6 14.4 2.2 13.6 5.7 10.1 2.6 7 3.7 5.9 6.7 5.8 9.4 3.1 9.1 2.6Z";
const DOTS = "M5 2.5h2v2H5zm4 0h2v2H9zM5 7h2v2H5zm4 0h2v2H9zm-4 4.500h2v2H5zm4 0h2v2H9z";

export const HAND_PARTS: Readonly<Record<string, string>> = {
  // Remembers for each record which list it is shown in, so that whatever draws the row (everyday.ts longList) can dress it.
  miniHand: r`function miniHand(records, how) {
  const all = miniHand.all = miniHand.all || new WeakMap();
  for (const x of records) all.set(x, how);
}`,
  miniMark: r`function miniMark(d, label) {
  const s = miniEl("svg", null, null, { viewBox: "0 0 16 16", width: 14, height: 14, ...(label ? { role: "img", "aria-label": label } : { "aria-hidden": "true" }) });
  s.append(miniEl("path", null, null, { d }));
  return s;
}`,
  /** Says what was done, once with who else sees it. */
  miniTold: r`function miniTold(hand, text) {
  if (!hand.who() || miniTold.once) return text;
  miniTold.once = true;
  return text + ". Everyone in " + hand.who() + " sees this order.";
}`,
  /** Puts pinned records first, and the rest in the team's own order where "by hand" is picked. Else they stay as they came. "of" gives the group a record is in: groups stay where they are. */
  miniInOrder: r`function miniInOrder(records, hand, byHand, of) {
  const groups = new Map(), rows = records.map((x) => {
    const pin = hand.pinned(x.id), g = !pin && of ? of(x) : "";
    if (!pin && !groups.has(g)) groups.set(g, groups.size + 1);
    return { x, g: pin ? 0 : groups.get(g), k: byHand ? hand.key(x.id) : "" };
  });
  const text = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return rows.sort((a, b) => a.g - b.g || text(a.k, b.k) || (byHand ? text(a.x.id, b.x.id) : 0)).map((r) => r.x);
}`,
  /**
   * Dresses drawn rows: a pin before the name of a pinned one, and with how.on a handle to move each. rows: [element, record] of one
   * list, "all" every record it is about, also those not drawn yet; "more": they join the ones already there. how: { hand, on, name(record) }.
   */
  miniDress: r`function miniDress(el, rows, how, all, more) {
  const { hand, name } = how, list = how.on && rows.filter((x) => hand.may(x[1].id));
  const pins = rows.filter((x) => hand.pinned(x[1].id));
  if (!more) el.miniOrder = null;
  if (!pins.length && !list.length) return;
  miniCss("hand", ${css});
  for (const [n, x] of pins) {
    const walk = document.createTreeWalker(n, 4), title = name(x).trim();
    let t = walk.nextNode();
    while (t && t.data.trim() !== title) t = walk.nextNode();
    if (!t || !title) continue;
    const w = miniEl("span", "mk-pinned");
    t.replaceWith(w);
    w.append(miniMark("${PIN}", "Pinned"), t);
  }
  const cells = rows.map(([n]) => n.matches("tr") ? n.cells[0] : n), table = el.closest("table"), head = table && table.tHead && table.tHead.rows[0] && table.tHead.rows[0].cells[0];
  if (head) head.style.paddingInlineStart = how.on ? "40px" : "";
  if (!list.length) return;
  const pad = cells[0].isConnected ? parseFloat(getComputedStyle(cells[0]).paddingInlineStart) || 0 : 0, may = new Set(list.map((x) => x[0]));
  const s = el.miniOrder = { rows: more && el.miniOrder ? el.miniOrder.rows.concat(rows) : rows, how, all: all.map((x) => x.id), said: el.miniSaid = el.miniSaid || {} };
  // The ones of the same part: a pinned one stays among the pinned.
  const near = (id, ids) => ids.filter((i) => i !== id && hand.pinned(i) === hand.pinned(id));
  s.go = (id, at, key) => {
    const ids = near(id, s.all), was = s.all.filter((i) => hand.pinned(i) === hand.pinned(id)).indexOf(id), to = Math.max(0, Math.min(ids.length, at)), one = s.rows.find((x) => x[1].id === id);
    if (to === was || !one) return;
    miniMoved(s.said, { id, key, stays: () => false, text: miniTold(hand, name(one[1]) + " moved, " + (to + 1) + " of " + (ids.length + 1)), go: () => hand.move(id, ids[to - 1] || null, ids[to] || null) });
  };
  s.at = (id) => s.all.filter((i) => hand.pinned(i) === hand.pinned(id)).indexOf(id);
  rows.forEach(([n, x], i) => {
    const c = cells[i];
    c.classList.add("mk-held");
    c.style.paddingInlineStart = pad + 28 + "px";
    n.miniId = x.id;
    if (!may.has(n)) return;
    // A row that is a button itself takes no button inside.
    const b = miniEl(n.matches("button, a") ? "span" : "button", "mk-grip", null, { type: "button", role: "button", tabindex: "0", "aria-haspopup": "menu", "aria-label": "Move " + name(x), title: "Drag to move, or press", "data-k": "grip:" + x.id, "data-key": "grip " + x.id });
    b.style.insetInlineStart = Math.max(0, pad - 6) + "px";
    b.append(miniMark("${DOTS}"));
    b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); miniPut(el, b, x.id); });
    b.addEventListener("keydown", (e) => {
      const step = { ArrowUp: -1, ArrowDown: 1 }[e.key];
      if (e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); b.click(); }
      if (!step || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      e.stopPropagation();
      el.miniOrder.go(x.id, el.miniOrder.at(x.id) + step, true);
    });
    c.prepend(b);
  });
  if (el.miniDrags) return;
  el.miniDrags = true;
  let line = null;
  miniDrag(el, {
    pick: (t) => {
      const b = t.closest(".mk-grip"), at = b && el.miniOrder && el.miniOrder.rows.find((x) => x[0].contains(b));
      return at ? { el: b.parentElement, id: at[1].id } : null;
    },
    over: (e, d) => {
      const s = el.miniOrder;
      if (line) line.removeAttribute("data-over");
      line = null;
      d.ghost.classList.add("mk-row");
      if (!s) return null;
      const hand = s.how.hand, some = s.rows.filter((x) => x[1].id !== d.id && hand.pinned(x[1].id) === hand.pinned(d.id)).map((x) => ({ n: x[0], id: x[1].id, b: x[0].getBoundingClientRect() }));
      const off = (b) => Math.max(b.left - e.clientX, 0, e.clientX - b.right) + Math.max(b.top - e.clientY, 0, e.clientY - b.bottom) * 2;
      const to = some.sort((x, y) => off(x.b) - off(y.b))[0];
      if (!to || off(to.b) > 160) return null;
      const side = some.some((x) => x !== to && Math.abs(x.b.top - to.b.top) < 4), late = side ? (e.clientX > (to.b.left + to.b.right) / 2) !== (getComputedStyle(el).direction === "rtl") : e.clientY > (to.b.top + to.b.bottom) / 2;
      line = to.n;
      line.setAttribute("data-over", side ? (late !== (getComputedStyle(el).direction === "rtl") ? "right" : "left") : late ? "bottom" : "top");
      return { id: to.id, late };
    },
    drop: (d) => {
      const s = el.miniOrder;
      if (!s) return;
      const hand = s.how.hand, ids = s.all.filter((i) => i !== d.id && hand.pinned(i) === hand.pinned(d.id)), i = ids.indexOf(d.over.id);
      if (i >= 0) s.go(d.id, i + (d.over.late ? 1 : 0));
    },
  });
}`,
  /** What a handle offers to those who do not drag. */
  miniPut: r`function miniPut(el, b, id) {
  const s = el.miniOrder, hand = s.how.hand, x = s.rows.find((y) => y[1].id === id)[1], open = document.querySelector(".mk-put");
  if (open) open.remove();
  if (b.getAttribute("aria-expanded") === "true") { b.removeAttribute("aria-expanded"); return; }
  const m = miniEl("div", "mk-put", null, { role: "menu", "aria-label": "Move " + s.how.name(x) }), at = s.at(id), last = s.all.filter((i) => hand.pinned(i) === hand.pinned(id)).length - 1;
  const focus = () => { const n = [...document.querySelectorAll(".mk-grip")].find((g) => g.getAttribute("data-key") === "grip " + id); if (n) n.focus({ preventScroll: true }); };
  const away = (e) => { if (!m.contains(e.target) && !b.contains(e.target)) close(); };
  const close = (back) => {
    m.remove();
    b.removeAttribute("aria-expanded");
    document.removeEventListener("pointerdown", away, true);
    removeEventListener("scroll", close, true);
    removeEventListener("resize", close);
    if (back === true) focus();
  };
  const item = (text, run, no) => {
    if (no) return;
    const n = miniEl("button", "", text, { type: "button", role: "menuitem" });
    n.addEventListener("click", () => { close(); run(); setTimeout(focus, 30); });
    m.append(n);
  };
  item(hand.pinned(id) ? "Unpin" : "Pin to the top", () => miniPinned(hand, id, s.how.name(x)));
  if (last) m.append(miniEl("hr"));
  item("Move up", () => el.miniOrder.go(id, at - 1), at < 1);
  item("Move down", () => el.miniOrder.go(id, at + 1), at >= last);
  item("Move to the top", () => el.miniOrder.go(id, 0), at < 2);
  item("Move to the bottom", () => el.miniOrder.go(id, last), at >= last - 1);
  m.addEventListener("keydown", (e) => {
    const all = [...m.querySelectorAll("button")], i = all.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1 + all.length, Home: 0, End: all.length - 1 }[e.key];
    if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); close(true); }
    if (to === undefined) return;
    e.preventDefault();
    all[to % all.length].focus();
  });
  // Over a dialog, and out of what a table cuts off.
  (b.closest("dialog") || document.body).append(m);
  const r = b.getBoundingClientRect(), high = m.offsetHeight, wide = m.offsetWidth;
  m.style.top = Math.max(8, r.bottom + 6 + high > innerHeight ? r.top - high - 6 : r.bottom + 6) + "px";
  m.style.left = Math.max(8, Math.min(innerWidth - wide - 8, getComputedStyle(b).direction === "rtl" ? r.right - wide : r.left)) + "px";
  b.setAttribute("aria-expanded", "true");
  document.addEventListener("pointerdown", away, true);
  addEventListener("scroll", close, true);
  addEventListener("resize", close);
  m.querySelector("button").focus({ preventScroll: true });
}`,
  miniPinned: r`function miniPinned(hand, id, name, then) {
  const on = !hand.pinned(id);
  try { const back = hand.pin(id, on); undoToast(miniTold(hand, name + (on ? " pinned" : " unpinned")), () => { back(); if (then) then(); }); } catch (e) { undoToast(e.message); }
}`,
  /** The button that pins the record a page or a form is about. "used" says a list on this page shows pins; null where there is nothing to pin. */
  miniPin: r`function miniPin(table, id, name) {
  const hand = typeof mini !== "undefined" && mini.hand && (miniPin.used || {})[table] ? mini.hand(table) : null;
  if (!hand || !id || !hand.may(id)) return null;
  miniCss("hand", ${css});
  const b = miniEl("button", "button quiet mk-pin", null, { type: "button", "data-key": "pin " + id });
  const say = () => { const on = hand.pinned(id); b.hidden = !hand.may(id); b.setAttribute("aria-pressed", String(on)); b.replaceChildren(miniMark("${PIN}"), miniEl("span", "", on ? "Pinned" : "Pin")); b.title = on ? "Unpin" : "Pin to the top"; };
  b.addEventListener("click", () => { miniPinned(hand, id, name, say); say(); });
  b.miniSay = say;
  say();
  return b;
}`,
};

export const HAND_NEEDS: Readonly<Record<string, readonly string[]>> = {
  miniMark: ["miniEl"],
  miniDress: ["miniEl", "miniCss", "miniMark", "miniTold", "miniMoved", "miniDrag", "miniPut"],
  miniPut: ["miniEl", "miniPinned"],
  miniPinned: ["miniTold", "undoToast"],
  miniPin: ["miniEl", "miniCss", "miniMark", "miniPinned"],
};
