// "Kept on Home" (labs.keptOnHome), the store's side: reading, saving and opening what the person keeps on the home page. What may be
// kept and in which order is state/homeKept.ts, the drawing frame/HomeKept.tsx.
//
// Storage: `localStorage["mini.homeKept.v1." + workspace]`, on this device only and out of reach of every app and of the Agent. An edit
// is written at once; names that follow open things 600 ms after the last change, by the window with the focus. Other windows follow with
// the `storage` event. A file from a newer Mini is never written over. With an account that is gone or signed out, its files go too.
import { computed, effect, signal } from "@preact/signals";
import type { ContextsTree } from "@mini/types";
import { openIn } from "./acrossDayStore";
import { announce } from "./announce";
import { resolveContext, sameContext } from "./contextSwitch";
import { bringPartBack } from "./homeArrangeStore";
import { followKept, keepRows, KEPT_MAX, keptGone, keptIn, keptRows, keptTarget, moveKept, parseKept, putBack, serializeKept, setLine, takeOff, type KeptFile, type KeptFiles, type KeptRow } from "./homeKept";
import { heldTitle } from "./homeProject";
import { labKeptOnHome } from "./labSignals";
import { canHold, heldBy, holds } from "./projects";
import { FOLLOW_DELAY, onlyYou, openItem, UNDO_MS } from "./projectsStore";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { activeContext, contexts, switchContext, toast } from "./store";
import { orderedWorkspaces } from "./workspaceStepModel";

export const KEPT_KEY = "mini.homeKept.v1";
export const keptKey = (ws: string) => `${KEPT_KEY}.${ws}`;
const local = typeof localStorage === "undefined" ? undefined : localStorage;

const files = signal<KeptFiles>(new Map());
/** The lab is on and nobody else may be looking. */
export const keptShown = computed(() => labKeptOnHome.value && onlyYou.value);
export const keptOnHome = computed<KeptRow[]>(() => (keptShown.value ? keptRows(files.value, contexts.value, activeContext.value, entries.value) : []));
/** What is kept in the place in front. */
const here = computed(() => ({ items: keptShown.value ? keptIn(files.value, activeContext.value) : [] }));
export const isKept = (e: SbEntry): boolean => holds(here.value, e);
/** The rows of these that "Keep on Home" would take. */
export const keepable = (rows: readonly SbEntry[]): SbEntry[] => (keptShown.value ? rows.filter((e) => canHold(e) && !isKept(e)) : []);

// ---------------------------------------------------------------- persistence

function read(ws: string): KeptFile {
  try { return parseKept(local?.getItem(keptKey(ws))); } catch { return { items: [], locked: false }; }
}
let saidFull = false;
function write(ws: string) {
  const f = files.peek().get(ws);
  if (!f || f.locked) return;
  const account = contexts.peek()?.accounts.find((a) => a.orgs.some((o) => o.workspaces.some((w) => w.id === ws)))?.id ?? f.account;
  try {
    if (f.items.length) local?.setItem(keptKey(ws), serializeKept({ ...f, ...(account ? { account } : {}) })); else local?.removeItem(keptKey(ws));
    saidFull = false;
  } catch {
    if (!saidFull) toast("This change to Home is not saved, because Mini's storage on this device is full.", { icon: "warn" });
    saidFull = true;
  }
}

/** Names wait a moment before they are written, so a page that changes its title often does not write each one. */
let late = "", timer: ReturnType<typeof setTimeout> | undefined;
function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (late) write(late);
  late = "";
}

/** An edit by the person: kept at once. False when nothing changed. */
function commit(next: KeptFiles): boolean {
  const was = files.peek();
  if (next === was) return false;
  files.value = next;
  for (const [ws, f] of next) if (f !== was.get(ws)) write(ws);
  return true;
}

function forgetGone(tree: ContextsTree) {
  try {
    const keys = Array.from({ length: local?.length ?? 0 }, (_, n) => local?.key(n) ?? "").filter((k) => k.startsWith(`${KEPT_KEY}.`));
    for (const k of keys) { const ws = k.slice(KEPT_KEY.length + 1); if (keptGone(tree.accounts, ws, read(ws).account)) local?.removeItem(k); }
  } catch { /* storage is off: there is nothing to forget */ }
}

// Once the person's workspaces are known, and whenever they change: what is of an account that left goes, also with the lab off, and
// the rest is read. An answer without even this computer's own workspace is no answer.
effect(() => {
  const tree = contexts.value, on = labKeptOnHome.value;
  if (!tree?.local?.length) return;
  flush();
  forgetGone(tree);
  files.value = new Map(on ? orderedWorkspaces(tree).map(({ context }) => [context.workspace, read(context.workspace)] as const) : []);
});

