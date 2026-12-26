// One surface, the store (the pure model is oneSurface.ts; labs `surface`, off by default). Notes, Canvas and the Team board
// take part. Keeps which items are one object in
// this device's storage (`mini.surface.v1`; other windows follow through the `storage` event) and talks to the apps:
//   - An app's view says `surface.hello` when it can show linked items; while the lab is on the shell answers with the command
//     `surface.state` (every object with an item in that app, its text, and where else it lives), and again after each change.
//   - `surface.put` (the person pressed "Put on a canvas" or "Put on a board"): the object is on its way; a view of the other
//     app that said hello is asked to `surface.take` it (a visible one first), and may ask the person first (the Team board asks
//     which column). With none open, that app is opened beside, and asked once it says hello.
//   - `surface.edit`, `surface.seen`, `surface.long`, `surface.choose`, `surface.unlink`, `surface.restore` and `surface.open`
//     change or open only the sender's
//     own places: the shell takes the app from the frame that sent it, never from the message. A place left by a delete is held
//     for a while (oneSurface.ts HOLD_MS) so the person's Undo in that app (`surface.restore`) brings the item back linked.
//   - An edit from a place that had not seen the newest text is joined with it when the two are clearly apart (oneSurface.ts), said
//     in one toast whose Undo puts the choice between the two versions back. What it puts back is kept in memory only.
//   - Places follow the workspaces there are (`contexts`): a renamed one renames its canvas in every "Also on", and a deleted one
//     takes its notes and boards out, with the app closed too.
// Nothing here sends anything off the device, and the Agent has no way in: these are shell messages and commands only, no action.
// With the lab off every message is ignored and apps are told `{ on: false }`; turning it off forgets every link (the notes and
// stickies stay as they are), so links made before can never overwrite an edit made while it was off.
import { effect, signal, untracked } from "@preact/signals";
import { SURFACE_STATE, SURFACE_TAKE, SURFACE_TAKE_WAIT_MS, isSurfaceApp, parseSurfaceTakeAnswer, type SurfaceMessage, type SurfaceState } from "@mini/types/oneSurface";
import { callFrame, frameById, handleCentrally } from "../frame/bridge";
import type { FrameCommandReply } from "./bridgeMsg";
import { announce } from "./announce";
import { visibleFrames } from "./frames";
import { labSurface, labsKnown } from "./labs";
import { PREVIEW } from "./packPreview";
import { appById, contexts, openView, toast } from "./store";
import {
  appsOf, choose, edited, emptyBook, expire, followWorkspaces, grown, joinWords, leave, newSurfaceId, notTaken, parseBook, placeToOpen, putOn, restored, sameJoin, seen, taken, unjoin, viewsFor, type Joined, type SurfaceBook,
} from "./oneSurface";

export const SURFACE_KEY = "mini.surface.v1";

/** The links, as kept on this device. */
export const surfaceBook = signal<SurfaceBook>(emptyBook());

/** How long the toast that says two edits were joined stays, with its Undo. */
const JOIN_UNDO_MS = 12_000;
/** At most this many joins can still be undone; the oldest go first. */
const JOINS_MAX = 20;

/** A view the shell can talk to: its pane id, its app, and whether its document is up. */
export interface SurfaceFrame { itemId: string; appId: string; ready: boolean }

export interface SurfaceDeps {
  frame: (itemId: string) => SurfaceFrame | undefined;
  call: (itemId: string, name: string, args: unknown, timeoutMs?: number) => Promise<FrameCommandReply>;
  visible: () => ReadonlySet<string>;
  /** Open `app` beside the focused pane, with view params when given. */
  open: (app: string, params?: Record<string, string>) => void;
  installed: (app: string) => boolean;
  nameOf: (app: string) => string;
  /** One line, wherever the person is; with `undo`, a press beside it that runs that. */
  toast: (text: string, undo?: () => void) => void;
  announce: (text: string) => void;
  now: () => number;
  /** The workspaces there are, by id, with their names; null while the shell does not know them. Read inside an effect. */
  workspaces: () => ReadonlyMap<string, string> | null;
  load: () => unknown;
  /** True only when this window's local write or clear succeeded. */
  save: (book: SurfaceBook | null) => boolean;
}

const ls = (): Storage | undefined => (typeof localStorage === "undefined" ? undefined : localStorage);

