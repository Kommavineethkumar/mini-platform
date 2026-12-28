// Calm motion in a made app (docs/design/builder-app-kit.md, "Calm motion"): what a press did can be seen. A row that was added,
// changed, finished or brought back by Undo eases in where it now is, the rows around it glide to their new places, a tick settles
// and a bar moves on from where it was. An app writes nothing for it and draws its lists as it likes: most build every row again
// after each change, so the page is compared before and after a press, by what a row says and not by which element it is.
//
// - only after a press or a key of the person's, only when one to three rows differ, and never for a view, a filter or a search;
// - with the browser's own animations, over what the app drew: no class, no attribute and no style is left behind;
// - never for a person who wants no motion. `STILL_CSS` is that rule for everything else that moves in the page: Mini's own Motion
//   setting (Settings, General) as an installed app hears it (installedRuntime.ts), and the computer's where Mini follows it.
// Pure: no DOM, no Preact. `bootCalm` is serialised into the page and uses nothing from outside itself.

const STILL = "animation-duration:1ms!important;animation-delay:0s!important;animation-iteration-count:1!important;transition-duration:1ms!important;transition-delay:0s!important;scroll-behavior:auto!important"; // style-ok: stops all motion in the made app's own page
const all = (root: string) => ["", "::before", "::after", "::backdrop"].map((part) => `${root} *${part}`).join(",");
/** Stops everything that moves. "Full" in Mini's settings wins over the computer's own setting, as in Mini itself. */
export const STILL_CSS: readonly string[] = [
  `:root[data-motion="reduced"],${all(':root[data-motion="reduced"]')}{${STILL}}`,
  `@media (prefers-reduced-motion:reduce){:root:not([data-motion="full"]),${all(':root:not([data-motion="full"])')}{${STILL}}}`,
];

/** How a dialog, a menu and a view open. */
export const OPEN_CSS: readonly string[] = [
  ".dialog[open]{animation:kit-open 200ms cubic-bezier(.2,.8,.2,1)}", // style-ok: motion in the made app's own page
  ".dialog[open]::backdrop{animation:kit-fade 200ms ease-out}", // style-ok: motion in the made app's own page
  ".menu-list{animation:kit-open 130ms cubic-bezier(.2,.8,.2,1)}", // style-ok: motion in the made app's own page
  ":is(.page>section,section[data-tab]){animation:kit-fade 180ms ease-out}", // style-ok: motion in the made app's own page
  "@keyframes kit-open{from{opacity:.2;transform:translateY(8px) scale(.985)}}",
  "@keyframes kit-fade{from{opacity:.2}}",
];

export const CALM = {
  /** What counts as a row of a list. */
  rows: ".item,.tile,.mk-card,tbody>tr,:is(li,div,article)[data-id]",
  ticks: 'input[type="checkbox"],[role="checkbox"],[role="switch"],[aria-pressed]',
  /** A share that is done, as a line: `--v` from 0 to 1, or a width in %. */
  bars: ".meter-bar,.bar-track>i",
  /** Pressing one of these shows other rows: nothing in them is new. */
  views: '[role="tab"],[role="radio"],[role="option"],[role="menuitemradio"],[aria-haspopup],[aria-expanded],nav,summary,input:not([type="checkbox"],[type="submit"],[type="button"]),.view-tabs,.mk-pick,.pager',
  /** More rows than this on the page, or more of them that differ after a press, and nothing moves. */
  most: 250,
  few: 3,
  /** How long after a press what changes is taken as its doing: a save may take a moment. */
  waitMs: 900,
  moveMs: 260,
  washMs: 900,
  /** A row that goes further than this eases in where it lands. */
  farPx: 420,
};

/** The source for the page. */
export const calmBootSource = (): string => `(${bootCalm.toString()})(window,${JSON.stringify(CALM)});\n`;

