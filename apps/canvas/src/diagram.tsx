// Describe a diagram, get it on the board (Labs: `labsDiagram`). The person's words go to the model set in Settings ›
// Models as one streamed completion (`mini.model.complete`, the `model` capability); the answer is read as Mermaid by
// the parsers the import dialog uses, shown as counts and warnings, and written only when the person presses Insert
// or Apply. It is a plain completion with no tools: nothing is run, read or saved on the person's behalf, and no
// conversation is left behind in the Agent app.
//
//   new       a flowchart or mind map from a description, placed mid-view
//   refine    the selected shapes sent as a flowchart with an instruction; the answer is diffed in (diagramRefine.ts).
//             A selection that is one mind map, or one branch of one, goes as a mind map and comes back as one (mindRefine.ts)
//   children  one selected shape: a few ideas, added under it; under a mind-map node they are mind-map children
//
// Cancel, Back, closing the dialog, a new ask and leaving the board all abort the request: the connection is dropped
// and the host stops the provider call. While the answer streams the dialog counts its lines. App.tsx calls
// `useDiagram` once and draws its overlay; the commands join the menu on their own. Off, or on a board the person can
// only view, nothing of it shows.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { commands, needsEditable, type CommandContext } from "./commands";
import { MAX_CHILDREN, MAX_REPLY_TOKENS, acceptDiagram, childrenPrompt, generatePrompt, linesSoFar, readReply, refinePrompt, runAsk, type Ask, type Diagram, type Reply, type ReplyChunk, type Want } from "./diagramAsk";
import type { DiagramMode, DiagramPanelProps, RefinePath } from "./DiagramPanel";
import { lateView } from "./late";
import { changeWords, childrenGraph, refineBase, refineOps, type RefineBase, type RefineResult } from "./diagramRefine";
import { canvasTextMeasure } from "./exportImage";
import type { Graph } from "./graph/types";
import type { Measure } from "./graph/measure";
import { TEXT_SIZE } from "./graph/measure";
import { refusalFor } from "./graphBoard";
import { mindBase, mindChildrenOps, mindNodeOf, mindRefineOps, mindTarget, type MindBase } from "./mindRefine";
import { isBox, type DocOp, type ShapeId, type World } from "./model";

const DiagramPanel = lateView("The diagram window", () => import("./DiagramPanel").then((m) => m.DiagramPanel), (p: DiagramPanelProps) => p.onClose());

export interface DiagramHost {
  /** The Labs switch. */
  on: boolean;
  ready: boolean;
  boardIdentity: () => string | null;
  readOnly: boolean;
  selection: readonly ShapeId[];
  layout: () => World;
  nextId: () => ShapeId;
  /** Writes the ops as one undo step. False when nothing was written. */
  commit: (ops: DocOp[]) => boolean;
  setSelection: (ids: ShapeId[]) => void;
  font: () => string | null;
  say: (text: string, ok: boolean) => void;
  /** A streamed completion from the person's model (`mini.model.complete`); aborting `signal` drops the request. */
  complete: (req: { messages: { role: "user"; content: string }[]; maxTokens: number }, opts: { signal: AbortSignal }) => AsyncIterable<ReplyChunk>;
  /** Put a new diagram mid-view (mermaid.tsx). */
  place: (read: Diagram, from?: string) => boolean;
}

export interface DiagramFeature {
  /** Retire a pending ask or preview as soon as the settings event arrives, before the next render. */
  syncSwitch: (on: boolean) => void;
  overlay: ComponentChildren;
  /** Open the dialog for a new diagram. */
  open: () => void;
  /** Whether the toolbar should offer it. */
  shown: boolean;
}

/**
 * `mind` is the map, or the branch of one, a refine is of when the selection is one (and `base` is then null); `node` the
 * mind-map node children are for. `path` is how a refine is sent, which the panel says before it is; `under` names the node above several picked branches.
 */
