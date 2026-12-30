// Open the code for this part (Labs, `labsPartCode`): the live half. The person presses a part of a page served from this computer,
// by its right-click menu or with the picker; a short script asks the page what that part is (page/part.js), and the Editor opens
// the lines that draw it. Nothing is written into the page's own things, nothing is kept, and no model is asked. Private tabs,
// agents' tabs and pages from anywhere else are refused before anything is read.
import { pickElement } from "../elementPop";
import { validSelector } from "../elementView";
import { quietToast } from "../live";
import { mini } from "../mini";
import { evalIn, pages } from "../pages";
import { tabs } from "../state";
import { type PagePart, readPart } from "./core";
import { mayOpenPartCode, partCodeOn } from "./door";
import { pageLookOn } from "../pagelook/door";
import { pageWordsOn } from "../pagewords/door";
import source from "./page/part.js?raw";
import { asData, bodyOf } from "./page/raw";
import realSource from "./page/real.js?raw";

export const PART_TIP = "Click a part to open its code · ↑ wider · Esc to cancel";
const POLL_MS = 60, WAIT_MS = 4000;

type At = { x: number; y: number } | { selector: string };
export const partScript = (at: At, n: number): string => `${bodyOf(source)}(${asData({ ...at, n })}, ${bodyOf(realSource)})`;
/** Take the answer to ask `n`, once. */
export const takeScript = (n: number): string => `(function(){var s=window.__miniPart;if(!s||s.n!==${n})return null;if(!s.done)return{done:false};delete window.__miniPart;return{done:true,part:s.part}})()`;

/** Its own switch, or one that changes the page and leads here when it is not sure where that is written. */
const on = (): boolean => partCodeOn.peek() || pageWordsOn.peek() || pageLookOn.peek();
const tabOf = (tabId: string) => tabs.peek().tabs.find((t) => t.id === tabId);

export interface PartDeps {
  pick: typeof pickElement;
  evalIn: (tabId: string, script: string) => Promise<unknown>;
  open: (part: PagePart) => void;
  toast: (text: string) => void;
  sleep: (ms: number) => Promise<void>;
}
const defaults: PartDeps = {
  pick: pickElement,
  evalIn: (tabId, script) => evalIn<unknown>(tabId, script),
  // Beside the page, so both stay in sight.
  open: (part) => { mini.ui.openView({ app: "dev.mini.editor", view: "main", slot: "pane", arrive: "glow", params: { part } }); },
  toast: (text) => { quietToast(text); },
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

let asks = 0;
async function askPart(tabId: string, where: At, d: Pick<PartDeps, "evalIn" | "sleep">, still = () => true): Promise<unknown> {
  const n = ++asks;
  let answer: unknown = null;
  try {
    if (!still()) return null;
    await d.evalIn(tabId, partScript(where, n));
    for (let waited = 0; waited < WAIT_MS; waited += POLL_MS) {
      if (!still()) return null;
      const r = (await d.evalIn(tabId, takeScript(n))) as { done?: unknown; part?: unknown } | null;
      if (!r || r.done === true) { answer = r?.part ?? null; break; }
      await d.sleep(POLL_MS);
    }
  } catch { /* the page went away, or its engine runs no scripts */ }
  return answer;
}
/** What the page says about the part at a point. */
export async function partOf(tabId: string, at: { x: number; y: number }, d: Pick<PartDeps, "evalIn" | "sleep">): Promise<PagePart | null> {
  const url = tabOf(tabId)?.url;
  return url ? readPart(await askPart(tabId, at, d), url) : null;
}
export type PartOutcome = "opened" | "cancelled" | "refused" | "unreadable";

/** Open the code of the part at `at` (page px, from a right-click), or of the one the person picks. */
export async function openPartCode(tabId: string, at?: { x: number; y: number }, deps: Partial<PartDeps> = {}): Promise<PartOutcome> {
  const d = { ...defaults, ...deps };
  const tab = tabOf(tabId);
  if (!on() || !tab || !mayOpenPartCode(tab)) return "refused";
  const url = tab.url, page = pages.peek()[tabId];
  // A reload of the same address is another document, including adapters reporting only completion.
  const still = () => {
    const t = tabOf(tabId), live = pages.peek()[tabId];
    return on() && mayOpenPartCode(t) && t?.url === url && live?.wvId === page?.wvId && live?.loadStart === page?.loadStart
      && live?.loadCompletion === page?.loadCompletion && live?.loading === page?.loading;
  };
  let where: At;
  if (at) where = { x: at.x, y: at.y };
  else {
    const pick = await d.pick(tabId, { tip: PART_TIP });
    if (pick.state === "cancelled" || !still()) return "cancelled";
    if (pick.state !== "picked" || !validSelector(pick.selector)) { d.toast("This page can't be read here."); return "unreadable"; }
    where = { selector: pick.selector };
  }
  const answer = await askPart(tabId, where, d, still);
  if (!still()) return "cancelled";
  const part = readPart(answer, url);
  if (!part) { d.toast("Mini couldn't tell which part that is. Try the words or the button itself."); return "unreadable"; }
  d.open(part);
  return "opened";
}
