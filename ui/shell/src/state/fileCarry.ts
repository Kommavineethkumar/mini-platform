// Take a file along (Labs: `labs.filedrag`, off; CONTRACT § 5, "Files dropped on a view"): the person picks files up in Files and
// drops them on another open pane. App frames cannot read a drag that began in another frame, so the shell carries it: Files says
// what was picked up, the shell draws a drop area over each pane that takes it (frame/FileDrop.tsx), and the drop, or a press in
// the shell's own menu, hands the paths to that one view.
//
// Only Files' own frames may start it. It is offered only to panes on screen that work in the same place (workspace and project),
// because a path means nothing elsewhere and is nobody's business there. Two kinds of pane take files: one that said so
// (`files.into`), and one whose app opens this kind of file by its manifest (`open.file`: Editor, Tables, Reader).
// The names and paths stay in memory and leave it only on the drop.
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { Context, IntentHandler } from "@mini/types";
import { FILES_TAKE, acceptsFiles, type CarriedFile, type FilesInto, type FilesTaken } from "@mini/types/fileDrop";
import type { IconName } from "@mini/kit";
import { parsePagesAnswer } from "@mini/sdk/pages";
import { computed, effect, signal } from "@preact/signals";
import { req } from "../api/client";
import { broadcast, callFrame, frameById, handleCentrally, onFrameReady, post, tapFrameMessages, type FrameCtx } from "../frame/bridge";
import { announce } from "./announce";
import { showAppMenu } from "./appMenu";
import { sameContext } from "./contextSwitch";
import { fileKind } from "./intents";
import { FILES_APP, NOTES_APP } from "./labs";
import { labFileDrag } from "./labSignals";
import { columnSlots, dockOf, type ViewItem } from "./layout";
import { recordSeam } from "./seamsSession";
import { activeContext, appById, itemTitle, layout, maxPanes, openView, toast } from "./store";

/** The command that tells Files and Notes the lab is on. Files hears it again whenever other panes take files, to look again. */
export const FILE_DRAG_COMMAND = "labs.filedrag";
/** How long the app has to answer: a note or a board may still be loading. */
export const TAKE_TIMEOUT_MS = 8000;

interface Takes { into: FilesInto; accept: readonly string[] }
/** What each view said it takes, by view item id. In memory, and gone with the view's document. */
export const fileTakers = signal<ReadonlyMap<string, Takes>>(new Map());
function setTakes(itemId: string, takes: Takes | null): void {
  if (!takes && !fileTakers.peek().has(itemId)) return;
  const next = new Map(fileTakers.peek());
  if (takes) next.set(itemId, takes); else next.delete(itemId);
  fileTakers.value = next;
}

/** The view of each app that opens the file, by app id. */
type Openers = ReadonlyMap<string, string>;
interface Carry { from: string; files: readonly CarriedFile[]; openers: Openers }
/** What is being dragged out of Files now. */
export const fileCarry = signal<Carry | null>(null);

/** The words over a pane, and in the menu. */
export const FILE_WORDS: Record<FilesInto, string> = { note: "Add to this note", message: "Attach to your message", board: "Add to this board", card: "Add to this card", event: "Add to this event", here: "Open here" };
export const FILE_ICON: Record<FilesInto, IconName> = { note: "note", message: "chat", board: "present", card: "kanban", event: "calendar", here: "popout" };

// ---------------------------------------------------------------- who takes it

const shownPanes = computed<ViewItem[]>(() => {
  const l = layout.value;
  return [...columnSlots(l, Math.min(l.mode, maxPanes.value) as typeof l.mode), dockOf(l)].filter((i): i is ViewItem => !!i);
});

export interface FileTaker { item: ViewItem; into: FilesInto; /** The app did not ask for files: it is opened with this one, by its manifest. */ opens?: true }

/** The panes on screen that take all of `files`, coming from pane `from`, in the order they stand. */
export function takersOf({ from, files, openers }: Carry): FileTaker[] {
  const source = frameById(from);
  if (!labFileDrag.value || source?.appId !== FILES_APP) return [];
  const said = fileTakers.value, here = activeContext.value;
  return shownPanes.value.flatMap((item): FileTaker[] => {
    const ctx = frameById(item.id);
    if (item.id === from || item.appId === FILES_APP || !ctx?.ready || ctx.appId !== item.appId || !sameContext(ctx.context, source.context)) return [];
    const takes = said.get(item.id);
    if (takes && acceptsFiles(takes.accept, files)) return [{ item, into: takes.into }];
    // A view is opened in the window's own workspace, which the pane then has to be in.
    return openers.get(item.appId) === item.viewId && sameContext(ctx.context, here as Context | null) ? [{ item, into: "here", opens: true }] : [];
  });
}

