// Labs, Ask from where it asked, round sixty-two: the control that started a download keeps a small mark (core/askDownload.ts has
// the rules). Round fifty-eight named that control in the note and in site information, and round sixty in the Downloads list; the
// page itself showed nothing on it. Now, when the Browser found what was pressed as the download arrived (askDownload.ts,
// askEarly's `identifyEarly`), the page script leaves round thirty-one's chip on that control, in its quiet grey with Mini's
// download glyph (core/askBeforeMark.ts `glyphs`, `quiet`), at the box the look found.
//
// When: the switch on, the tab not private, a control found (never an embedded frame or nothing), the page's own origin.
// How long: while site information lists the download (askWhere.ts `downloadFroms`: the tab still on that page, the switch on); the
// page script also takes it down when the page moves or the control leaves. One chip per control (a second download from the same
// button replaces the first) and at most four per tab. It only shows: it ignores the pointer, answers nothing, holds or blocks
// nothing, and is never stored.
import { effect, untracked } from "@preact/signals";
import { askWhereOn, downloadFroms } from "./askWhere";
import type { AskAnchor } from "./core/askAnchor";
import { clearMarkScript } from "./core/askAnchor";
import { beforeMarkDrawn, beforeMarkId, beforeMarkScript } from "./core/askBeforeMark";
import { DOWNLOAD_BUTTON_MARKS_PER_TAB, DOWNLOAD_GLYPH, downloadButtonHolds, downloadButtonRequest, sameControlBox } from "./core/askDownload";

type Run = (tabId: string, script: string) => Promise<unknown>;

/** The tab the download started on: what the chip needs of it. */
export interface DownloadTab { id: string; url: string; private?: boolean }

interface ButtonMark { id: string; rowId: string; tabId: string; pageUrl: string; box: AskAnchor["box"]; run: Run }

const marks = new Map<string, ButtonMark>();
let watching = false;

const quiet = (p: Promise<unknown> | undefined) => { void p?.catch(() => {}); };
const pageOrigin = (url: string) => { try { const u = new URL(url); return u.protocol === "http:" || u.protocol === "https:" ? u.origin : ""; } catch { return ""; } };

function drop(m: ButtonMark) {
  marks.delete(m.id);
  try { quiet(m.run(m.tabId, clearMarkScript(m.id))); } catch { /* the tab is gone */ }
}

function sweep() {
  const on = askWhereOn.peek();
  const list = downloadFroms.peek();
  for (const m of [...marks.values()]) if (!on || !downloadButtonHolds(list, m)) drop(m);
}

function watch() {
  if (watching) return;
  watching = true;
  // askWhere.ts drops a download's entry when its tab closes or leaves the page (pages.ts `endFinishedTasks`), and all of them
  // when the switch goes off; the chip follows.
  effect(() => { void askWhereOn.value; void downloadFroms.value; untracked(sweep); });
}

/**
 * A download was just noted as started from `tab` (askDownload.ts): leave the chip on the control found pressed. `run` runs the
 * page script on a tab (pages.ts `evalIn`). Resolves true when drawn. Never throws.
 */
export async function markDownloadButton(tab: DownloadTab, rowId: string, anchor: AskAnchor | null, run: Run): Promise<boolean> {
  if (!askWhereOn.peek() || tab.private || anchor?.kind !== "element") return false;
  const origin = pageOrigin(tab.url);
  if (!origin) return false;
  const m: ButtonMark = { id: beforeMarkId(downloadButtonRequest(rowId)), rowId, tabId: tab.id, pageUrl: tab.url, box: anchor.box, run };
  if (!downloadButtonHolds(downloadFroms.peek(), m)) return false;
  let raw: unknown;
  try {
    raw = await run(tab.id, beforeMarkScript({ requestId: downloadButtonRequest(rowId), origin, perms: [], decision: "allow", glyphs: [DOWNLOAD_GLYPH], quiet: true, at: anchor.box, name: anchor.name }));
  } catch { return false; }
  if (!beforeMarkDrawn(raw)) return false;
  // One chip per control: a second download from the same button takes the first one's place.
  for (const x of [...marks.values()]) if (x.id !== m.id && x.tabId === tab.id && x.pageUrl === tab.url && sameControlBox(x.box, m.box)) drop(x);
  const mine = [...marks.values()].filter((x) => x.tabId === tab.id && x.id !== m.id);
  for (const x of mine.slice(0, Math.max(0, mine.length - (DOWNLOAD_BUTTON_MARKS_PER_TAB - 1)))) drop(x);
  marks.set(m.id, m);
  if (!watching) watch();
  // The tab may have moved on, or the switch gone off, while the page drew it.
  sweep();
  return marks.has(m.id);
}

/** The download chips still on their pages (tests). */
export const downloadButtonMarks = () => [...marks.values()].map((m) => ({ id: m.id, rowId: m.rowId, tabId: m.tabId }));
/** Tests: start over. */
export function resetDownloadButtonMarksForTests(): void { marks.clear(); }
