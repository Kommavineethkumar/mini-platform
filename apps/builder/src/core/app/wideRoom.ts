// What a made app does with a wide window (docs/design/builder-room.md "A wide window"). Two parts:
//
// 1. `WIDE_CSS`, near the end of the kit of every app made since styles: a page with a list and its open record, many lanes, a table
//    of many columns or a drawing takes more of the window, and running text in it keeps a width that reads well. A page with one
//    column stays as narrow as it was: longer lines would only be harder to read.
// 2. `bootBeside`, in the page of every app that keeps records: a dialog that shows one record stands beside the page and not over
//    it, while there is room for both. The list stays in sight and can be used: another press there opens the next record.
//
// Neither changes a window up to about 1160 px. Breakpoints come later with larger text (textRoom.ts), and so does `bootBeside`.
// Pure: no DOM at module level, no Preact. `bootBeside` is serialised into the page and uses nothing from outside itself.

const WIDE = "@media (min-width:1200px)";
/** By the page's own measure (`--page-max`, kit.ts), so what an app says of its page still wins. */
const page = (has: string, most: number) => `.page:where(${has}){--page-max:${most}px}`;

export const WIDE_CSS: readonly string[] = [
  `${WIDE}{${[
    page(":has(.dash)", 1200),
    page(":has(.panes,.lane:nth-child(4),.data-table th:nth-child(7),.workspace)", 1440),
    // With views to choose from, a list in one of them would be too wide, and a page that changes its width at a press jumps.
    page(":has(.lane:nth-child(6)):not(:has([role=tab]))", 1720),
    ".panes:where(:has(>.pane-index+.pane-detail)){grid-template-columns:minmax(300px,1fr) minmax(0,1.8fr)}",
    ":where(.pane-detail) :where(p,.long){max-width:75ch}",
    // A ready-made app (ready/app.txt) with a board or a month beside the open record.
    ".page.beside.broad{grid-template-columns:minmax(0,5fr) minmax(380px,3fr)}",
    ".broad .lanes.mk-lanes .lane{flex-basis:176px}",
  ].join("")}}`,
  // An open record that is longer than the window scrolls by itself, so its end is in reach from anywhere in a long list. Only then
  // (`bootBeside` marks it): a menu at the foot of a short one is not cut off.
  "@media (min-width:761px){.pane-detail[data-mini-tall]{max-height:calc(100vh - 32px);overflow-y:auto}}",
];

/** Stands `dialog` beside the page and opens it. False: there is no room, and it is for the caller to open it over the page. */
export type Beside = (dialog: HTMLDialogElement, id?: string, still?: boolean) => boolean;

/**
 * Serialised into a made app's page. The answer is `mini.beside(dialog, id, still)`: `id` is the record it shows, whose row is marked
 * in the list, and `still` leaves the keyboard where it is. What opens next takes its place. The dialog is asked to go with a
 * `cancel` event, as Escape asks one that is over the page, so both ways out are the same code.
 */
