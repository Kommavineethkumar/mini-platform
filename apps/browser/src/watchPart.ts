// Watching one part of a page: the person points at the part (partsPicker.ts, the picker live cards use), a bar above the page names it
// (ui/WatchPartBar.tsx), and Watch this part sets up a page watch that follows only that part (watch/worker.ts, core/pagePart.ts).
//
// What a part is found by later is worked out here, while the page is open. A part that nothing tells from the ones beside it is not
// taken as it is: the outline grows to the part around it, in sight, until there is one that can be followed.
//
// Loaded on first use (ui/Main.tsx), so none of this is in the first paint.
import { signal } from "@preact/signals";
import type { PickRefusal } from "./core/partsPicker";
import { followablePart, type PartRef } from "./core/pagePart";
import { treeOfAnswer } from "./core/pagePartTree";
import type { Tab } from "./core/types";
import { isWebUrl } from "./core/url";
import { quietToast } from "./live";
import { mini } from "./mini";
import { pickParts, type PartsPick } from "./partsPicker";
import { tabs } from "./state";
import { lasting } from "./watch/core/health";
import { cut, hostName, watchUrl } from "./watch/core/page";
import type { Check } from "./watch/core/types";
import type { ShownWatch } from "./watch/worker";

/** The one name of this in every menu. */
export const WATCH_PART_LABEL = "Watch a part of this page…";
export const PART_TIP = "Click the part to watch · or use the arrow keys · ↑ wider · Enter when done";
/** Steps the outline may grow by itself. */
const WIDER_MAX = 12;

export interface PartWatching {
  tabId: string; url: string;
  /** What is picked: its first words, and what it is known by once that is worked out. Null while there is none. */
  part: { path: string; says: string; ref: PartRef | null } | null;
  /** The outline grew by itself to this part, because the one that was clicked could not be told from the others. */
  grew?: true;
  /** Nothing around the part can be followed either. */
  lost?: true;
  /** What to tell about, as typed so far. Empty: any change. */
  ask: string;
  /** The words need the person's AI service: they are asked once, here. */
  needsModel?: true;
  busy?: true;
  refused?: { why: PickRefusal; n: number };
}
export const partWatching = signal<PartWatching | null>(null);
let pick: PartsPick | null = null;
/** Goes up when a pick starts or stops, so that an answer to an older one is dropped. */
let turn = 0, steps = 0;

const patch = (p: Partial<PartWatching>): void => { const now = partWatching.peek(); if (now) partWatching.value = { ...now, ...p }; };
export const askOfPart = (ask: string): void => patch({ ask, needsModel: undefined });
export const letPartGo = (): void => { const part = partWatching.peek()?.part; if (part) pick?.drop(part.path); };
export const widenPart = (): void => { steps = 0; patch({ grew: undefined }); pick?.widen(); };
export function stopPart(): void { turn++; pick?.stop(); pick = null; partWatching.value = null; }

/** Offered on a public web page in a tab of the person's own. */
export const canWatchPart = (t: (Pick<Tab, "url"> & Partial<Pick<Tab, "private" | "agent">>) | null | undefined): boolean => !!t && !t.private && !t.agent && isWebUrl(t.url) && !!watchUrl(t.url);

/** What the marked part can be found by. "wider": only the part around it can. Null: nothing here can be followed. */
function described(outline: unknown): PartRef | "wider" | null {
  const tree = treeOfAnswer(outline), got = tree && tree.picked !== null ? followablePart(tree, tree.picked) : null;
  return got ? (got.wider ? "wider" : got.ref) : null;
}

