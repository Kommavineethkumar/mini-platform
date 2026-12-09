// Circle it (Labs: labs.circleit), the store. A pen stroke reaches here as points: from an app frame (`ink.stroke`, which the
// SDK sends only while the shell asked with `ink.watch`) or from the shell's own window (frame/CircleIt.tsx). When it ends it
// is read (state/circleit.ts) against the panes on screen, and what Mini read is put to the person as a prompt with Do it and
// Not that. Nothing acts before Do it. What Do it may do, and nothing else:
//   loop      Notes selects that block (`ink.pick`)
//   strike    Notes cuts that block (`ink.cut`), through the same path as typing; Undo puts it back (`ink.uncut`)
//   arrow     a patch cable is plugged from Notes (Selected text) into the other pane's input, through the same plugCable the
//             ports use, and the block crosses it once; Undo takes the crossing back and unplugs it
//   scribble  the cables across that seam are unplugged; Undo plugs them back in
// Arrows and scribbles need Patch cables (labs.cables) on, and say so when it is off. Everything is in this window's memory.
import { batch, signal } from "@preact/signals";
import { broadcast, callFrame, frameById, handleCentrally } from "../frame/bridge";
import { frameEl } from "../frame/layoutEdit/pointFrame";
import { announce } from "./announce";
import { canPlug, cableLine, inputsOf, NOTES_APP, PLUG_WORDS, PORTS, type Cable, type Crossing } from "./cables";
import { cables, cross, plugCable, undoCrossing, unplugCable } from "./cablesStore";
import { addPoints, cablesAcross, quoted, readStroke, toFrame, toWindow, type PaneBox, type Pt } from "./circleit";
import type { FrameCommandReply } from "./bridgeMsg";
import { findItem } from "./layout";
import { labCables, labCircleIt } from "./labs";
import { lockedPanes } from "./paneLocks";
import { appById, focused, layout } from "./store";

/** The stroke being drawn now, in the window's coordinates, for the ink trace. */
export const inkTrace = signal<readonly Pt[] | null>(null);

export type InkPromptState = "ask" | "working" | "done" | "info";
/** What Mini read and what it would do (ask), is doing, did (done, maybe with Undo), or why it did nothing (info). */
export interface InkPrompt {
  id: number;
  state: InkPromptState;
  title: string;
  detail: string;
  /** The same command without a pen. */
  twin?: string;
  /** The label of the press that acts (ask only). */
  act?: string;
  /** Done, and Undo can take it back. */
  undo?: boolean;
}
export const inkPrompt = signal<InkPrompt | null>(null);

export interface InkDeps {
  call: (item: string, name: string, args: unknown) => Promise<FrameCommandReply>;
  /** Where a frame sits in the window now, or null when it is not on screen. */
  frameAt: (item: string) => { x: number; y: number } | null;
  /** The panes on screen, in the window's coordinates. */
  panes: () => PaneBox[];
  nameOf: (app: string) => string;
}

export const inkDeps: InkDeps = {
  call: (item, name, args) => {
    const ctx = frameById(item);
    return ctx ? callFrame(ctx, name, args, 3000) : Promise.resolve({ error: { code: "not_found", message: "That pane is not open." } });
  },
  frameAt: (item) => {
    const f = frameEl(item);
    if (!f) return null;
    const r = f.getBoundingClientRect();
    return r.width > 0 && r.height > 0 ? { x: r.left, y: r.top } : null;
  },
  panes: () => {
    if (typeof document === "undefined") return [];
    const l = layout.peek();
    return [...document.querySelectorAll<HTMLElement>("section.pane[data-pane]")].flatMap((el) => {
      const item = el.dataset.pane ?? "";
      const r = el.getBoundingClientRect();
      const app = findItem(l, item)?.appId ?? frameById(item)?.appId;
      return item && app && r.width > 0 && r.height > 0 ? [{ item, app, x: r.left, y: r.top, w: r.width, h: r.height }] : [];
    });
  },
  nameOf: (app) => appById.peek().get(app)?.manifest.name ?? app,
};

