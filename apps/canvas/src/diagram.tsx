// Describe a diagram, get it on the board (Labs: `labsDiagram`). The person's words go to the model set in Settings ›
// Models as one streamed completion (`mini.model.complete`, the `model` capability); the answer is read as Mermaid by
// the parsers the import dialog uses, privately previewed for new drawings and revisions, and written only on Insert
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
import { matchesShape } from "./collab";
import { commands, needsEditable, type CommandContext } from "./commands";
import { MAX_CHILDREN, MAX_REPLY_TOKENS, acceptDiagram, childrenPrompt, generatePrompt, linesSoFar, readReply, refinePrompt, runAsk, type Ask, type Diagram, type Reply, type ReplyChunk, type Want } from "./diagramAsk";
import { DiagramPanel, type DiagramDraft, type DiagramMode, type RefinePath } from "./DiagramPanel";
import { changeWords, childrenGraph, refineBase, refineOps, type RefineBase, type Refined, type RefineResult } from "./diagramRefine";
import { canvasTextMeasure } from "./exportImage";
import type { EditConfirmation } from "./edits";
import type { Graph } from "./graph/types";
import type { Measure } from "./graph/measure";
import { TEXT_SIZE } from "./graph/measure";
import { lossWords, type PlaceResult, type PlacedDiagram } from "./graphBoard";
import { costWords } from "./mermaidBoard";
import { mindBase, mindChildrenOps, mindNodeOf, mindRefineOps, mindTarget, type MindBase } from "./mindRefine";
import { attached, isBox, isConnector, textOf, transact, type Doc, type DocOp, type ShapeId, type World } from "./model";
import type { Palette } from "./render";
import { Layout } from "./spatial";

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
  plan: (read: Diagram) => PlaceResult | undefined;
  /** Keep an approval only for the exact open, writable board. */
  draftTarget: () => DraftTarget | null;
  commitConfirmed: (ops: DocOp[]) => Promise<EditConfirmation>;
  palette: () => Palette | null;
}

export interface DiagramFeature {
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
interface Open { board: string; target?: DraftTarget; mode: DiagramMode; base: RefineBase | null; mind: MindBase | null; node: ShapeId | null; subject: string; path: RefinePath | null; under: string | null }

type DraftTarget = { current: () => boolean; writable: () => boolean };
type Review = { draft: DiagramDraft; plan: PlacedDiagram; doc: Doc; target: DraftTarget };
type Placement = "saving" | "unconfirmed" | "not-started";
const BOARD_CHANGED = "The board changed. Go back to make a new preview.";
const WAIT_FOR_BOARD = "The board is not ready to save this diagram.";
function reviewOf(h: DiagramHost, read: Diagram, target: DraftTarget | null): Review | string {
  if (!target?.writable()) return WAIT_FOR_BOARD;
  const { doc } = h.layout(), plan = h.plan(read);
  if (!plan) return WAIT_FOR_BOARD;
  if (!plan.ok) return plan.message;
  const loss = lossWords(plan.losses);
  if (loss) return `This diagram cannot be added as written: ${loss}.`;
  if (plan.ops.some(op => op.op !== "create")) return "This preview can only add new shapes.";
  const next = transact(doc, plan.ops);
  if (next.applied.length !== plan.ops.length || !plan.ops.length) return BOARD_CHANGED;
  const layout = new Layout(next.doc);
  const label = (id: ShapeId) => {
    const s = next.doc.get(id);
    return isBox(s) ? s.text?.trim() || s.kind : "Shape";
  };
  const description = plan.ops.flatMap(({ id }) => {
    const s = next.doc.get(id);
    if (isBox(s)) return [label(id)];
    if (!isConnector(s) || !attached(s.from) || !attached(s.to)) return [];
    return [`${label(s.from.shape)} → ${label(s.to.shape)}${s.text ? ` (${s.text})` : ""}`];
  });
  return { draft: { layout, shapes: plan.ops.map(o => o.id), description, palette: h.palette() }, plan, doc, target };
}

/** Describe the actual patch, not the model's text. Removing a node can also remove attached lines. */
function revision(doc: Doc, out: Refined) {
  const label = (s?: string) => s ? `“${s}”` : "(no text)";
  const labels: string[] = [];
  let linesRemoved = 0;
  for (const op of out.ops) {
    const before = doc.get(op.id), from = textOf(before);
    if (op.op === "delete" && isConnector(before)) linesRemoved++;
    if (op.op === "update") {
      const to = op.patch.text;
      if (typeof to === "string" && to !== from) labels.push(`${isConnector(before) ? "Connector: " : ""}${label(from)} → ${label(to)}`);
    } else {
      const shape = op.op === "create" ? op.shape : before;
      const text = textOf(shape);
      if (text) labels.push(`${op.op === "create" ? "Add" : "Remove"} ${isConnector(shape) ? "connector " : ""}${label(text)}`);
    }
  }
  return { words: changeWords({ ...out.changes, linesRemoved }), labels };
}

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
  const [review, setReview] = useState<Review | string | null>(null);
  const [placement, setPlacement] = useState<Placement>();
  const placing = useRef(false);
  const consumedReview = useRef<Ask | null>(null);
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
  const gone = !host.on || (host.ready && host.readOnly) || (!!open?.target && !open.target.current());