effect(() => {
  if (!keptShown.value) return;
  const at = activeContext.value, rows = entries.value, was = files.peek();
  if (!at || !was.get(at.workspace)?.items.length || (typeof document !== "undefined" && !document.hasFocus())) return;
  const next = followKept(was, at, rows);
  if (next === was) return;
  if (late && late !== at.workspace) flush();
  files.value = next;
  late = at.workspace;
  timer ??= setTimeout(flush, FOLLOW_DELAY);
});

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    const ws = e.key?.startsWith(`${KEPT_KEY}.`) ? e.key.slice(KEPT_KEY.length + 1) : "";
    if (!files.peek().has(ws)) return;
    if (ws === late) { clearTimeout(timer); timer = undefined; late = ""; }
    files.value = new Map(files.peek()).set(ws, read(ws));
  });
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });
}

// ---------------------------------------------------------------- actions

const rowOf = (key: string): KeptRow | undefined => keptOnHome.peek().find((r) => r.key === key);

export function keepOnHome(rows: readonly SbEntry[]): boolean {
  const at = activeContext.peek();
  if (!at || !keptShown.peek()) return false;
  if (files.peek().get(at.workspace)?.locked) { toast("What you kept on Home was saved by a newer Mini. Update Mini to change it.", { icon: "warn" }); return false; }
  const r = keepRows(files.peek(), at, rows, Date.now());
  if (r.full) toast(`Home holds up to ${KEPT_MAX} things from a workspace. Take one off to make room.`, { icon: "warn" });
  if (!commit(r.files)) return false;
  bringPartBack("kept");
  const one = r.added.length === 1 ? rowOf(r.added[0] ?? "") : undefined;
  announce(one ? `Kept ${heldTitle(one)} on Home` : `Kept ${r.added.length} things on Home`);
  toast("Kept on Home.", { icon: "star", action: "Undo", undo: true, onAction: () => { commit(r.added.reduce((f, key) => { const x = rowOf(key); return x ? takeOff(f, x) : f; }, files.peek())); } });
  return true;
}

export function takeOffHome(r: KeptRow) {
  if (!commit(takeOff(files.peek(), r))) return;
  announce("Taken off Home. Undo available");
  toast("Taken off Home. Nothing was closed.", { icon: "star", ttl: UNDO_MS, action: "Undo", undo: true, onAction: () => { if (commit(putBack(files.peek(), r))) announce(`${heldTitle(r)} is back on Home`); } });
}

/** The row about Home in a sidebar row's menu and in the command bar. Null with the lab off, or for a row that may not be kept. */
export function homeMenuFor(e: SbEntry): { words: string; name: string; run: () => void } | null {
  if (keepable([e]).length) return { words: "Keep on Home", name: `Keep ${e.title} on Home`, run: () => { keepOnHome([e]); } };
  const r = keptShown.value && !e.private && !e.redacted && isKept(e) ? keptOnHome.value.find((x) => x.place.here && holds({ items: [x.item] }, e)) : undefined;
  return r ? { words: "Take off Home", name: `Take ${e.title} off Home`, run: () => takeOffHome(r) } : null;
}

export function writeLine(r: KeptRow, text: string) {
  if (commit(setLine(files.peek(), r, text))) announce(text.trim() ? "Line kept" : "Line taken away");
}

/** One step up or down. Answers its new place on the page, or null when it is at that end already. */
export function moveOnHome(r: KeptRow, dir: -1 | 1): number | null {
  if (!commit(moveKept(files.peek(), keptOnHome.peek(), r.key, dir))) { announce(`${heldTitle(r)} is already ${dir < 0 ? "first" : "last"}`); return null; }
  const rows = keptOnHome.peek(), at = rows.findIndex((x) => x.key === r.key);
  announce(`Moved ${heldTitle(r)} ${dir < 0 ? "up" : "down"}, ${at + 1} of ${rows.length}`);
  return at;
}

/** How long a row is waited for after going to its workspace; then its app is asked for it. */
const LISTED_MS = 8000, LOOK_MS = 100;

/** Open it: as the sidebar would in the place in front, else that very thing in its own workspace, going there when its app has no address for it. */
export async function openHomeKept(r: KeptRow, activate: (e: SbEntry) => Promise<unknown>): Promise<void> {
  const ask = () => openItem(r.item, activate, { words: "Take off Home", run: () => takeOffHome(r) });
  if (r.place.here) { if (r.live) await activate(r.live); else await ask(); return; }
  const to = keptTarget(r.item);
  if (to) { openIn(r.place, to.appId, to.params, () => null); return; }
  await switchContext(r.place.context);
  const there = () => sameContext(activeContext.peek(), resolveContext(contexts.peek(), r.place.context));
  for (let ms = 0; ms < LISTED_MS && there(); ms += LOOK_MS) {
    const live = heldBy({ items: [r.item] }, entries.peek())[0]?.live;
    if (live) { await activate(live); return; }
    await new Promise((done) => setTimeout(done, LOOK_MS));
  }
  if (there()) await ask(); // not when the person went on somewhere else
}
