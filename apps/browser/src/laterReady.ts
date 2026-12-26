// "A few pages ready", the view's side: the state as it is stored (`browser.laterReady`), what the person does with the list, and its row on
// the new tab page. Choosing and loading is the worker's (laterReadyRun.ts), so it goes on with no view open; the rules are in
// core/laterReady.ts, the list in ui/LaterReady.tsx, the question in ui/LaterReadyDialog.tsx.
import { computed, effect, signal, untracked } from "@preact/signals";
import { packRows, packWords, passTime, readReady, seePack, skipPick, undoPick, withChoice, type LaterReady, type ReadyChoice } from "./core/laterReady";
import { TAB_WRITE_ATTEMPTS, tabWriter } from "./core/tabStore";
import { KV } from "./core/types";
import { mini } from "./mini";
import { readLater, readLaterStatus } from "./readLater";
import { putStartUpdates } from "./startUpdates";

/** Null while it is off, and until it was read. */
export const laterReady = signal<LaterReady | null>(null);
export const laterReadyLoaded = signal(false);
/** Whether the question is open. */
export const laterReadyAsk = signal(false);
/** The pages that are ready and still to read. */
export const readyRows = computed(() => (readLaterStatus.value === "ready" ? packRows(laterReady.value, readLater.value) : []));

const ACTION = "browser.readLater.ready.v1";
const workspaceNow = () => mini.context?.workspace;

async function load(): Promise<void> {
  const ws = workspaceNow();
  const raw = await mini.kv.get<unknown>(KV.laterReady, ws).catch(() => undefined);
  if (workspaceNow() !== ws) return;
  laterReady.value = readReady(raw);
  laterReadyLoaded.value = true;
}

/** Change what is stored, on top of what is there now: the worker may have made a new list since. `fn` answers null to switch it off. */
export async function changeLaterReady(fn: (s: LaterReady | null) => LaterReady | null): Promise<LaterReady | null> {
  const ws = workspaceNow(), write = tabWriter((cap, op, args) => mini.cap?.(cap, op, { ...args, expectedWorkspace: ws }), (key, value) => mini.kv.set(key, value, ws));
  for (let i = 0; i < TAB_WRITE_ATTEMPTS; i++) {
    const raw = await mini.kv.get<unknown>(KV.laterReady, ws), now = readReady(raw), next = fn(now);
    if (workspaceNow() !== ws) throw new Error("The workspace changed.");
    if (next !== now && !await write(KV.laterReady, raw, next)) continue;
    laterReady.value = next;
    return next;
  }
  throw new Error("That kept changing while saving.");
}
/** Have the worker set its next time, or do what is due. */
const tend = () => mini.call(ACTION, {}).catch(() => {}); // the clock's own run does it as well

export async function saveLaterReady(choice: ReadyChoice): Promise<void> { await changeLaterReady((s) => withChoice(s, choice)); void tend(); }
export async function stopLaterReady(): Promise<void> { await changeLaterReady(() => null); void tend(); }
export async function skipLaterReady(): Promise<void> { await changeLaterReady((s) => s && passTime(s, Date.now())); void tend(); }
/** The list is in front of the person. */
export const seeLaterReady = (): Promise<unknown> => changeLaterReady((s) => s && seePack(s)).catch(() => {});

/** Choose some now. Answers how many are ready: none when no saved page could be made ready. */
export const pickLaterNow = async (): Promise<number> => (await mini.call<{ ready: number }>(ACTION, { do: "now" })).ready;
/** Take `id` off the list, or put another page in its place. Answers how to take that back, or null when there is no other page. */
export async function passLater(id: string, swap: boolean): Promise<(() => Promise<unknown>) | null> {
  let before: LaterReady | null = null;
  if (swap) {
    before = readReady(await mini.kv.get<unknown>(KV.laterReady, workspaceNow()));
    if (!(await mini.call<{ ready: number }>(ACTION, { do: "swap", id })).ready) return null;
    await load();
  } else await changeLaterReady((s) => { before = s; return s && skipPick(s, id, Date.now()); });
  const was = before;
  return () => changeLaterReady((s) => (s && was ? undoPick(s, was) : s));
}

/** `openList`: show the Read later page. */
export function startLaterReady(openList: () => unknown): () => void {
  const stops = [
    mini.on?.("context", () => { laterReady.value = null; laterReadyLoaded.value = false; void load(); }),
    mini.on?.("storage.changed", (e: { appId?: string; workspace?: string; key?: string }) => { if (e.appId === mini.app?.id && e.workspace === workspaceNow() && e.key === KV.laterReady) void load(); }),
    // One row under "New for you" until the person has seen the list, for whoever was away when the notice came.
    effect(() => {
      const s = laterReady.value, rows = readyRows.value, [first] = rows;
      const news = s?.pack && !s.pack.seen && first && s.unopened < 3
        ? [{ id: "ready", kind: "back" as const, url: first.item.url, title: "Your reading is ready", what: packWords(rows.map((r) => r.item)), at: s.pack.at, open: openList, dismiss: seeLaterReady }] : [];
      untracked(() => putStartUpdates("laterReady", news));
    }),
  ];
  // Its place in the clock's schedule may be lost, or be of another time zone.
  void load().then(() => { if (laterReady.peek()) void tend(); });
  return () => { for (const stop of stops) stop?.(); };
}