let deps: InkDeps = inkDeps;
/** Test hook: swap the frame call, the geometry and the names. */
export function setInkDepsForTest(d: Partial<InkDeps> | null): void { deps = d ? { ...inkDeps, ...d } : inkDeps; }

// ---------------------------------------------------------------- the prompt

let seq = 0;
let doIt: (() => Promise<void>) | null = null;
let undoIt: (() => Promise<void>) | null = null;
let infoTimer: ReturnType<typeof setTimeout> | null = null;
/** An info prompt goes by itself after this long; a question and a result with Undo stay until answered or closed. */
export const INFO_MS = 6000;

function show(p: Omit<InkPrompt, "id">, act: (() => Promise<void>) | null = null, undo: (() => Promise<void>) | null = null): void {
  if (infoTimer) { clearTimeout(infoTimer); infoTimer = null; }
  doIt = act; undoIt = undo;
  const next = { ...p, id: ++seq, ...(undo ? { undo: true } : {}) };
  inkPrompt.value = next;
  announce(`${p.title} ${p.detail}`, { priority: p.state === "ask" ? "assertive" : "polite" });
  if (p.state === "info") infoTimer = setTimeout(() => { infoTimer = null; if (inkPrompt.peek()?.id === next.id) inkPrompt.value = null; }, INFO_MS);
}
const info = (title: string, detail: string) => show({ state: "info", title, detail: `${detail} Nothing changed.` });
const failed = (title: string, why: string) => show({ state: "info", title, detail: why });

/** Not that: drop what Mini read. Nothing changed. */
export function inkNotThat(): void {
  if (!inkPrompt.peek()) return;
  const asked = inkPrompt.peek()?.state === "ask";
  closeInk();
  if (asked) announce("Dropped. Nothing changed.");
}

/** Close the prompt (a result's Undo goes with it). */
export function closeInk(): void {
  if (infoTimer) { clearTimeout(infoTimer); infoTimer = null; }
  doIt = null; undoIt = null;
  inkPrompt.value = null;
}

/** Do it: the person's press on what Mini read. */
export async function inkDo(): Promise<void> {
  const p = inkPrompt.peek();
  const run = doIt;
  if (p?.state !== "ask" || !run || !labCircleIt.peek()) return;
  doIt = null;
  inkPrompt.value = { ...p, state: "working" };
  await run();
}

/** Undo the last thing Do it did, while its result is showing. */
export async function inkUndo(): Promise<void> {
  const p = inkPrompt.peek();
  const run = undoIt;
  if (p?.state !== "done" || !run) return;
  undoIt = null;
  inkPrompt.value = { ...p, state: "working", undo: false };
  await run();
}

// ---------------------------------------------------------------- strokes

type Stroke = { src: string; pts: Pt[] };
let stroke: Stroke | null = null;

/** Part of a pen stroke, already in the window's coordinates. `src` names where it is drawn (a frame's item, or "shell"). */
export function inkPoints(src: string, phase: "start" | "move" | "end" | "cancel", pts: readonly Pt[]): void {
  if (!labCircleIt.peek()) { stroke = null; inkTrace.value = null; return; }
  if (phase === "start") stroke = { src, pts: [...pts] };
  else if (!stroke || stroke.src !== src) return;
  else if (phase === "cancel") { stroke = null; inkTrace.value = null; return; }
  else stroke = { src, pts: addPoints(stroke.pts, pts) };
  inkTrace.value = stroke.pts;
  if (phase !== "end") return;
  const done = stroke.pts;
  stroke = null;
  // The trace stays a moment so the person sees what was read; frame/CircleIt.tsx fades it.
  setTimeout(() => { if (!stroke) inkTrace.value = null; }, 450);
  void readInk(done);
}

