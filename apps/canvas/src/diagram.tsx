// Describe a diagram, get it on the board (Labs: `labsDiagram`). The person's words go to Mini's agent as one ask in
// read and plan mode (`agent.ask.v1`, the route Review round uses); the answer is read as Mermaid by the parsers the
// import dialog uses, shown as counts and warnings, and written only when the person presses Insert or Apply.
//
//   new       a flowchart or mind map from a description, placed mid-view
//   refine    the selected shapes sent as a flowchart with an instruction; the answer is diffed in (diagramRefine.ts)
//   children  one selected shape: a few ideas, added under it
//
// The Agent cannot be stopped once asked: Cancel stops waiting, and the answer is dropped when it comes. App.tsx calls
// `useDiagram` once and draws its overlay; the commands join the menu on their own. Off, or on a board the person can
// only view, nothing of it shows.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { commands, needsEditable, type CommandContext } from "./commands";
import { MAX_CHILDREN, acceptKind, childrenPrompt, generatePrompt, refinePrompt, runAsk, type Ask, type Diagram, type Reply, type Want } from "./diagramAsk";
import { DiagramPanel, type DiagramMode } from "./DiagramPanel";
import { changeWords, childrenGraph, refineBase, refineOps, type RefineBase, type RefineResult } from "./diagramRefine";
import { canvasTextMeasure } from "./exportImage";
import type { Graph } from "./graph/types";
import type { Measure } from "./graph/measure";
import { TEXT_SIZE } from "./graph/measure";
import { refusalFor } from "./graphBoard";
import { isBox, type DocOp, type ShapeId, type World } from "./model";
import { AGENT_ASK } from "./nextVersion";
import { readAnswer } from "./useVersions";

export interface DiagramHost {
  /** The Labs switch. */
  on: boolean;
  ready: boolean;
  readOnly: boolean;
  selection: readonly ShapeId[];
  layout: () => World;
  nextId: () => ShapeId;
  /** Writes the ops as one undo step. False when nothing was written. */
  commit: (ops: DocOp[]) => boolean;
  setSelection: (ids: ShapeId[]) => void;
  font: () => string | null;
  say: (text: string, ok: boolean) => void;
  /** Invoke a platform action. */
  call: (action: string, input: unknown) => Promise<unknown>;
  /** Put a new diagram mid-view (mermaid.tsx). */
  place: (read: Diagram, from?: string) => boolean;
}

export interface DiagramFeature {
  overlay: ComponentChildren;
  /** Open the dialog for a new diagram. */
  open: () => void;
  /** Whether the toolbar should offer it. */
  shown: boolean;
}

interface Open { mode: DiagramMode; base: RefineBase | null; subject: string }

const count = (n: number): string => `${n} ${n === 1 ? "shape" : "shapes"}`;

