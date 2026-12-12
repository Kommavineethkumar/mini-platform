// Labs, Ask from where it asked, round fifty-seven: the control that opened a pop-up keeps a small mark (core/askPopup.ts has the
// rules and words). Round fifty-four marked the pop-up's own address; the opener page showed nothing on the control that did it.
// Now, when the Browser found what was pressed as the pop-up arrived (askPopup.ts, askEarly's `identifyEarly`), the page script
// leaves round thirty-one's chip on that control, in its quiet grey with the pop-out glyph (core/askBeforeMark.ts `glyphs`,
// `quiet`), at the box the look found.
//
// When: the switch on, the opener not private, a control found (never an embedded frame or nothing), the opener page's own origin.
// How long: while the pop-up's entry is kept (askWhere.ts `popupFroms`: the pop-up tab still open, the switch on) and the opener is
// still on the page it was drawn on; the page script also takes it down when the page moves or the control leaves. At most four per
// tab. It only shows: it ignores the pointer, answers nothing, holds or blocks nothing, and is never stored.
import { effect, untracked } from "@preact/signals";
import { askWhereOn, popupFroms } from "./askWhere";
import type { AskAnchor } from "./core/askAnchor";
import { clearMarkScript } from "./core/askAnchor";
import { beforeMarkDrawn, beforeMarkId, beforeMarkScript } from "./core/askBeforeMark";
import { POPUP_GLYPH, POPUP_OPENER_MARKS_PER_TAB, popupOpenerHolds, popupOpenerRequest } from "./core/askPopup";

type Run = (tabId: string, script: string) => Promise<unknown>;

/** The page that opened the pop-up: what the chip needs of it. */
export interface OpenerTab { id: string; url: string; private?: boolean }

interface OpenerMark { id: string; popupTabId: string; openerTabId: string; openerUrl: string; run: Run }

const marks = new Map<string, OpenerMark>();
let watching = false;

const quiet = (p: Promise<unknown> | undefined) => { void p?.catch(() => {}); };
const pageOrigin = (url: string) => { try { const u = new URL(url); return u.protocol === "http:" || u.protocol === "https:" ? u.origin : ""; } catch { return ""; } };

function drop(m: OpenerMark) {
  marks.delete(m.id);
  try { quiet(m.run(m.openerTabId, clearMarkScript(m.id))); } catch { /* the tab is gone */ }
}

function sweep() {
  const on = askWhereOn.peek();
  const list = popupFroms.peek();
  for (const m of [...marks.values()]) if (!on || !popupOpenerHolds(list, m)) drop(m);
}

function watch() {
  if (watching) return;
  watching = true;
  effect(() => { void askWhereOn.value; void popupFroms.value; untracked(sweep); });
}

/**
 * A pop-up was just noted as opened from `opener` (askPopup.ts): leave the chip on the control found pressed. `run` runs the page
 * script on a tab (pages.ts `evalIn`). Resolves true when drawn. Never throws.
 */
export async function markPopupOpener(opener: OpenerTab, popupTabId: string, anchor: AskAnchor | null, run: Run): Promise<boolean> {
  if (!askWhereOn.peek() || opener.private || anchor?.kind !== "element") return false;
  const origin = pageOrigin(opener.url);
  if (!origin) return false;
  const m: OpenerMark = { id: beforeMarkId(popupOpenerRequest(popupTabId)), popupTabId, openerTabId: opener.id, openerUrl: opener.url, run };
  if (!popupOpenerHolds(popupFroms.peek(), m)) return false;
  let raw: unknown;
  try {
    raw = await run(opener.id, beforeMarkScript({ requestId: popupOpenerRequest(popupTabId), origin, perms: [], decision: "allow", glyphs: [POPUP_GLYPH], quiet: true, at: anchor.box, name: anchor.name }));
  } catch { return false; }
  if (!beforeMarkDrawn(raw)) return false;
  const mine = [...marks.values()].filter((x) => x.openerTabId === opener.id && x.id !== m.id);
  for (const x of mine.slice(0, Math.max(0, mine.length - (POPUP_OPENER_MARKS_PER_TAB - 1)))) drop(x);
  marks.set(m.id, m);
  if (!watching) watch();
  // The pop-up may have closed, or the switch gone off, while the page drew it.
  sweep();
  return marks.has(m.id);
}

/** The tabs changed (pages.ts): a chip goes when its opener closes or moves to another page. */
export function endPopupOpenerMarks(tabs: readonly { id: string; url: string }[]): void {
  if (marks.size === 0) return;
  const byId = new Map(tabs.map((t) => [t.id, t.url]));
  for (const m of [...marks.values()]) if (byId.get(m.openerTabId) !== m.openerUrl) drop(m);
}

/** The opener chips still on their pages (tests). */
export const popupOpenerMarks = () => [...marks.values()].map((m) => ({ id: m.id, popupTabId: m.popupTabId, openerTabId: m.openerTabId }));
/** Tests: start over. */
export function resetPopupOpenerMarksForTests(): void { marks.clear(); }