/** A stroke forwarded by an app frame (`ink.stroke`), in that frame's viewport. Dropped when the frame is not on screen. */
export function inkFromFrame(item: string, phase: "start" | "move" | "end" | "cancel", pts: readonly (readonly [number, number])[]): void {
  if (!labCircleIt.peek()) return;
  const f = deps.frameAt(item);
  if (!f) { if (stroke?.src === item) { stroke = null; inkTrace.value = null; } return; }
  inkPoints(item, phase, pts.map((p) => toWindow(f, p)));
}

/** What a block is, as Notes answers `ink.at`. */
interface BlockInfo { id: string; label: string; noun: string }

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

function blockOf(reply: FrameCommandReply): BlockInfo | null {
  const o = reply.output;
  if (!isRec(o) || !isRec(o.block)) return null;
  const { id, label, noun } = o.block;
  if (typeof id !== "string" || typeof label !== "string" || typeof noun !== "string" || !id || id.length > 120) return null;
  return { id, label: clip(label.replace(/\s+/g, " ").trim(), 60) || "this block", noun: /^[a-z ]{1,20}$/.test(noun) ? noun : "block" };
}

/** Ask Notes in pane `pane` which block is at window point `at` (or at its caret). */
async function blockAt(pane: string, at: Pt | "caret"): Promise<BlockInfo | null> {
  let args: unknown = { caret: true };
  if (at !== "caret") {
    const f = deps.frameAt(pane);
    if (!f) return null;
    args = toFrame(f, at);
  }
  return blockOf(await deps.call(pane, "ink.at", args));
}

const answerOf = (reply: FrameCommandReply): { ok: true; text?: string; token?: string } | { ok: false; reason: string } => {
  if (reply.error) return { ok: false, reason: reply.error.code === "not_found" ? "Notes in this pane cannot do that yet." : reply.error.code === "timeout" ? "Notes did not answer in time." : clip(reply.error.message || "Notes could not do it.", 140) };
  const o = reply.output;
  if (isRec(o) && o.ok === true) return { ok: true, ...(typeof o.text === "string" ? { text: o.text } : {}), ...(typeof o.token === "string" ? { token: o.token } : {}) };
  return { ok: false, reason: isRec(o) && typeof o.reason === "string" ? clip(o.reason, 140) : "Notes could not do it." };
};

const PICK_TWIN = "Without a pen: put the cursor in it and choose “Pick the paragraph at the cursor” in the command bar (⌘K).";
const CUT_TWIN = "Without a pen: put the cursor in it and choose “Cut the paragraph at the cursor” in the command bar (⌘K).";
const PLUG_TWIN = "Without a pen: the dots and rings in the pane headers plug the same cable.";
const UNPLUG_TWIN = "Without a pen: press the count on the cable and choose Unplug.";

/** Propose a loop (pick) or strike (cut) on block `b` of the Notes pane `pane`. */
function proposeBlock(kind: "loop" | "strike", pane: string, b: BlockInfo): void {
  const q = quoted(b.label);
  if (kind === "loop") {
    show({ state: "ask", title: `Pick this ${b.noun}?`, detail: `${q} in Notes. Picking selects it there; nothing else changes.`, twin: PICK_TWIN, act: "Do it" }, async () => {
      const a = answerOf(await deps.call(pane, "ink.pick", { id: b.id }));
      if (!a.ok) { failed("Could not pick it", a.reason); return; }
      show({ state: "done", title: `Picked ${q}`, detail: "It is selected in Notes." });
    });
    return;
  }
  show({ state: "ask", title: `Cut this ${b.noun}?`, detail: `${q} comes out of the note in Notes. You can undo it.`, twin: CUT_TWIN, act: "Do it" }, async () => {
    const a = answerOf(await deps.call(pane, "ink.cut", { id: b.id }));
    if (!a.ok || !a.token) { failed("Could not cut it", a.ok ? "Notes did not say how to put it back, so it may not have cut it." : a.reason); return; }
    const token = a.token;
    show({ state: "done", title: `Cut ${q} from Notes`, detail: "Undo puts it back where it was." }, null, async () => {
      const u = answerOf(await deps.call(pane, "ink.uncut", { token }));
      if (!u.ok) { failed("Could not put it back", u.reason); return; }
      show({ state: "done", title: `Put ${q} back`, detail: "The note is as it was." });
    });
  });
}