/** Start picking on the tab's page, with the part at `at` when a right-click named one. False when this page can't be picked on. */
export async function startWatchPart(tabId: string, o: { at?: { x: number; y: number }; ask?: string } = {}): Promise<boolean> {
  const tab = tabs.peek().tabs.find((t) => t.id === tabId);
  if (!tab || !canWatchPart(tab)) return false;
  if (partWatching.peek()) stopPart();
  const mine = ++turn;
  steps = 0;
  partWatching.value = { tabId, url: tab.url, part: null, ask: o.ask ?? "" };
  const look = async (path: string, says: string) => {
    const outline = await pick?.outline();
    // Another part was picked, or the pick ended, while the page was read.
    if (turn !== mine || partWatching.peek()?.part?.path !== path) return;
    const got = described(outline);
    if (got === "wider" && steps < WIDER_MAX) { steps++; patch({ grew: true }); pick?.widen(); return; }
    const ref = got === "wider" ? null : got;
    patch({ part: { path, says, ref }, lost: ref ? undefined : true });
  };
  const got = await pickParts(tabId, {
    max: 1, one: true, deep: true, tip: PART_TIP, ...(o.at ? { at: o.at } : {}),
    onChange: (s) => {
      if (turn !== mine) return;
      const [p] = s.parts, had = partWatching.peek()?.part;
      if (p?.path === had?.path) { patch({ refused: s.refused }); return; }
      patch({ part: p ? { path: p.path, says: p.says, ref: null } : null, refused: s.refused, lost: undefined, ...(p ? {} : { grew: undefined }) });
      // The first part can be there before the picker is handed over: then it is looked at below.
      if (p && pick) void look(p.path, p.says);
    },
    onEnd: (how, outline) => {
      if (turn !== mine) return;
      pick = null;
      const now = partWatching.peek()?.part, ref = how === "done" ? described(outline) : null;
      if (now && ref && ref !== "wider") { patch({ part: { ...now, ref } }); void watchPart(); }
      else { stopPart(); if (how === "done") quietToast("Mini can’t tell that part from the ones beside it. Pick a larger part."); }
    },
  });
  if (turn !== mine) { got?.stop(); return true; }
  if (!got) { stopPart(); return false; }
  pick = got;
  const first = partWatching.peek()?.part;
  if (first) void look(first.path, first.says);
  return true;
}

const call = <T>(action: string, input: unknown): Promise<T> => mini.call<T>(`browser.watch.${action}.v1`, input, { timeoutMs: 125_000 });
type Made = { watch: ShownWatch; created: boolean; check?: Check; alreadyTrue: boolean };

/** Watch what is picked. `allowModel`: the person said yes to their AI service reading the part. */
export async function watchPart(allowModel = false): Promise<void> {
  const p = partWatching.peek();
  if (!p?.part?.ref || p.busy) return;
  const mine = ++turn, name = cut(p.part.ref.name || p.part.says, 40), tab = tabs.peek().tabs.find((t) => t.id === p.tabId);
  pick?.stop(); pick = null;
  patch({ busy: true, needsModel: undefined });
  let made: Made;
  try {
    made = await call<Made>("create", { url: p.url, tabId: p.tabId, ask: p.ask.trim(), ...(p.ask.trim() ? { tell: "notice" } : {}), part: p.part.ref, ...(tab?.title ? { title: cut(tab.title, 120) } : {}), ...(allowModel ? { allowModel } : {}) });
  } catch (e) {
    if (turn !== mine) return;
    const { message, detail } = e as { message?: string; detail?: { reason?: string } };
    if (detail?.reason === "needs_model") { patch({ busy: undefined, needsModel: true }); return; }
    stopPart();
    mini.ui.toastError(message || "Couldn’t watch that part. Try again.");
    return;
  }
  if (turn === mine) stopPart();
  const undo = () => { void call("remove", { id: made.watch.id }).then(() => quietToast(`Stopped watching “${name}”.`), () => mini.ui.toastError("Couldn’t remove that. Try again.")); };
  // What Mini gets by itself never has the part, or never opens: such a watch would never have anything to say.
  const wrong = made.created ? made.check?.problem : undefined;
  if (wrong && lasting(wrong)) {
    await call("remove", { id: made.watch.id }).catch(() => {});
    mini.ui.toastError(`Mini can’t watch “${name}”. ${wrong === "part_gone" || wrong === "sign_in" ? "It opens the page by itself, without your sign-in, and that part isn’t there then." : made.watch.problemSays ?? ""}`.trim());
    return;
  }
  if (!made.created) { quietToast(`You already watch “${name}” for that.`); return; }
  const on = `Watching “${name}” on ${cut(made.watch.title || hostName(p.url), 40)}, ${made.watch.when}.`;
  // The first look failed in a way that may pass: said, and tried again.
  if (wrong) { quietToast(`${on} ${made.watch.problemSays ?? ""} Mini tries again soon.`, { label: "Undo", run: undo }, 8000); return; }
  quietToast(made.alreadyTrue ? `${on} It is so already, so you’ll hear when it happens again.` : p.ask.trim() ? on : `${on} Changes are in Page updates.`, { label: "Undo", run: undo }, 8000);
}