export const surfaceDeps: SurfaceDeps = {
  frame: (itemId) => frameById(itemId),
  call: (itemId, name, args, timeoutMs = 10_000) => {
    const ctx = frameById(itemId);
    return ctx ? callFrame(ctx, name, args, timeoutMs) : Promise.resolve({ error: { code: "not_found", message: "That pane is not open." } });
  },
  visible: () => visibleFrames.peek(),
  open: (app, params) => { openView({ appId: app, placement: "beside", ...(params ? { params } : {}) }); },
  installed: (app) => !!appById.peek().get(app)?.enabled,
  nameOf: (app) => appById.peek().get(app)?.manifest.name ?? (app === "dev.mini.canvas" ? "Canvas" : app === "dev.mini.notes" ? "Notes" : app === "dev.mini.teamboard" ? "Board" : app),
  toast: (text, undo) => { toast(text, undo ? { icon: "layers", action: "Undo", ttl: JOIN_UNDO_MS, undo: true, onAction: undo } : { icon: "warn" }); },
  announce: (text) => announce(text),
  now: () => Date.now(),
  workspaces: () => {
    const tree = contexts.value;
    if (!tree) return null;
    return new Map([...tree.local, ...tree.accounts.flatMap((a) => a.orgs.flatMap((o) => o.workspaces))].map((w) => [w.id, w.name]));
  },
  load: () => { try { const v = ls()?.getItem(SURFACE_KEY); return v ? JSON.parse(v) : null; } catch { return null; } },
  save: (book) => {
    if (PREVIEW) return false; // a gallery preview shares the person's storage and writes none
    try {
      const storage = ls();
      if (!storage) return false;
      if (book?.objects.length) storage.setItem(SURFACE_KEY, JSON.stringify(book));
      else {
        // A failed removal leaves stale links for the next window. If the key is still
        // writable, replace only its contents with an empty book before giving up.
        try { storage.removeItem(SURFACE_KEY); }
        catch { storage.setItem(SURFACE_KEY, JSON.stringify(emptyBook())); }
      }
      return true;
    } catch { return false; /* full or private */ }
  },
};

let deps: SurfaceDeps = surfaceDeps;
/** Test hook: swap the frames, the opener, the clock and storage. */
export function setSurfaceDepsForTest(d: Partial<SurfaceDeps> | null): void { deps = d ? { ...surfaceDeps, ...d } : surfaceDeps; }

/** Views that said hello in this window (pane ids), and the apps they belong to. */
const listening = new Map<string, string>();
/** Objects a `surface.take` is out for (never two at once). */
const taking = new Set<string>();
/** Objects whose app this window already opened for them, so a second hello-less wait opens nothing more. */
const openedFor = new Set<string>();
/** Per object, the last join heard in this window: what its toast's Undo puts back. */
const joins = new Map<string, Joined>();
// Once this window forgets the links, an unconfirmed clear must not let the old storage book back in.
let ignorePersistedLinks = false;

function commit(book: SurfaceBook): void {
  surfaceBook.value = book;
  if (deps.save(book) === true) ignorePersistedLinks = false;
}

/** Tell every listening view of `apps` (all of them when absent) where things stand. */
function push(apps?: readonly string[]): void {
  const on = labSurface.peek();
  const book = surfaceBook.peek();
  for (const [itemId, app] of [...listening]) {
    if (apps && !apps.includes(app)) continue;
    const f = deps.frame(itemId);
    if (!f || f.appId !== app) { listening.delete(itemId); continue; }
    if (!f.ready) continue;
    const state: SurfaceState = on ? { on: true, objects: viewsFor(book, app, deps.nameOf) } : { on: false, objects: [] };
    void deps.call(itemId, SURFACE_STATE, state);
  }
}