interface Open { board: string; mode: DiagramMode; base: RefineBase | null; mind: MindBase | null; node: ShapeId | null; subject: string; path: RefinePath | null; under: string | null }

const count = (n: number): string => `${n} ${n === 1 ? "shape" : "shapes"}`;
/** A node's text as the panel names it: quoted, and cut when long. */
const quoted = (text: string): string => { const t = text.trim(); return t ? `“${t.length > 40 ? `${t.slice(0, 40)}…` : t}”` : "(no text)"; };

export function useDiagram(host: DiagramHost): DiagramFeature {
  const [open, paintOpen] = useState<Open | null>(null);
  const liveOpen = useRef<Open | null>(null);
  const setOpen = useCallback((next: Open | null) => { liveOpen.current = next; paintOpen(next); }, []);
  const [ask, paintAsk] = useState("");
  const askNow = useRef("");
  const setAsk = useCallback((next: string) => { askNow.current = next; paintAsk(next); }, []);
  const [want, paintWant] = useState<Want>("auto");
  const wantNow = useRef<Want>("auto");
  const setWant = (next: Want) => { wantNow.current = next; paintWant(next); };
  const composing = useRef(false);
  const [unfinished, setUnfinished] = useState(false);
  const composition = useCallback((next: boolean) => { composing.current = next; setUnfinished(next); }, []);
  const [state, paintState] = useState<Ask | null>(null);
  const liveState = useRef<Ask | null>(null);
  const setState = useCallback((next: Ask | null) => { liveState.current = next; paintState(next); }, []);
  const live = useRef(host);
  live.current = host;
  /** Lines of the answer that have streamed in so far, for the wait. */
  const [written, setWritten] = useState(0);
  /** The ask being waited on. Raised to drop one: its answer finds another number and is ignored. */
  const run = useRef(0);
  /** Aborts the request of the ask being waited on. */
  const request = useRef<AbortController | null>(null);
  const usable = host.on && host.ready && !host.readOnly;
  /** The board is being opened again (the host settled who the person is, or the board changed): not ready for a moment, and not taken away. */
  const board = host.boardIdentity();
  const reopening = host.on && (!host.ready || !board);
  const changed = !!open && !!board && open.board !== board;
  /** Nothing left to write into: switched off, or the board is open and the person may not edit it. */
  const gone = !host.on || (host.ready && host.readOnly);

  /** Drops the ask being waited on, if any: its request is aborted and whatever still arrives is ignored. */
  const drop = useCallback(() => { run.current++; request.current?.abort(); request.current = null; setWritten(0); }, []);
  useEffect(() => drop, [drop]);

  const start = useCallback((at: Open, text: string, kind: Want) => {
    const allowed = () => {
      const h = live.current;
      return h.on && h.ready && !h.readOnly && h.boardIdentity() === at.board;
    };
    if (!allowed() || liveOpen.current !== at || composing.current || (at.mode !== "children" && !text.trim()) ||
        liveState.current?.step === "asking" || liveState.current?.step === "ready") return;
    drop();
    const mine = run.current, abort = new AbortController();
    request.current = abort;
    const send = (prompt: string): Promise<Reply> => {
      if (!allowed() || abort.signal.aborted) return Promise.reject(new Error("The original board is not ready. Nothing more was sent."));
      setWritten(0);
      return readReply(
        live.current.complete({ messages: [{ role: "user", content: prompt }], maxTokens: MAX_REPLY_TOKENS }, { signal: abort.signal }),
        (soFar) => { if (run.current === mine) setWritten(linesSoFar(soFar)); },
      );
    };
    const label = at.base?.graph.nodes[0]?.label ?? "";
    const prompt = at.mode === "new" ? generatePrompt(text, kind)
      : at.mode === "refine" ? (at.mind ? refinePrompt(at.mind.text, text, "mindmap") : refinePrompt(at.base?.text ?? "", text))
      : childrenPrompt(label);
    // A reply of the wrong kind is sent back once with the parser's words, then refused: a flowchart is never read as a mind map.
    const accept = acceptDiagram(at.mode === "new" ? kind : at.mode === "refine" && !at.mind ? "flowchart" : "mindmap");
    const stillOnBoard = () => {
      const activeBoard = live.current.boardIdentity();
      return run.current === mine && liveOpen.current === at && (activeBoard === null || activeBoard === at.board);
    };
    void runAsk(send, prompt, { accept, live: stillOnBoard, watch: setState });
  }, [drop, setState]);

  const close = useCallback(() => { drop(); setOpen(null); setState(null); }, [drop, setOpen, setState]);
  const syncSwitch = useCallback((on: boolean) => {
    // Off and on may be batched into one paint. Do not revive the old request, preview or button.
    live.current = { ...live.current, on };
    if (!on && liveOpen.current) close();
  }, [close]);
  const begin = useCallback((mode: DiagramMode) => {
    const h = live.current;
    const board = h.boardIdentity();
    if (!h.on || !h.ready || h.readOnly || !board) return;
    drop();
    setState(null);
    setAsk("");
    composition(false);
    if (mode === "new") { setOpen({ board, mode, base: null, mind: null, node: null, subject: "", path: null, under: null }); return; }
    const world = h.layout();
    const target = mode === "refine" ? mindTarget(world.doc, h.selection) : null, mind = target ? mindBase(world.doc, target.root) : null;
    if (target && mind) { setOpen({ board, mode, base: null, mind, node: null, subject: count(mind.nodes), path: target.path, under: target.several ? quoted(mind.tree.label) : null }); return; }
    const base = refineBase(world.doc, world.tree, h.selection);
    if (!base) { h.say("Nothing in the selection can be read as a diagram.", false); return; }
    if (mode === "children" && base.graph.nodes.length !== 1) { h.say("Select one shape to suggest children for.", false); return; }
    const label = base.graph.nodes[0]?.label.trim();
    const at: Open = { board, mode, base, mind: null, node: mode === "children" ? mindNodeOf(world.doc, h.selection) : null, subject: mode === "children" ? (label ? `“${label}”` : "this shape") : count(base.graph.nodes.length), path: mode === "refine" ? "flowchart" : null, under: null };
    setOpen(at);
    if (mode === "children") start(at, "", "mindmap");
  }, [start, drop, setOpen, setState, setAsk, composition]);

  /** The graph a refine's answer asks for, or null when the answer is not one. */
  const wanted = (at: Open, read: Diagram): Graph | null =>
    !at.base ? null : at.mode === "children" ? (read.kind === "mindmap" ? childrenGraph(at.base, read.tree, MAX_CHILDREN) : null) : read.kind === "flowchart" ? read.graph : null;

  const refine = (at: Open, read: Diagram, nextId: () => ShapeId): RefineResult => {
    const h = live.current, world = h.layout(), font = h.font();
    let measure: Measure | undefined;
    if (font) { const m = canvasTextMeasure(font); measure = (text) => m.width(text, TEXT_SIZE); }
    if (at.mind || at.node) {
      const ctx = { doc: world.doc, tree: world.tree, nextId, ...(measure ? { measure } : {}) };
      if (read.kind !== "mindmap") return { ok: false, reason: "invalid", message: "The answer holds nothing to add." };
      if (at.mind) return mindRefineOps(at.mind, read.tree, ctx);
      if (at.node) return mindChildrenOps(at.node, read.tree, MAX_CHILDREN, ctx);
    }
    const next = wanted(at, read);
    if (!at.base || !next) return { ok: false, reason: "invalid", message: "The answer holds nothing to add." };
    return refineOps(at.base, next, { doc: world.doc, tree: world.tree, nextId, ...(measure ? { measure } : {}) });
  };

  const done = () => {
    const h = live.current;
    if (!open || liveOpen.current !== open || state?.step !== "ready" || liveState.current !== state || !h.on || !h.ready || h.readOnly || h.boardIdentity() !== open.board) return;
    if (open.mode === "new") { if (h.place(state.read, " from your description")) close(); return; }
    const out = refine(open, state.read, h.nextId);
    if (!out.ok) { h.say(out.message, false); if (out.reason === "changed") close(); return; }
    if (!out.ops.length) { close(); return; }
    if (!h.commit(out.ops)) { h.say("The change could not be written to this board.", false); return; }
    h.setSelection(out.select);
    h.say(`Diagram updated: ${changeWords(out.changes)}.`, true);
    close();
  };

  // Commands. `enabled` reads the menu's own context, so they follow the board as it changes.
  useEffect(() => {
    if (!host.on) return;
    const idle = (ctx: CommandContext) => !ctx.presenting;
    const off = [
      commands.register({ id: "diagram.describe", label: "Describe a diagram", keywords: ["ai", "generate", "flowchart", "mind map", "model", "mini"], enabled: (ctx) => idle(ctx) && !ctx.readOnly && live.current.ready, run: () => begin("new") }),
      commands.register({ id: "diagram.refine", label: "Refine diagram", keywords: ["ai", "change", "edit", "model", "mini"], enabled: (ctx) => idle(ctx) && needsEditable(ctx) && live.current.ready, run: () => begin("refine") }),
      commands.register({ id: "diagram.children", label: "Suggest children", keywords: ["ai", "ideas", "expand", "mind map", "model", "mini"], enabled: (ctx) => idle(ctx) && needsEditable(ctx) && live.current.ready && ctx.selection.length === 1 && ctx.selection.every((id) => isBox(ctx.doc.get(id))), run: () => begin("children") }),
    ];
    return () => { for (const undo of off) undo(); };
  }, [host.on, begin]);

  // Switched off, or access taken away, while open: the ask is dropped and nothing is left to write into. A board that is
  // only being opened again is not that: the dialog stays, and waits (`paused`) rather than vanishing under the person.
  useEffect(() => { if (gone) close(); }, [gone, close]);
  useEffect(() => {
    if (!changed) return;
    drop();
    if (liveState.current?.step === "asking") setState(null);
  }, [changed, drop, setState]);

  // What applying would do, worked out against the board as it is now with ids that are never written.
  const ready = state?.step === "ready" ? state : null;
  const doc = host.ready && !changed ? host.layout().doc : null, size = doc?.size ?? 0;
  const change = useMemo(() => {
    if (!open || !ready || !doc || open.mode === "new") return null;
    let n = 0;
    const out = refine(open, ready.read, () => `preview:${++n}` as ShapeId);
    return out.ok ? { words: changeWords(out.changes) } : { words: "", problem: out.message };
    // `refine` reads the live host; the document is a new map after every change, a teammate's included, so the
    // preview is worked out again against the board as it is now.
  }, [open, ready, doc]);
  const full = ready && open?.mode === "new" ? (refusalFor(size, ready.read.cost.total)?.message ?? null) : null;

  const currentPanel = () => liveOpen.current === open && liveState.current === state;
  const clearPreview = () => {
    if (!currentPanel()) return;
    drop();
    setState(null);
  };
  const overlay = open && !gone
    ? <DiagramPanel paused={reopening || changed} pausedReason={changed ? "This diagram belongs to another board. Return to it to continue." : undefined} mode={open.mode} subject={open.subject} path={open.path} under={open.under} ask={ask} want={want} state={state} written={written} change={change} full={full}
        unfinished={unfinished} onComposition={composition} onAsk={setAsk} onWant={setWant}
        onSend={() => { if (currentPanel()) start(open, askNow.current, wantNow.current); }}
        onCancel={() => { if (open.mode === "children") { if (currentPanel()) close(); } else clearPreview(); }}
        onDone={done} onBack={clearPreview} onClose={() => { if (liveOpen.current === open) close(); }} />
    : null;
  return { overlay, open: () => begin("new"), shown: usable, syncSwitch };
}