  /** Drops the ask being waited on, if any: its request is aborted and whatever still arrives is ignored. */
  const drop = useCallback(() => { run.current++; request.current?.abort(); request.current = null; consumedReview.current = null; setWritten(0); setReview(null); setPlacement(undefined); }, []);
  useEffect(() => drop, [drop]);

  const start = useCallback((at: Open, text: string, kind: Want) => {
    const allowed = () => {
      const h = live.current;
      return h.on && h.ready && !h.readOnly && h.boardIdentity() === at.board && (!at.target || at.target.current());
    };
    if (!allowed() || liveOpen.current !== at || composing.current || (at.mode !== "children" && !text.trim()) ||
        liveState.current?.step === "asking" || liveState.current?.step === "ready") return;
    drop();
    const current = at.mode === "new" ? live.current.draftTarget() : null;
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
    void runAsk(send, prompt, { accept, live: stillOnBoard, watch(next) {
      if (next.step === "ready" && at.mode === "new") setReview(reviewOf(live.current, next.read, current));
      setState(next);
    } });
  }, [drop, setState]);

  const close = useCallback(() => { if (placing.current) return; drop(); setOpen(null); setState(null); }, [drop, setOpen, setState]);
  const begin = useCallback((mode: DiagramMode) => {
    const h = live.current;
    const board = h.boardIdentity();
    if (placing.current || !h.on || !h.ready || h.readOnly || !board) return;
    drop();
    setState(null);
    setAsk("");
    composition(false);
    if (mode === "new") { setOpen({ board, mode, base: null, mind: null, node: null, subject: "", path: null, under: null }); return; }
    const origin = mode === "refine" ? h.draftTarget() : null;
    if (mode === "refine" && !origin) return;
    const world = h.layout();
    const target = mode === "refine" ? mindTarget(world.doc, h.selection) : null, mind = target ? mindBase(world.doc, target.root) : null;
    if (target && mind) { setOpen({ board, target: origin ?? undefined, mode, base: null, mind, node: null, subject: count(mind.nodes), path: target.path, under: target.several ? quoted(mind.tree.label) : null }); return; }
    const base = refineBase(world.doc, world.tree, h.selection);
    if (!base) { h.say("Nothing in the selection can be read as a diagram.", false); return; }
    if (mode === "children" && base.graph.nodes.length !== 1) { h.say("Select one shape to suggest children for.", false); return; }
    const label = base.graph.nodes[0]?.label.trim();
    const at: Open = { board, target: origin ?? undefined, mode, base, mind: null, node: mode === "children" ? mindNodeOf(world.doc, h.selection) : null, subject: mode === "children" ? (label ? `“${label}”` : "this shape") : count(base.graph.nodes.length), path: mode === "refine" ? "flowchart" : null, under: null };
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
    if (consumedReview.current === state || placing.current) return;
    // A queued handler can outlive a failed receipt. One explicit review authorizes one attempt.
    const save = async (target: DraftTarget, ops: DocOp[], select: ShapeId[], message: string, matches: (current: Doc) => boolean) => {
      consumedReview.current = state;
      placing.current = true;
      setPlacement("saving");
      let receipt: EditConfirmation = "unconfirmed";
      try { receipt = await h.commitConfirmed(ops); } catch { /* A lost receipt is not a reason to replay. */ }
      if (liveOpen.current !== open || liveState.current !== state) return;
      placing.current = false;
      const now = live.current;
      if (!now.on || now.readOnly || !target.current()) { close(); return; }
      if (receipt === "confirmed" && matches(now.layout().doc)) {
        now.setSelection(select);
        now.say(message, true);
        close();
      } else setPlacement(receipt === "not-started" ? "not-started" : "unconfirmed");
    };
    if (open.mode === "new") {
      if (!review || typeof review === "string") return;
      if (!review.target.current() || h.layout().doc !== review.doc) { setReview(BOARD_CHANGED); return; }
      if (!review.target.writable()) return;
      const { plan, target } = review;
      void save(target, plan.ops, plan.top, `Added ${costWords(state.read.cost)} from your description.`, current => plan.ops.every(op => current.has(op.id)));
      return;
    }
    if (open.mode === "refine" && (!open.target?.writable() || !doc || h.layout().doc !== doc || !preview?.words)) return;
    const out = refine(open, state.read, h.nextId);
    if (!out.ok) { h.say(out.message, false); if (out.reason === "changed") close(); return; }
    if (!out.ops.length) { close(); return; }
    if (open.mode === "refine") {
      if (!open.target || !doc || !preview) return;
      const next = transact(doc, out.ops);
      if (next.applied.length !== out.ops.length) { h.say(BOARD_CHANGED, false); return; }
      void save(open.target, out.ops, out.select, `Diagram updated: ${preview.words}.`, current => out.ops.every(op => {
        const actual = current.get(op.id), expected = next.doc.get(op.id);
        if (op.op === "delete") return !actual;
        return !!actual && !!expected && matchesShape(actual, expected, op.op === "update" ? op.patch : undefined);
      }));
      return;
    }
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
  useEffect(() => { if (gone) { placing.current = false; close(); } }, [gone, close]);
  useEffect(() => {
    if (!changed || placing.current) return;
    drop();
    if (liveState.current?.step === "asking") setState(null);
  }, [changed, drop, setState]);

  // What applying would do, worked out against the board as it is now with ids that are never written.
  const ready = state?.step === "ready" ? state : null;
  const doc = host.ready && !changed ? host.layout().doc : null;
  const change = useMemo(() => {
    if (!open || !ready || !doc || open.mode === "new" || placement) return null;
    let n = 0;
    const out = refine(open, ready.read, () => `preview:${++n}` as ShapeId);
    if (!out.ok) return { words: "", problem: out.message };
    return open.mode === "refine" ? revision(doc, out) : { words: changeWords(out.changes) };
    // `refine` reads the live host; the document is a new map after every change, a teammate's included, so the
    // preview is worked out again against the board as it is now.
  }, [open, ready, doc, placement]);
  const draftCurrent = !!review && typeof review !== "string" && review.target.current() && doc === review.doc;
  const draft = draftCurrent && typeof review !== "string" ? review?.draft ?? null : null;
  const full = ready && open?.mode === "new" && !placement
    ? typeof review === "string" ? review : !draftCurrent || !review ? BOARD_CHANGED : review.target.writable() ? null : WAIT_FOR_BOARD
    : null;

  const preview = change && open?.target && !open.target.writable() ? { words: "", problem: WAIT_FOR_BOARD } : change;
  const currentPanel = () => liveOpen.current === open && liveState.current === state;
  const clearPreview = () => {
    if (!currentPanel() || placing.current) return;
    drop();
    setState(null);
  };
  const overlay = open && !gone
    ? <DiagramPanel paused={reopening || changed} pausedReason={changed ? "This diagram belongs to another board. Return to it to continue." : undefined} mode={open.mode} subject={open.subject} path={open.path} under={open.under} ask={ask} want={want} state={state} written={written} change={preview} full={full} draft={draft} placement={placement}
        unfinished={unfinished} onComposition={composition} onAsk={setAsk} onWant={setWant}
        onSend={() => { if (currentPanel()) start(open, askNow.current, wantNow.current); }}
        onCancel={() => { if (open.mode === "children") { if (currentPanel()) close(); } else clearPreview(); }}
        onDone={done} onBack={clearPreview} onClose={() => { if (liveOpen.current === open) close(); }} />
    : null;
  return { overlay, open: () => begin("new"), shown: usable };
}