/** Propose plugging block `b` of Notes pane `from` into pane `to`. */
function proposePlug(from: PaneBox, to: PaneBox, b: BlockInfo): void {
  const q = quoted(b.label), app = deps.nameOf(to.app);
  if (!labCables.peek()) { info("Arrows need Patch cables", `An arrow plugs ${q} into ${app} as a patch cable. Turn on Patch cables in Settings › Labs to use it.`); return; }
  const port = inputsOf(to.app)[0];
  if (!port) { info(`${app} takes no cable`, `An arrow plugs a block into a pane that takes one: Notes takes a new line, the Agent a message draft. ${app} takes none.`); return; }
  const out = { app: NOTES_APP, item: from.item, port: "selection" as const }, inn = { app: to.app, item: to.item, port };
  const v = canPlug(cables.peek(), out, inn, lockedPanes.peek());
  if (!v.ok) { info(`Cannot plug into ${app}`, PLUG_WORDS[v.reason]); return; }
  show({
    state: "ask", title: `Plug ${q} into ${app}?`, act: "Do it", twin: PLUG_TWIN,
    detail: `A patch cable from Notes (Selected text) into ${app} (${PORTS[port].long}). ${q} crosses first; what you select in Notes later crosses too, until you unplug it. On this device only.`,
  }, async () => {
    const no = plugCable(out, inn);
    if (no) { failed("Could not plug it in", no); return; }
    const c = cables.peek().find((k) => k.from.item === out.item && k.from.port === out.port && k.to.item === inn.item && k.to.port === inn.port);
    const a = answerOf(await deps.call(from.item, "ink.pick", { id: b.id, select: false }));
    let x: Crossing | null = null;
    if (c && a.ok && a.text) x = await cross(c, a.text);
    const landed = x?.state === "landed";
    const said = landed ? `${q} crossed into ${app}. Change what you select in Notes and it crosses again.`
      : x?.state === "refused" ? `The cable is in, but ${q} did not land: ${x.note ?? ""}`
      : !a.ok ? `The cable is in, but ${q} did not cross: ${a.reason}`
      : `The cable is in. ${q} did not cross yet.`;
    show({ state: "done", title: `Plugged into ${app}`, detail: said }, null, async () => {
      if (x?.state === "landed") await undoCrossing(x.id);
      if (c && cables.peek().some((k) => k.id === c.id)) unplugCable(c.id);
      show({ state: "done", title: "Unplugged it", detail: landed ? `The cable is out and ${q} was taken back where ${app} could.` : "The cable is out." });
    });
  });
}

/** Propose unplugging the cables across the seam between `a` and `b`. */
function proposeUnplug(a: PaneBox, b: PaneBox): void {
  if (!labCables.peek()) { info("Scribbles need Patch cables", "A scribble across a seam unplugs the cable there. Turn on Patch cables in Settings › Labs to use it."); return; }
  const list = cablesAcross(cables.peek(), a.item, b.item);
  if (!list.length) { info("No cable runs across this seam", `Nothing is plugged between ${deps.nameOf(a.app)} and ${deps.nameOf(b.app)}.`); return; }
  const one = list.length === 1 && list[0];
  const what = one ? `the cable ${cableLine(one, deps.nameOf)}` : `the ${list.length} cables between ${deps.nameOf(a.app)} and ${deps.nameOf(b.app)}`;
  show({ state: "ask", title: one ? "Unplug this cable?" : `Unplug ${list.length} cables?`, detail: `Unplug ${what}. Nothing more crosses; what already crossed stays where it landed.`, twin: UNPLUG_TWIN, act: "Do it" }, async () => {
    const gone: Cable[] = list.filter((c) => cables.peek().some((k) => k.id === c.id));
    batch(() => { for (const c of gone) unplugCable(c.id); });
    show({ state: "done", title: gone.length === 1 ? "Unplugged it" : `Unplugged ${gone.length} cables`, detail: "Undo plugs them back in." }, null, async () => {
      const refused = gone.map((c) => plugCable(c.from, c.to)).filter((r): r is string => !!r);
      if (refused.length) { failed("Could not plug every cable back", refused[0] ?? ""); return; }
      show({ state: "done", title: "Plugged back in", detail: "The cables are as they were." });
    });
  });
}