/** Ask a view of the pending app to take object `id`, or open that app so one can. */
async function offer(id: string): Promise<void> {
  const o = surfaceBook.peek().objects.find((x) => x.id === id);
  const to = o?.pending?.app;
  if (!o || !to || taking.has(id)) return;
  const shown = deps.visible();
  const views = [...listening].filter(([itemId, app]) => app === to && deps.frame(itemId)?.ready).map(([itemId]) => itemId);
  const view = views.find((v) => shown.has(v)) ?? views[0];
  const toName = deps.nameOf(to);
  if (!view) {
    if (!openedFor.has(id)) { openedFor.add(id); deps.open(to); }
    return;
  }
  taking.add(id);
  // The text as offered, and its revision: an edit made elsewhere while the app answers reaches the new item next.
  const rev = o.rev;
  let reply: FrameCommandReply;
  try { reply = await deps.call(view, SURFACE_TAKE, { id, text: o.text }, SURFACE_TAKE_WAIT_MS); } finally { taking.delete(id); }
  if (!labSurface.peek()) return;
  const answer = reply.error ? null : parseSurfaceTakeAnswer(reply.output);
  const before = surfaceBook.peek();
  const apps = appsOf(before, id);
  if (answer && "place" in answer) {
    const after = taken(before, id, to, answer.place, rev, o.text);
    openedFor.delete(id);
    if (after === before) {
      // Left or turned off elsewhere while the app was answering: what it made is its own now, and the person is told so.
      deps.toast(`${answer.place.where} keeps it as its own copy: it stopped being shared before it got there.`);
      push([...apps, to]);
      return;
    }
    commit(after);
    deps.announce(`It is on ${answer.place.where} now, the same as before, not a copy.`);
  } else {
    const after = notTaken(before, id);
    openedFor.delete(id);
    // No pending offer remains after it was left or forgotten; do not write or report its failure.
    if (after === before) return;
    commit(after);
    const why = answer && "refused" in answer ? answer.refused : reply.error?.code === "timeout" ? `${toName} did not answer.` : `This version of ${toName} cannot take it.`;
    deps.toast(`Not put on ${toName}: ${why}`);
  }
  push(apps);
}

/** The first words of a text, for a line that names it. */
const nameOfText = (text: string): string => {
  const line = text.split("\n").find((l) => l.trim())?.trim() ?? "";
  return line.length > 40 ? `${line.slice(0, 39).trimEnd()}…` : line;
};
/** Two places changed before either had caught up: said once, wherever the person is; the item itself offers the choice. */
const sayKept = (text: string): void => {
  const name = nameOfText(text);
  deps.toast(`${name ? `“${name}”` : "A linked note"} was changed in two places at once. Both versions are kept: open it to choose one.`);
};

/**
 * Two edits were joined: said once. A place that keeps writing before it has followed the join only makes its version longer:
 * the same join, so nothing is said again and the first toast's Undo puts back what both read by then.
 */
function sayJoined(before: SurfaceBook, id: string, j: Joined): void {
  const same = sameJoin(before, id, joins.get(id), j);
  joins.delete(id); joins.set(id, same ?? j);
  for (const old of [...joins.keys()].slice(0, -JOINS_MAX)) joins.delete(old);
  if (!same) deps.toast(joinWords(j), () => undoJoin(id));
}
/** The person pressed Undo on a join: both versions wait for a choice, as if they had not been joined. */
function undoJoin(id: string): void {
  const j = joins.get(id), book = surfaceBook.peek();
  joins.delete(id);
  if (!labSurface.peek()) return;
  const next = j ? unjoin(book, id, j) : book;
  if (next === book) { deps.toast(book.objects.some((o) => o.id === id) ? "It stays joined: it has other versions to choose from first." : "It stays joined: it is not in several places any more."); return; }
  commit(next);
  push(appsOf(next, id));
  deps.announce("Both versions are back. Choose which one to keep.");
}