/** What an app is opened with. A file Mini has no other kind for is text, as in Files' own "Open in Editor" (a Makefile); a table keeps its own type. */
const openData = (file: CarriedFile): Record<string, string> => ({ path: `${WORKSPACE}/${file.path}`, ...(fileKind({ path: file.path }) === "text" && !/\.[ct]sv$/i.test(file.name) ? { mime: "text/plain" } : {}) });

/** The apps that open this file, by what the host says of their manifests. One file only: several at once is no question for "Open here". */
async function openersOf(files: readonly CarriedFile[]): Promise<Openers> {
  const [file] = files;
  if (!file || files.length > 1 || file.kind === "folder") return new Map();
  try {
    const q = new URLSearchParams({ intent: "open.file", from: FILES_APP, context: "current", ...openData(file) });
    const { handlers } = await req<{ handlers?: IntentHandler[] }>("GET", `/api/v1/intents?${q}`);
    return new Map((handlers ?? []).flatMap((h) => (h.kind === "view" && h.view ? [[h.appId, h.view] as const] : [])));
  } catch { return new Map(); }
}

// ---------------------------------------------------------------- handing over

/** Give pane `to` the files. Only from the person's drop or press; checked again, since a pane may have changed under it. */
export async function giveFiles(carry: Carry, to: FileTaker, at?: { x: number; y: number }): Promise<boolean> {
  const name = appById.peek().get(to.item.appId)?.manifest.name ?? "That app";
  const taker = takersOf(carry).find((t) => t.item.id === to.item.id && t.into === to.into), ctx = frameById(to.item.id), [first] = carry.files;
  if (!taker || !ctx || !first) { toast(`${name} is not ready. Try again in a moment.`, { icon: "warn" }); return false; }
  if (taker.opens) {
    if (openView({ appId: taker.item.appId, viewId: taker.item.viewId, instance: taker.item.id, params: { intent: "open.file", data: openData(first) } }) === null) return false;
  } else {
    const taken: FilesTaken = { files: carry.files.map(({ path, name: n, kind }) => ({ path, name: n, kind })), ...(at ? { at } : {}) };
    const got = await callFrame(ctx, FILES_TAKE, taken, TAKE_TIMEOUT_MS);
    const answer = got.error ? { ok: false as const, reason: "" } : parsePagesAnswer(got.output);
    if (!answer.ok) { toast(answer.reason || `${name} could not take ${carry.files.length > 1 ? "those files" : "that file"}. Try again.`, { icon: "warn" }); return false; }
    // The others say it themselves, with Undo. A message only shows a chip.
    if (taker.into === "message") announce("Attached to your message.");
  }
  recordSeam({ from: { app: FILES_APP, item: carry.from }, to: { app: to.item.appId, item: to.item.id }, kind: "drop", content: "file" });
  return true;
}

// ---------------------------------------------------------------- the drag

let stop: (() => void) | undefined;
export function endFileCarry(): void {
  fileCarry.value = null;
  stop?.(); stop = undefined;
}
/** Every way a drag ends. Files says it too, but its row may have left the list before the drag did. */
function watchEnd(): void {
  if (stop || typeof window === "undefined") return;
  const key = (e: KeyboardEvent) => { if (e.key === "Escape") endFileCarry(); };
  // The drop area's own listener reads what is carried first.
  const soon = () => queueMicrotask(endFileCarry);
  window.addEventListener("blur", endFileCarry);
  window.addEventListener("dragend", soon);
  window.addEventListener("drop", soon);
  // No pointer moves while something is dragged: one that does, with no button held, says it is over.
  const moved = (e: PointerEvent) => { if (!e.buttons) endFileCarry(); };
  window.addEventListener("pointermove", moved);
  window.addEventListener("keydown", key, true);
  stop = () => {
    window.removeEventListener("blur", endFileCarry);
    window.removeEventListener("dragend", soon);
    window.removeEventListener("drop", soon);
    window.removeEventListener("pointermove", moved);
    window.removeEventListener("keydown", key, true);
  };
}

