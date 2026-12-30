// Picking several parts of the tab in front at once, the live half (the page script is core/partsPicker.ts). It says what is taken
// while the person picks and ends when they do, when the page moves on, or when whoever started it stops it. What the parts are
// for is the caller's: live cards (cardParts.ts) are the first.
//
// One pick at a time in this view, together with the one-part picker (elementPop.ts), so that no click means two things.
import { PICKER_OUTLINE, PICKER_SAY, PICKER_STOP, PICKER_WIDEN, parsePicker, partsPickerScript, pickerDropScript, pickerKeyScript, type PickerState } from "./core/partsPicker";
import { isWebUrl } from "./core/url";
import { claimPick } from "./elementPop";
import { evalIn, pages } from "./pages";
import { tabs } from "./state";

export const PICKER_POLL_MS = 200;

export interface PartsPick {
  /** Let one go, by its place. */
  drop(path: string): void;
  /** The one taken last becomes the part around it. */
  widen(): void;
  /** The page with the first part marked in it, for `treeOfAnswer` (core/pagePartTree.ts); null when the page is gone. */
  outline(): Promise<unknown>;
  /** `each`: press a key on the page's behalf (an arrow, Enter, Escape). */
  key(k: string): void;
  /** Take the outlines away. `onEnd` is not called for it. */
  stop(): void;
}
export interface PartsPickOptions {
  max: number;
  /** One line shown on the page while picking. */
  tip: string;
  /** Also what stands inside the page's components and its own frames. A part's `path` is then only its name here, for `drop`. */
  deep?: boolean;
  /** Room for one: the next part takes the place of the last. */
  one?: boolean;
  /** Start with the part at this point of the page (page coordinates, as a right-click has them). */
  at?: { x: number; y: number };
  /** One after another: a press hands its part over at once (core/partsPicker.ts). */
  each?: boolean;
  /** The caller may work in a private tab: it keeps nothing of it. */
  privateToo?: boolean;
  onChange(s: PickerState): void;
  /** The person pressed Enter or Escape on the page, or the page moved on ("gone"). Called once. `outline` is what `outline()` answers, with `deep` and "done". */
  onEnd(how: "done" | "stopped" | "gone", outline?: unknown): void;
}

/** Start picking on a tab's page. Null when it can't be done there: a private or an agent's tab, no website, a page that isn't open, or another pick is on. */
export async function pickParts(tabId: string, o: PartsPickOptions): Promise<PartsPick | null> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId), page = pages.peek()[tabId];
  if (!tab || (tab.private && !o.privateToo) || tab.agent || !isWebUrl(tab.url)) return null;
  const release = claimPick();
  if (!release) return null;
  const here = () => {
    const t = tabs.peek().tabs.find((x) => x.id === tabId), p = pages.peek()[tabId];
    return !!t && t.private === tab.private && !t.agent && t.url === tab.url && p?.wvId === page?.wvId && p?.loadStart === page?.loadStart;
  };
  let live = true, timer: ReturnType<typeof setTimeout> | undefined;
  const run = (script: string) => evalIn<unknown>(tabId, script).catch(() => null);
  /** The same page may still show after it changed its address, and its outlines take every press until they are gone. */
  const clear = () => { if (pages.peek()[tabId]?.wvId === page?.wvId) void run(PICKER_STOP); };
  const over = () => { live = false; clearTimeout(timer); release(); };
  const end = (how: "done" | "stopped" | "gone", outline?: unknown) => { if (!live) return; over(); clear(); if (outline === undefined) o.onEnd(how); else o.onEnd(how, outline); };
  if ((await run(partsPickerScript(o))) !== true || !here()) { over(); return null; }
  let was = "";
  const look = async () => {
    if (!live) return;
    if (!here()) { end("gone"); return; }
    const s = parsePicker(await run(PICKER_SAY), o.max);
    if (!live) return;
    if (!s || !here()) { end("gone"); return; }
    const now = JSON.stringify(s);
    if (now !== was) { was = now; o.onChange(s); }
    if (s.end) { end(s.end, s.end === "done" && o.deep ? await run(PICKER_OUTLINE) : undefined); return; }
    timer = setTimeout(() => void look(), o.each ? PICKER_POLL_MS / 2 : PICKER_POLL_MS);
  };
  void look();
  return {
    drop: (path) => { if (live) void run(pickerDropScript(path)); },
    widen: () => { if (live) void run(PICKER_WIDEN); },
    key: (k) => { if (live) void run(pickerKeyScript(k)); },
    outline: () => (live ? run(PICKER_OUTLINE) : Promise.resolve(null)),
    stop: () => { if (!live) return; over(); clear(); },
  };
}
