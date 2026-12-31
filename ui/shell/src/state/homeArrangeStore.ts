// "Arrange Home", the store's side: the record of the workspace in front, saving, Undo, and whether the panel is open. The rules are
// state/homeArrange.ts, the panel frame/HomeArrange.tsx.
//
// Storage: the core setting `home.arrange`, beside `home.widgets`, so every window agrees by the same event. Each change is the whole
// setting, one save after the other. What was read last is also kept on this device, only so the page comes up as it was arranged and
// does not change a moment later. Records of an account that is gone or signed out are dropped.
import { computed, effect, signal } from "@preact/signals";
import type { Context } from "@mini/types";
import { api } from "../api/client";
import { announce } from "./announce";
import { asSetUp, dropGone, HOME_ARRANGE_KEY, isArranged, readFile, recordOf, sameFile, showPart, viewOf, withRecord, type ArrangeFile, type ArrangeRecord } from "./homeArrange";
import { homePart } from "./homeParts";
import { UNDO_MS } from "./projectsStore";
import { activeContext, boot, contexts, eventTaps, failToast, readSetting, toast } from "./store";

const LAST_KEY = "mini.homeArrange.v1";
const local = typeof localStorage === "undefined" ? undefined : localStorage;
const readLast = (): ArrangeFile => { try { return readFile(JSON.parse(local?.getItem(LAST_KEY) ?? "null")); } catch { return {}; } };
const writeLast = (f: ArrangeFile) => { try { if (Object.keys(f).length) local?.setItem(LAST_KEY, JSON.stringify(f)); else local?.removeItem(LAST_KEY); } catch { /* private mode or full: it is read again at the next start */ } };

const file = signal<ArrangeFile>(readLast());
/** False until the setting was read, so nothing is saved over one that is still on its way. */
const known = signal(false);
/** The last read did not answer, and nothing was read before it. */
export const arrangeUnread = signal(false);
/** The page as it is arranged in the workspace in front. */
export const homeView = computed(() => viewOf(recordOf(file.value, activeContext.value?.workspace ?? "")));
/** It can be changed: the setting was read, and it is not a newer Mini's. */
export const canArrange = computed(() => known.value && !!activeContext.value && !homeView.value.locked);
export const homeArranged = computed(() => isArranged(recordOf(file.value, activeContext.value?.workspace ?? "")));

// ---------------------------------------------------------------- the setting

let reads = 0, saves = 0, queue: Promise<unknown> = Promise.resolve();

export async function loadHomeArrange(): Promise<void> {
  const mine = ++reads;
  try {
    const next = readFile(readSetting<unknown>(await api.coreSettings(), HOME_ARRANGE_KEY, null));
    if (mine !== reads || saves) return; // a change was made meanwhile
    known.value = true;
    arrangeUnread.value = false;
    if (sameFile(next, file.peek())) return;
    // Changed in another window: going back would undo what was done there.
    steps.value = [];
    file.value = next;
    writeLast(next);
  } catch { if (!known.peek()) arrangeUnread.value = true; /* offline: keep what is shown */ }
}

function save(next: ArrangeFile): void {
  const was = file.peek();
  file.value = next;
  writeLast(next);
  reads++;
  saves++;
  queue = queue.then(() => api.saveCoreSettings({ [HOME_ARRANGE_KEY]: next }))
    .catch((e) => { if (file.peek() === next) { file.value = was; writeLast(was); steps.value = []; } failToast(e); })
    .finally(() => { if (!--saves) void loadHomeArrange(); });
}

effect(() => { if (boot.value.state === "ready") void loadHomeArrange(); });
/** The records that were dropped last: a save that failed brings them back, and is not tried again by itself. */
let dropped = "";
effect(() => {
  const tree = contexts.value, all = file.value;
  if (!known.value || !tree?.local?.length) return; // an answer without this computer's own workspace is no answer
  const left = dropGone(all, tree.accounts), gone = Object.keys(all).filter((ws) => !(ws in left)).join("|");
  if (!gone || gone === dropped) return;
  dropped = gone;
  save(left);
});
eventTaps.add((ev) => {
  if (ev.type !== "settings.changed") return;
  const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
  if (!keys.length || keys.includes(HOME_ARRANGE_KEY)) void loadHomeArrange();
});

// ---------------------------------------------------------------- changes, and going back

interface Step { at: Context; was: ArrangeRecord; says: string }
const STEPS_MAX = 50;
const steps = signal<readonly Step[]>([]);
const last = () => { const s = steps.value[steps.value.length - 1]; return s && s.at.workspace === activeContext.value?.workspace ? s : undefined; };
export const canUndoArrange = computed(() => canArrange.value && !!last());

const write = (at: Context, r: ArrangeRecord) => save(withRecord(file.peek(), at.workspace, r, at.account ?? undefined));

/** Change the page. `says` is read out, and names the step. False when nothing changed. */
export function arrange(change: (r: ArrangeRecord) => ArrangeRecord, says: string): boolean {
  const at = activeContext.peek();
  if (!at || !canArrange.peek()) return false;
  const was = recordOf(file.peek(), at.workspace), next = change(was);
  if (next === was) return false;
  write(at, next);
  steps.value = [...steps.peek(), { at, was, says }].slice(-STEPS_MAX);
  announce(says);
  return true;
}

export function undoArrange(): boolean {
  const s = last();
  if (!s || !canArrange.peek()) return false;
  steps.value = steps.peek().slice(0, -1);
  write(s.at, s.was);
  announce(`Undone: ${s.says}`);
  return true;
}

/** Back to the page as Mini sets it up: order, parts, cover and apps. One step for Undo. */
export const putHomeBack = (): boolean => arrange(asSetUp, "Home is as it was");

/** Hide a part from the page itself, where no panel is open to bring it back: with an Undo, for the workspace it was hidden in. */
export function hidePart(id: string): void {
  const name = homePart(id)?.name ?? "It", at = activeContext.peek();
  if (!at || !arrange((r) => showPart(r, id, false), `${name} is hidden`)) return;
  const mine = steps.peek()[steps.peek().length - 1];
  const back = () => {
    if (last() === mine && undoArrange()) return;
    // Something else was changed since, or another workspace is in front now: only this part comes back, where it was hidden.
    const was = recordOf(file.peek(), at.workspace), next = showPart(was, id, true);
    if (next === was) return;
    write(at, next);
    steps.value = steps.peek().filter((s) => s !== mine);
    announce(`${name} is back on Home`);
  };
  toast(`${name} is hidden from Home.`, { icon: "eyeoff", ttl: UNDO_MS, action: "Undo", undo: true, onAction: back });
}

/** Something was put on a part the person had hidden ("Keep on Home"): the part shows again, or it would seem lost. */
export function bringPartBack(id: string): void {
  if (homeView.peek().hidden.has(id)) arrange((r) => showPart(r, id, true), `${homePart(id)?.name ?? "It"} is back on Home`);
}

// ---------------------------------------------------------------- the panel

export type ArrangeTab = "parts" | "cover" | "apps";
/** "Arrange Home" is open in this window, at a tab and maybe at one part. Home closes it when it goes. */
export const arrangingHome = signal<{ tab: ArrangeTab; part?: string } | null>(null);
export const openArrange = (tab: ArrangeTab = "parts", part?: string): void => { arrangingHome.value = { tab, ...(part ? { part } : {}) }; };