/** Files' frame says what the person picked up, or that they let go. */
export async function carryFiles(ctx: Pick<FrameCtx, "appId" | "itemId">, files: readonly CarriedFile[] | null): Promise<void> {
  if (ctx.appId !== FILES_APP || !labFileDrag.peek()) return;
  if (!files) { if (fileCarry.peek()?.from === ctx.itemId) endFileCarry(); return; }
  const carry: Carry = { from: ctx.itemId, files, openers: new Map() };
  fileCarry.value = carry;
  watchEnd();
  const openers = await openersOf(files);
  if (openers.size && fileCarry.peek() === carry) fileCarry.value = { ...carry, openers };
}

// ---------------------------------------------------------------- without a mouse

/** Whether any open pane takes the files; with `at` (in Files' own view), Mini's menu of those panes. Files learns only the yes or no. */
export async function offerFiles(ctx: FrameCtx, files: readonly CarriedFile[], at?: { x: number; y: number }): Promise<boolean> {
  if (ctx.appId !== FILES_APP || !labFileDrag.peek()) return false;
  const carry: Carry = { from: ctx.itemId, files, openers: await openersOf(files) }, takers = takersOf(carry);
  if (!at || !takers.length) return takers.length > 0;
  const words = (t: FileTaker, full: boolean): string => {
    const { app, title } = itemTitle(t.item);
    return `${FILE_WORDS[t.into]} · ${full && title ? `${app}, ${title}` : app}`;
  };
  const place = pointInWindow(ctx.itemId, at);
  showAppMenu({
    ...place,
    items: takers.map((t) => ({ id: t.item.id, icon: FILE_ICON[t.into], label: words(t, takers.some((o) => o !== t && words(o, false) === words(t, false))) })),
    answer: (id) => { const to = takers.find((t) => t.item.id === id); if (to) void giveFiles(carry, to); },
  });
  return true;
}

function pointInWindow(itemId: string, at: { x: number; y: number }): { x: number; y: number } {
  const frame = [...document.querySelectorAll<HTMLIFrameElement>("iframe[data-item]")].find((f) => f.dataset.item === itemId), r = frame?.getBoundingClientRect();
  if (!frame || !r) return at;
  // Mini may draw its frames scaled (the interface size).
  const scale = frame.clientWidth > 0 && r.width > 0 ? r.width / frame.clientWidth : 1;
  return { x: r.left + at.x * scale, y: r.top + at.y * scale };
}

// ---------------------------------------------------------------- wiring

handleCentrally("files.into", (ctx, msg) => setTakes(ctx.itemId, msg.into ? { into: msg.into, accept: msg.accept } : null));
handleCentrally("files.carry", (ctx, msg) => { void carryFiles(ctx, msg.files); });
handleCentrally("files.offer", (ctx, msg) => { void offerFiles(ctx, msg.files, msg.at).then((any) => post(ctx, { type: "files.offer.result", re: msg.id, any })); });
// A new document in the view: what the old one took is gone.
tapFrameMessages((ctx, msg) => { if (msg.type === "hello") { setTakes(ctx.itemId, null); if (fileCarry.peek()?.from === ctx.itemId) endFileCarry(); } });

const hears = (appId: string) => appId === FILES_APP || appId === NOTES_APP;
const say = (on: boolean) => ({ type: "command", name: FILE_DRAG_COMMAND, args: { on } });
let wired = false;
/** Tell Files (which starts it) and Notes (which draws the way back to a file) whether the lab is on. Off from the start, nothing is said. */
export function wireFileCarry(): void {
  if (wired) return;
  wired = true;
  let last = false;
  effect(() => {
    const on = labFileDrag.value;
    if (on === last) return;
    last = on;
    if (!on) endFileCarry();
    broadcast(say(on), (c) => hears(c.appId));
  });
  // Other panes, or another note or board in one: Files asks again who takes the open file. Which ones they are is not said.
  let seen: string | undefined;
  effect(() => {
    const now = labFileDrag.value ? shownPanes.value.map((i) => `${i.id}:${i.appId}:${i.viewId}:${JSON.stringify(fileTakers.value.get(i.id) ?? null)}`).join("|") : undefined;
    const before = seen;
    seen = now;
    if (now !== undefined && before !== undefined && now !== before) broadcast(say(true), (c) => c.appId === FILES_APP);
  });
  onFrameReady((ctx) => { if (hears(ctx.appId) && labFileDrag.peek()) post(ctx, say(true)); });
}