interface Row { el: HTMLElement; key: string; text: string; list: Element | null; x: number; y: number; h: number }
interface Look { where: string; rows: Row[]; byKey: Map<string, Row>; on: Set<string>; bars: Map<string, { el: HTMLElement; v: number }> }

/** `theirs`: whether an event is the person's own (what a script presses in a try-out is not). */
export function bootCalm(win: Window & typeof globalThis, c: typeof CALM, theirs: (e: Event) => boolean = (e) => e.isTrusted): void {
  const doc = win.document, root = doc.documentElement;

  // An app's own script asks the browser whether to hold still. It hears Mini's setting where the person chose one there.
  const media = typeof win.matchMedia === "function" ? win.matchMedia.bind(win) : null;
  if (media) {
    const said = (query: string) => {
      const mine = root.getAttribute("data-motion");
      if (mine !== "reduced" && mine !== "full") return query;
      return query.replace(/\(\s*prefers-reduced-motion\s*(?::\s*([\w-]+)\s*)?\)/gi, (_, want?: string) => ((want ?? "reduce").toLowerCase() === "reduce") === (mine === "reduced") ? "(min-width:0px)" : "(max-width:0px)");
    };
    win.matchMedia = (query: string) => {
      const list = media(query);
      if (/prefers-reduced-motion/i.test(query)) try { Object.defineProperty(list, "matches", { configurable: true, get: () => media(said(query)).matches }); } catch { /* as the browser says it */ }
      return list;
    };
  }
  if (typeof win.MutationObserver !== "function" || typeof win.Element.prototype.animate !== "function") return;

  // Read from what the page's styles come to, so every way to stop motion counts, also the one that keeps a tested page still.
  const still = () => doc.hidden || !doc.body || Number.parseFloat(win.getComputedStyle(doc.body).animationDuration) === 0.001;
  const running = new Set<Animation>();
  const play = (el: Element, frames: Keyframe[], ms: number, at: number, more: KeyframeAnimationOptions = {}) => {
    if (at >= ms) return;
    const a = el.animate(frames, { duration: ms, easing: "cubic-bezier(.2,.8,.2,1)", ...more });
    if (at > 0) a.currentTime = at;
    running.add(a);
    a.onfinish = a.oncancel = () => running.delete(a);
  };

  const chosen = (el: Element) => el.getAttribute("aria-current") === "true" || el.getAttribute("aria-selected") === "true";
  const look = (): Look | null => {
    const found = doc.querySelectorAll<HTMLElement>(c.rows);
    if (found.length > c.most) return null;
    const rows: Row[] = [], byKey = new Map<string, Row>(), on = new Set<string>(), bars: Look["bars"] = new Map(), at = new Map<Element | null, DOMRect | undefined>();
    for (const el of found) {
      const box = el.getBoundingClientRect(), list = el.parentElement;
      if (!box.width || list?.closest(c.rows)) continue;
      // Its place in its list: what comes and goes above the list moves the list as one, and that is not the row's doing.
      if (!at.has(list)) at.set(list, list?.getBoundingClientRect());
      const text = (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 400), id = el.dataset.id || el.dataset.k || el.id;
      let key = id ? `#${id}` : text;
      for (let n = 2; byKey.has(key); n++) key = `${id ? `#${id}` : text} ${n}`;
      const row = { el, key, text, list, x: box.left - (at.get(list)?.left ?? 0), y: box.top - (at.get(list)?.top ?? 0), h: box.height };
      rows.push(row);
      byKey.set(key, row);
      if (chosen(el)) on.add(key);
    }
    const nth = new Map<string, number>();
    for (const el of doc.querySelectorAll<HTMLElement>(c.bars)) {
      // By the words of its row, without the numbers, which move with the bar.
      const name = (el.closest(c.rows)?.textContent ?? el.getAttribute("aria-label") ?? "").replace(/[\d.,%\s]+/g, " ").slice(0, 200), n = nth.get(name) ?? 0;
      nth.set(name, n + 1);
      bars.set(`${name} ${n}`, { el, v: Number.parseFloat(el.style.getPropertyValue("--v")) || Number.parseFloat(el.style.width) / 100 || 0 });
    }
    // The view and the record that are open: with another one open, everything is other content and nothing in it is new.
    const where = [...doc.querySelectorAll<HTMLElement>("section[data-tab],.page>section,.panes")].map((el) => (el.hidden ? "" : `${el.dataset.tab ?? el.id} ${el.dataset.view ?? ""}`)).join("|");
    return { where, rows, byKey, on, bars };
  };

  let was: Look | null = null, tick: { key: string; n: number; el: Element } | null = null, end = 0, begun = new Map<string, number>();
  const rowOf = (l: Look, el: Element) => l.rows.find((r) => r.el.contains(el));
  const isOn = (el: Element) => (el as HTMLInputElement).checked === true || el.getAttribute("aria-checked") === "true" || el.getAttribute("aria-pressed") === "true";
  /** How far into its motion something is: an app that draws twice for one press does not start it again. */
  const since = (what: string) => {
    const now = win.performance.now();
    if (!begun.has(what)) begun.set(what, now);
    return now - (begun.get(what) as number);
  };

  const settle = (el: Element) => {
    // A whole card can be the button: then the mark in it settles, not the card.
    const mark = el.getBoundingClientRect().width > 56 ? el.querySelector("svg") : el;
    if (mark && isOn(el)) play(mark, [{ transform: "scale(.78)" }, { transform: "scale(1.06)", offset: 0.6 }, { transform: "scale(1)" }], 240, since("tick"));
  };

  const show = () => {
    if (!was || still()) return;
    for (const a of running) a.cancel();
    const before = was, now = look();
    if (!now || now.where !== before.where || now.rows.some((r) => chosen(r.el) && before.byKey.has(r.key) && !before.on.has(r.key))) return;
    if (tick) {
      const row = tick.key ? now.byKey.get(tick.key) : null, el = tick.el.isConnected ? tick.el : row?.el.querySelectorAll(c.ticks)[tick.n];
      if (el) settle(el);
    }
    for (const [name, bar] of now.bars) {
      const old = before.bars.get(name);
      // A bar that is still the same element moves by itself (kitLook.ts).
      if (!old || old.el === bar.el || old.v === bar.v || before.bars.size !== now.bars.size) continue;
      if (bar.el.matches(".meter-bar")) play(bar.el, [{ transform: `scaleX(${Math.min(1, Math.max(0, old.v))})` }, {}], 400, since(`bar ${name}`), { pseudoElement: "::before" });
      else if (bar.v) {
        const transformOrigin = win.getComputedStyle(bar.el).direction === "rtl" ? "right" : "left";
        play(bar.el, [{ transform: `scaleX(${old.v / bar.v})`, transformOrigin }, { transform: "none", transformOrigin }], 400, since(`bar ${name}`));
      }
    }

    let came = now.rows.filter((r) => !before.byKey.has(r.key));
    const went = before.rows.filter((r) => !now.byKey.has(r.key));
    const from = new Map<Row, Row>();
    for (const r of now.rows) { const old = before.byKey.get(r.key); if (old) from.set(r, old); }
    const changed = now.rows.filter((r) => { const old = from.get(r); return old && old.text !== r.text; });
    // One row went and one came: the same one, that says something else now.
    if (came.length === 1 && went.length === 1) {
      from.set(came[0] as Row, went[0] as Row);
      changed.push(came[0] as Row);
      came = [];
    }
    // More went at once, as the examples do when the first thing of the person's own is added: that one alone is shown.
    const alone = went.length > c.few;
    if (came.length > (alone ? 1 : c.few)) return;

    // The list a row stood in, also when the app has built that list again: the old one it holds the largest part of.
    const votes = new Map<Element | null, Map<Element | null, number>>();
    for (const [r, old] of from) {
      const v = votes.get(r.list) ?? new Map<Element | null, number>();
      votes.set(r.list, v.set(old.list, (v.get(old.list) ?? 0) + 1));
    }
    const lists = new Map<Element | null, number>();
    for (const r of before.rows) lists.set(r.list, (lists.get(r.list) ?? 0) + 1);
    const share = ([list, n]: [Element | null, number]) => n / (lists.get(list) ?? 1) + n / 1000;
    const stays = (r: Row, old: Row) => r.list === old.list || (!lists.has(r.list) && !old.list?.isConnected && [...(votes.get(r.list) ?? [])].sort((a, b) => share(b) - share(a))[0]?.[0] === old.list);
    const seen = (r: Row) => { const b = r.el.getBoundingClientRect(); return b.bottom > 0 && b.top < win.innerHeight; };
    const arrive: Row[] = [...came];
    let moved = 0;
    for (const [r, old] of alone ? [] : from) {
      const dx = old.x - r.x, dy = old.y - r.y;
      if (!stays(r, old)) { arrive.push(r); continue; }
      if (Math.hypot(dx, dy) < 2) continue;
      moved++;
      if (!seen(r)) continue;
      if (Math.hypot(dx, dy) > c.farPx) arrive.push(r);
      else play(r.el, [{ transform: `translate(${dx}px,${dy}px)` }, {}], c.moveMs, since(`move ${r.key}`));
    }
    if (arrive.length > c.few) return;
    for (const r of arrive) if (seen(r) && !r.el.hasAttribute("data-new")) play(r.el, [{ opacity: 0, transform: "translateY(-6px)" }, {}], c.moveMs, since(`new ${r.key}`));
    // The one row this was about is lit for a moment. With more than one, or when only the order changed, none is.
    const about = [...new Set([...arrive, ...changed])];
    const one = about.length === 1 && (moved || came.length || changed.length) ? about[0] as Row : null;
    if (one && seen(one)) {
      const wash = "color-mix(in srgb,var(--accent) 12%,var(--card,transparent))";
      // As the chosen row of a list is drawn: a little wider than its words, with round ends.
      play(one.el, [one.el.matches(".item") ? { backgroundColor: wash, borderRadius: "12px", boxShadow: `-8px 0 ${wash},8px 0 ${wash}` } : { backgroundColor: wash }, {}], c.washMs, since("wash"), { easing: "ease-out" }); // style-ok: as the chosen row in the made app's own page
    }
  };

  const seenChange = new win.MutationObserver(show);
  const press = (e: Event) => {
    const el = e.target instanceof win.Element ? e.target : null;
    if (!el || !theirs(e)) return;
    if (e instanceof win.KeyboardEvent) {
      const field = el.matches("input,textarea,select,[contenteditable]");
      if (!(e.key === "Enter" || ((e.key === "Delete" || e.key === "Backspace") && !field) || (e.key.toLowerCase() === "z" && (e.ctrlKey || e.metaKey) && !field))) return;
    } else if (e.type === "change" ? !el.matches("select") || !el.closest(c.rows) : !!el.closest(c.views)) return;
    if (still()) return;
    // A field that Enter was pressed in is no filter: the press may send its form.
    was = look();
    tick = null;
    begun = new Map();
    if (!was) return;
    const box = el.closest(c.ticks) ?? el.closest("label")?.querySelector(c.ticks);
    if (box) {
      const row = rowOf(was, box);
      tick = { key: row?.key ?? "", n: row ? [...row.el.querySelectorAll(c.ticks)].indexOf(box) : 0, el: box };
      // The browser has already set a box of its own by now, and an app may draw nothing after it.
      if (box.matches("input")) settle(box);
    }
    seenChange.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-checked", "aria-pressed"] });
    win.clearTimeout(end);
    end = win.setTimeout(() => { seenChange.disconnect(); was = tick = null; }, c.waitMs);
  };
  for (const type of ["click", "keydown", "change"]) win.addEventListener(type, press, true);
}