export function bootBeside(win: Window & typeof globalThis): Beside {
  const doc = win.document, root = doc.documentElement;
  const ROW = "li,tr,.item,.tile";
  let now: { d: HTMLDialogElement; id: string; from: HTMLElement | null; row: string } | null = null;
  let seen: MutationObserver | null = null, swap = false;
  const text = () => Math.max(1, Number.parseFloat(root.style.getPropertyValue("--text-scale")) || 1);
  const wide = () => Math.round(Math.min(440 * text(), win.innerWidth * 0.36));
  const shown = (e: Element | null) => !!e && e.getClientRects().length > 0;
  const room = () => {
    // A list and its open record are side by side already: a third column needs a very wide window.
    const two = Array.from(doc.querySelectorAll(".panes")).some((p) => shown(p.querySelector(".pane-index")) && shown(p.querySelector(".pane-detail")));
    // Views down the side (kitFrame.ts) keep a strip of symbols beside an open record.
    const side = shown(doc.querySelector(".page>.view-tabs.side")) && win.innerWidth >= 1000 * text() ? 90 : 0;
    return win.innerWidth - wide() - 16 - side >= (two ? 1080 : 720) * text();
  };
  /** The id of the record a row is for, as Mini's blocks (longList, board) or the app wrote it. */
  const idOf = (row: Element | null | undefined) => String((row as { miniId?: unknown } | null | undefined)?.miniId ?? row?.getAttribute("data-id") ?? row?.querySelector("[data-id]")?.getAttribute("data-id") ?? "");
  const unmark = () => {
    for (const e of Array.from(doc.querySelectorAll("[data-mini-on]"))) { e.removeAttribute("data-mini-on"); e.removeAttribute("aria-current"); }
  };
  /** A list that is drawn again has new rows. */
  const mark = () => {
    if (!now) return;
    const { d, id, row, from } = now;
    const rows = Array.from(doc.querySelectorAll(ROW)).filter((e) => !d.contains(e));
    const of = (it: string) => (it === "" ? [] : rows.filter((e) => idOf(e) === it));
    let on = of(id);
    if (on.length === 0) on = of(row);
    if (on.length === 0 && from?.isConnected) { const e = from.closest(ROW); if (e && !d.contains(e)) on.push(e); }
    unmark();
    for (const e of on) if (!e.hasAttribute("aria-current")) { e.setAttribute("aria-current", "true"); e.setAttribute("data-mini-on", ""); }
  };
  const PLACE = ["position", "inset", "margin", "width", "max-width", "max-height", "overflow", "z-index"];
  const lay = (d: HTMLDialogElement) => {
    const rtl = win.getComputedStyle(root).direction === "rtl";
    const at = ["fixed", rtl ? "16px auto auto 16px" : "16px 16px auto auto", "0", `${wide()}px`, "none", "calc(100vh - 32px - var(--mini-dock,0px))", "auto", "39"];
    PLACE.forEach((k, i) => { d.style.setProperty(k, at[i] ?? ""); });
    root.style.setProperty("padding-inline-end", `${wide() + 16}px`);
    root.toggleAttribute("data-mini-narrowed", win.innerWidth < 1720 * text());
  };
  const free = (d: HTMLDialogElement) => {
    for (const k of PLACE) d.style.removeProperty(k);
    d.removeAttribute("data-mini-beside");
    root.style.removeProperty("padding-inline-end");
    root.removeAttribute("data-mini-narrowed");
    seen?.disconnect();
    unmark();
    now = null;
  };
  const gone = (d: HTMLDialogElement) => {
    if (!now || now.d !== d || (d.open && d.isConnected)) return;
    const { from, id } = now, active = doc.activeElement;
    free(d);
    // The browser gives the keyboard back to what had it before, which is another row when this one took the place of the last.
    if (swap || (active && active !== doc.body && !active.closest(ROW))) return;
    // The row it was opened from may have been drawn again since: its button is the same one to a person.
    const row = from?.isConnected ? null : Array.from(doc.querySelectorAll(ROW)).find((e) => idOf(e) === id);
    (from?.isConnected ? from : row?.querySelector<HTMLElement>("button,a[href]"))?.focus({ preventScroll: true });
  };
  const ask = (d: HTMLDialogElement) => { d.dispatchEvent(new win.Event("cancel", { cancelable: true })); gone(d); };
  doc.addEventListener("keydown", (e) => {
    if (!now || e.key !== "Escape" || e.defaultPrevented || doc.querySelector("dialog:modal")) return;
    const to = e.target as Element | null;
    // Escape in a search beside it clears the search.
    if (!to || (!now.d.contains(to) && to.matches?.("input,textarea,select,[contenteditable]"))) return;
    e.preventDefault();
    ask(now.d);
  });
  win.addEventListener("resize", () => {
    if (!now) return;
    const { d } = now;
    if (room()) return lay(d);
    // The window became smaller: the same dialog, over the page.
    const inner = d.getRootNode() as Document | ShadowRoot, held = inner.activeElement as HTMLElement | null;
    free(d);
    d.removeAttribute("open");
    d.showModal();
    if (held && d.contains(held)) held.focus();
  });
  // The open record of a page with a list beside it.
  const tall = (pane: HTMLElement) => {
    const name = () => pane.querySelector("h1,h2,h3")?.textContent ?? "";
    let was = name();
    const look = () => {
      pane.toggleAttribute("data-mini-tall", pane.scrollHeight > win.innerHeight - 32);
      // Another record starts at its top.
      if (was !== (was = name())) pane.scrollTop = 0;
    };
    new MutationObserver(look).observe(pane, { childList: true, subtree: true, characterData: true });
    win.addEventListener("resize", look);
    look();
  };
  const start = () => { for (const pane of Array.from(doc.querySelectorAll<HTMLElement>(".panes>.pane-detail"))) tall(pane); };
  if (typeof MutationObserver === "function") {
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", start, { once: true });
    else start();
  }
  return (d, id = "", still = false) => {
    if (typeof d.show !== "function" || !room() || doc.querySelector("dialog:modal")) return false;
    const active = doc.activeElement as HTMLElement | null;
    // Asked twice: one that was being changed first goes back to what it showed.
    swap = true;
    for (let n = 0; n < 2 && now && now.d !== d && now.d.open; n++) ask(now.d);
    if (now && now.d !== d) free(now.d);
    swap = false;
    const from = active && active !== doc.body && active.isConnected && !active.closest("dialog:not([open])") ? active : null;
    now = { d, id, from, row: idOf(from?.closest(ROW)) };
    lay(d);
    d.setAttribute("data-mini-beside", "");
    if (still) d.open = true;
    else d.show();
    d.addEventListener("close", () => gone(d), { once: true });
    if (typeof MutationObserver === "function") {
      seen ??= new MutationObserver(() => { if (now && !now.d.isConnected && !(now.d.getRootNode() as ShadowRoot).host?.isConnected) gone(now.d); else mark(); });
      seen.observe(doc.body, { childList: true, subtree: true });
    }
    mark();
    // The page is less wide now: the one that was pressed is kept in sight.
    const on = doc.querySelector<HTMLElement>("[data-mini-on]");
    if (shown(on)) on?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    return true;
  };
}