/** Read a finished stroke and put what Mini read to the person. */
export async function readInk(pts: readonly Pt[]): Promise<void> {
  if (!labCircleIt.peek()) return;
  const panes = deps.panes();
  const r = readStroke(pts, panes);
  if (!r) { info("Not read as a command", "Mini reads a loop or a strike on a paragraph in Notes, an arrow from one into another pane, or a scribble across a seam."); return; }
  if (r.kind === "scribble") { proposeUnplug(r.a, r.b); return; }
  const pane = r.kind === "arrow" ? r.from : r.pane;
  if (pane.app !== NOTES_APP) {
    info(r.kind === "arrow" ? "An arrow starts on a paragraph in Notes" : "Nothing to pick there", `Mini reads ${r.kind === "arrow" ? "arrows" : r.kind === "loop" ? "loops" : "strikes"} on paragraphs and list items in Notes for now.`);
    return;
  }
  const b = await blockAt(pane.item, r.at);
  if (!b) { info(r.kind === "arrow" ? "An arrow starts on a paragraph" : "No paragraph there", r.kind === "arrow" ? "Start the arrow on a paragraph or list item in Notes." : "Draw it over a paragraph or list item of the open note."); return; }
  if (r.kind === "arrow") proposePlug(pane, r.to, b);
  else proposeBlock(r.kind, pane.item, b);
}

/** The typed twin of a loop or a strike: the block at the cursor in the focused Notes pane. */
export async function inkAtCaret(kind: "loop" | "strike"): Promise<void> {
  if (!labCircleIt.peek()) return;
  const it = focused.peek();
  if (!it || it.appId !== NOTES_APP) { info("Put the cursor in Notes first", `Click into a paragraph of a note, then choose “${kind === "loop" ? "Pick" : "Cut"} the paragraph at the cursor” again.`); return; }
  const b = await blockAt(it.id, "caret");
  if (!b) { info("No paragraph at the cursor", "Put the cursor in a paragraph or list item of the open note."); return; }
  proposeBlock(kind, it.id, b);
}

/** Test hook: forget everything. */
export function resetInkForTest(): void {
  closeInk();
  stroke = null; inkTrace.value = null; seq = 0;
  deps = inkDeps;
}

let stopWire: (() => void) | null = null;
/**
 * Follow the lab: while it is on every app frame is told to forward its pen strokes (`ink.watch`; a frame that loads later
 * hears it with its `init`, AppFrame.tsx), and told to stop when it goes off, which also drops a stroke and a prompt. With
 * the lab never on nothing is sent. Idempotent; called once at start.
 */
export function wireCircleIt(): void {
  if (stopWire) return;
  // A frame's pen stroke (checked in bridgeMsg.ts); read only while the lab is on.
  handleCentrally("ink.stroke", (ctx, msg) => inkFromFrame(ctx.itemId, msg.phase, msg.pts));
  let was = false;
  stopWire = labCircleIt.subscribe((on) => {
    if (on || was) broadcast({ type: "ink.watch", on });
    was = on;
    if (!on) { stroke = null; inkTrace.value = null; closeInk(); }
  });
}

/** Test hook: stop following and forget everything. */
export function resetCircleItForTest(): void {
  stopWire?.(); stopWire = null;
  resetInkForTest();
}