export function useDiagram(host: DiagramHost): DiagramFeature {
  const [open, setOpen] = useState<Open | null>(null);
  const [ask, setAsk] = useState("");
  const [want, setWant] = useState<Want>("auto");
  const [state, setState] = useState<Ask | null>(null);
  const live = useRef(host);
  live.current = host;
  /** The ask being waited on. Raised to drop one: its answer finds another number and is ignored. */
  const run = useRef(0);
  const usable = host.on && host.ready && !host.readOnly;

  const send = useCallback(async (prompt: string): Promise<Reply> =>
    readAnswer(await live.current.call(AGENT_ASK, { prompt, mode: "read", interactionMode: "plan", maxSteps: 1 })), []);

  const start = useCallback((at: Open, text: string, kind: Want) => {
    const mine = ++run.current;
    const label = at.base?.graph.nodes[0]?.label ?? "";
    const prompt = at.mode === "new" ? generatePrompt(text, kind) : at.mode === "refine" ? refinePrompt(at.base?.text ?? "", text) : childrenPrompt(label);
    const accept = acceptKind(at.mode === "new" ? kind : at.mode === "refine" ? "flowchart" : "mindmap");
    void runAsk(send, prompt, { accept, live: () => run.current === mine, watch: setState });
  }, [send]);

  const close = useCallback(() => { run.current++; setOpen(null); setState(null); }, []);
  const begin = useCallback((mode: DiagramMode) => {
    const h = live.current;
    if (!h.on || !h.ready || h.readOnly) return;
    run.current++;
    setState(null);
    setAsk("");
    if (mode === "new") { setOpen({ mode, base: null, subject: "" }); return; }
    const world = h.layout(), base = refineBase(world.doc, world.tree, h.selection);
    if (!base) { h.say("Nothing in the selection can be read as a diagram.", false); return; }
    if (mode === "children" && base.graph.nodes.length !== 1) { h.say("Select one shape to suggest children for.", false); return; }
    const label = base.graph.nodes[0]?.label.trim();
    const at: Open = { mode, base, subject: mode === "children" ? (label ? `“${label}”` : "this shape") : count(base.graph.nodes.length) };
    setOpen(at);
    if (mode === "children") start(at, "", "mindmap");
  }, [start]);

  /** The graph a refine's answer asks for, or null when the answer is not one. */
  const wanted = (at: Open, read: Diagram): Graph | null =>
    !at.base ? null : at.mode === "children" ? (read.kind === "mindmap" ? childrenGraph(at.base, read.tree, MAX_CHILDREN) : null) : read.kind === "flowchart" ? read.graph : null;

  const refine = (at: Open, read: Diagram, nextId: () => ShapeId): RefineResult => {
    const h = live.current, world = h.layout(), next = wanted(at, read), font = h.font();
    if (!at.base || !next) return { ok: false, reason: "invalid", message: "The answer holds nothing to add." };
    let measure: Measure | undefined;
    if (font) { const m = canvasTextMeasure(font); measure = (text) => m.width(text, TEXT_SIZE); }
    return refineOps(at.base, next, { doc: world.doc, tree: world.tree, nextId, ...(measure ? { measure } : {}) });
  };

  const done = () => {
    const h = live.current;
    if (!open || state?.step !== "ready" || !h.on || !h.ready || h.readOnly) return;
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
      commands.register({ id: "diagram.describe", label: "Describe a diagram", keywords: ["ai", "generate", "flowchart", "mind map", "agent", "mini"], enabled: (ctx) => idle(ctx) && !ctx.readOnly, run: () => begin("new") }),
      commands.register({ id: "diagram.refine", label: "Refine diagram", keywords: ["ai", "change", "edit", "agent", "mini"], enabled: (ctx) => idle(ctx) && needsEditable(ctx), run: () => begin("refine") }),
      commands.register({ id: "diagram.children", label: "Suggest children", keywords: ["ai", "ideas", "expand", "mind map", "agent", "mini"], enabled: (ctx) => idle(ctx) && needsEditable(ctx) && ctx.selection.length === 1 && ctx.selection.every((id) => isBox(ctx.doc.get(id))), run: () => begin("children") }),
    ];
    return () => { for (const undo of off) undo(); };
  }, [host.on, begin]);

  // Switched off, or access taken away, while open: the ask is dropped and nothing is left to write into.
  useEffect(() => { if (!usable) close(); }, [usable, close]);

  // What applying would do, worked out against the board as it is now with ids that are never written.
  const ready = state?.step === "ready" ? state : null;
  const doc = host.ready ? host.layout().doc : null, size = doc?.size ?? 0;
  const change = useMemo(() => {
    if (!open || !ready || open.mode === "new") return null;
    let n = 0;
    const out = refine(open, ready.read, () => `preview:${++n}` as ShapeId);
    return out.ok ? { words: changeWords(out.changes) } : { words: "", problem: out.message };
    // `refine` reads the live host; the document is a new map after every change, a teammate's included, so the
    // preview is worked out again against the board as it is now.
  }, [open, ready, doc]);
  const full = ready && open?.mode === "new" ? (refusalFor(size, ready.read.cost.total)?.message ?? null) : null;

  const overlay = open && usable
    ? <DiagramPanel mode={open.mode} subject={open.subject} ask={ask} want={want} state={state} change={change} full={full}
        onAsk={setAsk} onWant={setWant} onSend={() => start(open, ask, want)} onCancel={() => { run.current++; if (open.mode === "children") close(); else setState(null); }}
        onDone={done} onBack={() => { run.current++; setState(null); }} onClose={close} />
    : null;
  return { overlay, open: () => begin("new"), shown: usable };
}