/** One message from a view of `app`, pane `itemId`. Ignored with the lab off or from an app that does not take part. */
export function onSurfaceMessage(itemId: string, app: string, msg: SurfaceMessage): void {
  if (!isSurfaceApp(app)) return;
  // A hello is remembered with the lab off too (the pane id only), so turning the lab on can tell the views already open.
  if (msg.type === "surface.hello") listening.set(itemId, app);
  if (!labSurface.peek()) return;
  const now = deps.now();
  let book = expire(surfaceBook.peek(), now);
  // A "Put on …" that ran out of time: every view hears it, so the one that asked stops waiting and can ask again.
  if (book !== surfaceBook.peek()) { commit(book); push(); }
  switch (msg.type) {
    case "surface.hello": {
      push([app]);
      for (const o of book.objects) if (o.pending?.app === app) void offer(o.id);
      return;
    }
    case "surface.put": {
      const toName = deps.nameOf(msg.to);
      if (!deps.installed(msg.to)) { deps.toast(`Not put on ${toName}: ${toName} is not installed in this workspace.`); return; }
      const r = putOn(book, app, msg.place, msg.text, msg.to, now, toName, () => newSurfaceId(now), deps.nameOf);
      if (!r.ok) { deps.toast(r.reason); push([app]); return; }
      const kept = (b: SurfaceBook) => b.objects.find((o) => o.id === r.id)?.others?.length ?? 0;
      if (kept(r.book) > kept(book)) sayKept(msg.text);
      if (r.joined) sayJoined(book, r.id, r.joined);
      commit(r.book);
      push(appsOf(r.book, r.id));
      void offer(r.id);
      return;
    }
    case "surface.edit": {
      const r = edited(book, app, msg.id, msg.text);
      if (r.behind) { if (r.book !== book) commit(r.book); push([app]); return; }
      if (r.book === book) return;
      commit(r.book);
      if (r.changed) push(appsOf(r.book, msg.id));
      if (r.kept !== undefined) sayKept(msg.text);
      if (r.joined) sayJoined(book, msg.id, r.joined);
      return;
    }
    case "surface.seen": {
      book = seen(book, app, msg.id, msg.rev);
      if (book !== surfaceBook.peek()) commit(book);
      return;
    }
    case "surface.long": {
      const next = grown(book, app, msg.id, msg.long);
      if (next === book) return;
      commit(next);
      push(appsOf(next, msg.id));
      return;
    }
    case "surface.choose": {
      const apps = appsOf(book, msg.id);
      const r = choose(book, app, msg.id, msg.rev, msg.pick);
      if (!r.ok) { deps.toast(r.reason); push([app]); return; }
      commit(r.book);
      push(apps);
      return;
    }
    case "surface.unlink": {
      const apps = appsOf(book, msg.id);
      const r = leave(book, app, msg.id, msg.why === "deleted" ? now : undefined);
      if (r.book === book) return;
      commit(r.book);
      push(apps);
      return;
    }
    case "surface.restore": {
      const r = restored(book, app, msg.id, msg.place, now);
      if (!r.ok) { deps.toast(`Back on ${msg.place.where}, but not linked again: ${r.reason}.`); return; }
      commit(r.book);
      push(appsOf(r.book, msg.id));
      deps.announce(`Back on ${msg.place.where}, linked as before.`);
      return;
    }
    case "surface.open": {
      const p = placeToOpen(book, app, msg.id, msg.app);
      if (!p) { deps.toast(`It is not in ${deps.nameOf(msg.app)} any more.`); return; }
      deps.open(msg.app, p.params);
      return;
    }
  }
}

let stops: (() => void) | null = null;
/** Follow the lab and the messages. Idempotent. */
export function wireSurface(): void {
  if (stops) return;
  const types = ["surface.hello", "surface.put", "surface.edit", "surface.seen", "surface.unlink", "surface.open", "surface.restore", "surface.long", "surface.choose"] as const;
  for (const t of types) handleCentrally(t, (ctx, msg) => onSurfaceMessage(ctx.itemId, ctx.appId, msg as SurfaceMessage));
  let was = false, swept = false;
  const onStorage = (e: StorageEvent) => {
    if (e.key !== SURFACE_KEY || !labSurface.peek() || ignorePersistedLinks) return;
    surfaceBook.value = parseBook(deps.load());
    push();
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  const stopLab = effect(() => {
    const on = labSurface.value;
    // Links left on this device by a window that closed before it could forget them (the lab went off elsewhere, or the
    // write failed): forgotten once the settings have been read and say off, so turning the lab on later starts clean.
    if (labsKnown.value && !swept) {
      swept = true;
      if (!on && !was && deps.load() != null) ignorePersistedLinks = deps.save(null) !== true;
    }
    if (on && !was && !ignorePersistedLinks) surfaceBook.value = parseBook(deps.load());
    if (!on && was) {
      // Off forgets the links; the items stay as they are in their apps.
      ignorePersistedLinks = true;
      commit(emptyBook());
      taking.clear(); openedFor.clear(); joins.clear();
    }
    if (on || was) untracked(() => push());
    was = on;
  });
  // After the links are read: a workspace renamed or deleted (here, in another window, or while the lab's apps were closed).
  const stopWorkspaces = effect(() => {
    const names = labSurface.value ? deps.workspaces() : null;
    if (!names) return;
    untracked(() => {
      const book = surfaceBook.peek(), next = followWorkspaces(book, names);
      if (next === book) return;
      commit(next);
      push();
    });
  });
  stops = () => { stopWorkspaces(); stopLab(); if (typeof window !== "undefined") window.removeEventListener("storage", onStorage); };
}

/** Test hook: stop following and forget everything in memory (storage is left to the test). */
export function resetSurfaceForTest(): void {
  stops?.(); stops = null;
  listening.clear(); taking.clear(); openedFor.clear(); joins.clear();
  ignorePersistedLinks = false;
  surfaceBook.value = emptyBook();
}
