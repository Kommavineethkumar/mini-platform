// "Describe a diagram" (Labs: `labsDiagram`): a dialog with the ask, the wait, and what the answer would put on the
// board. It only reads and reports: the owner (diagram.tsx) asks the model and writes the shapes, and nothing is
// written until Insert or Apply is pressed.
import { useEffect, useRef } from "preact/hooks";
import { Button, Dialog, frameHidden, Segmented, Spinner, TextArea } from "@mini/kit";
import type { Ask, Want } from "./diagramAsk";
import { MAX_ASK, NO_DIAGRAM } from "./diagramAsk";
import { costWords, unreadWords } from "./mermaidBoard";
import "./mermaid.css";
import "./diagram.css";

/** New: a diagram from a description. Refine: change the selected one. Children: ideas under the selected shape. */
export type DiagramMode = "new" | "refine" | "children";

/** How a refine is sent: a whole mind map, one branch of a mind map (both as a mind map), or the selection as a flowchart. */
export type RefinePath = "map" | "branch" | "flowchart";

const PATH_NOTE: Record<RefinePath, string> = {
  map: "Sent as a mind map: the whole map is refined and stays a mind map.",
  branch: "Sent as a mind map: only this branch is sent and refined, and the rest of the map stays as it is.",
  flowchart: "Sent as a flowchart: new shapes are ordinary boxes, not mind-map nodes.",
};

/** The sentence for several branches of one mind map: the branch above them all is sent, unselected branches under it too. */
const SEVERAL_NOTE = {
  map: (under: string) => `Sent as a mind map: you picked several branches, and their nearest common parent is the map's centre ${under}, so the whole map is sent and refined, including branches you did not pick.`,
  branch: (under: string) => `Sent as a mind map: you picked several branches, so everything under their nearest common parent ${under} is sent and refined, including branches you did not pick. The rest of the map stays as it is.`,
};

/** What the refine line says: `under` is the node above several picked branches (its text, quoted), or null for one map or branch. */
export function pathNote(path: RefinePath, under: string | null): string {
  return under !== null && path !== "flowchart" ? SEVERAL_NOTE[path](under) : PATH_NOTE[path];
}

export interface DiagramPanelProps {
  mode: DiagramMode;
  /** What is being refined, in a few words: "5 shapes" or the shape's label. */
  subject: string;
  /** For a refine: which of the three ways it goes, said before it is sent. Null for the other modes. */
  path: RefinePath | null;
  /** For a refine of several branches of one mind map: the text of the node above them, which is what is sent. Else null. */
  under?: string | null;
  /** The board is being opened again: nothing can be sent or written until it is, and the dialog says so. */
  paused?: boolean;
  pausedReason?: string;
  ask: string;
  want: Want;
  /** Null before anything was asked. */
  state: Ask | null;
  /** While asking: how many lines of the answer have streamed in so far. */
  written: number;
  /** For a refine that was read: what applying it changes, or why it cannot be applied. */
  change: { words: string; problem?: string } | null;
  /** Why a new diagram that was read cannot go on the board, when it cannot. */
  full: string | null;
  unfinished: boolean;
  onComposition: (active: boolean) => void;
  onAsk: (text: string) => void;
  onWant: (want: Want) => void;
  onSend: () => void;
  /** Stop the ask: its request is aborted. */
  onCancel: () => void;
  /** Insert, or apply the change. */
  onDone: () => void;
  /** Back to the ask, keeping its text. */
  onBack: () => void;
  onClose: () => void;
}

const WANTS: { value: Want; label: string }[] = [{ value: "auto", label: "Auto" }, { value: "flowchart", label: "Flowchart" }, { value: "mindmap", label: "Mind map" }];
const PAUSED = "The board is opening again. This works as soon as it is open.";
const PAUSED_ID = "canvas-diagram-paused";
const TITLE: Record<DiagramMode, string> = { new: "Describe a diagram", refine: "Refine diagram", children: "Suggest children" };

/** A short reply gets a short field; a long one eight rows and a scroll. */
const rawRows = (raw: string): number => Math.min(8, Math.max(2, raw.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 56)), 0)));

export function DiagramPanel(p: DiagramPanelProps) {
  const { mode, state } = p;
  const asking = state?.step === "asking", ready = state?.step === "ready" ? state : null, failed = state?.step === "failed" ? state : null;
  const blank = !p.ask.trim(), paused = !!p.paused;
  const pausedReason = p.pausedReason ?? PAUSED;
  // Each step takes the last one's button away. The keyboard goes on to what this step is for: the dialog while it waits,
  // the button that answers a result, the words again after Back. Focus the person has put somewhere else stays there.
  const at = useRef<HTMLSpanElement>(null), step = state?.step ?? "asked", was = useRef(step);
  useEffect(() => {
    if (was.current === step) return;
    was.current = step;
    const dialog = at.current?.closest<HTMLElement>(".mini-dialog"), doc = dialog?.ownerDocument;
    if (!dialog || !doc?.hasFocus() || frameHidden(doc) || (doc.activeElement !== doc.body && doc.activeElement !== dialog)) return;
    const to = step === "asking" ? dialog : step === "asked" ? dialog.querySelector("textarea") : dialog.querySelector<HTMLElement>(".df .btn.primary:not(:disabled)") ?? dialog;
    to?.focus({ preventScroll: true });
  }, [step]);
  const wait = paused ? { disabled: true, title: pausedReason, describedBy: PAUSED_ID } : {};
  const sub = mode === "new" ? "Your model writes it as Mermaid; the Canvas turns that into shapes you can edit."
    : mode === "refine" ? `Changes ${p.subject} in place: shapes that stay keep their position and comments.`
      : `Adds a few ideas under ${p.subject}.`;
  const problem = ready ? (mode === "new" ? p.full : p.change?.problem) : null;
  const nothing = !!ready && mode !== "new" && !p.change?.problem && !p.change?.words;
  const footer = asking ? <Button kind="ghost" onClick={p.onCancel}>Cancel</Button>
    : ready ? <>
      <Button kind="ghost" onClick={mode === "children" ? p.onClose : p.onBack}>{mode === "children" ? "Discard" : "Back"}</Button>
      <Button kind="primary" disabled={!!problem || nothing} {...wait} onClick={p.onDone}>{mode === "new" ? "Insert" : "Apply"}</Button>
    </>
      : failed ? <>
        <Button kind="ghost" onClick={mode === "children" ? p.onClose : p.onBack}>{mode === "children" ? "Close" : "Back"}</Button>
        <Button kind="primary" disabled={p.unfinished || (mode !== "children" && blank)} {...wait} onClick={p.onSend}>Try again</Button>
      </>
        : <>
          <Button kind="ghost" onClick={p.onClose}>Cancel</Button>
          <Button kind="primary" disabled={blank || p.unfinished} {...wait} onClick={p.onSend}>{mode === "new" ? "Generate" : "Refine"}</Button>
        </>;

  return (
    <Dialog title={TITLE[mode]} sub={sub} width={560} onClose={p.onClose} class="canvas-diagram" footer={footer}>
      <span ref={at} hidden />
      {paused && <p id={PAUSED_ID} class="canvas-diagram-note" role="status">{pausedReason}</p>}
      {mode !== "children" && (
        <div onCompositionStartCapture={() => p.onComposition(true)}
          onCompositionEndCapture={event => {
            if (event.target instanceof HTMLTextAreaElement) p.onAsk(event.target.value);
            p.onComposition(false);
          }}>
          <TextArea ariaLabel={mode === "new" ? "Describe the diagram" : "What to change"} rows={4} value={p.ask} onInput={p.onAsk} maxLength={MAX_ASK} disabled={asking || !!ready}
            placeholder={mode === "new" ? "How a support ticket moves from new to resolved" : "Add an approval step before shipping"} />
        </div>
      )}
      {mode === "new" && !state && (
        <div class="canvas-diagram-row"><Segmented kind="choice" label="Diagram kind" items={WANTS} value={p.want} onChange={p.onWant} /></div>
      )}
      {!state && mode === "refine" && p.path && <p class="canvas-diagram-note canvas-diagram-path">{pathNote(p.path, p.under ?? null)}</p>}
      {!state && mode !== "children" && <p class="canvas-diagram-note">Your words{mode === "refine" ? " and the diagram's labels" : ""} are sent to the model set in Settings › Agent › Models. Nothing is added to the board until you say so.</p>}
      {asking && (
        <div class="canvas-diagram-wait">
          <p role="status" aria-live="polite"><Spinner /> {state.attempt === 1 ? "Asking the model…" : "The answer could not be read. Asking once more…"}</p>
          {/* Outside the live region: it changes with every line and would be read out each time. */}
          {p.written > 0 && <p class="canvas-diagram-progress">{p.written} {p.written === 1 ? "line" : "lines"} written so far</p>}
        </div>
      )}
      {ready && (
        <p class="canvas-diagram-found" role="status" aria-live="polite">
          {mode === "new"
            ? `${ready.read.kind === "mindmap" ? "Mind map" : "Flowchart"}: adds ${costWords(ready.read.cost)}.`
            : nothing ? "The answer changes nothing." : p.change?.words ? `Applying: ${p.change.words}.` : ""}
          {ready.repaired ? " Read on the second try." : ""}
          {/* The lines are listed further down; the count is said here, where a screen reader is told of a change. */}
          {ready.read.warnings.length > 0 && <span class="sr-only"> {unreadWords(ready.read.warnings.length)}.</span>}
        </p>
      )}
      {problem && <p class="canvas-mermaid-error" role="alert">{problem}</p>}
      {ready && ready.read.warnings.length > 0 && (
        <div class="canvas-mermaid-warnings">
          <p>{unreadWords(ready.read.warnings.length)}:</p>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
          <ul aria-label="Warnings" tabIndex={0}>
            {ready.read.warnings.map((w, i) => <li key={i}><span class="canvas-mermaid-line">Line {w.line}:</span> {w.message}</li>)}
          </ul>
        </div>
      )}
      {failed && (
        <>
          <p class="canvas-mermaid-error" role="alert">{failed.line > 0 ? `Line ${failed.line}: ${failed.error}` : failed.error === NO_DIAGRAM ? "The model answered, but not with a diagram. Try again, or go back and describe it another way." : failed.error}</p>
          {failed.raw && <div class="canvas-diagram-raw"><TextArea label="What came back" mono rows={rawRows(failed.raw)} value={failed.raw} disabled /></div>}
        </>
      )}
    </Dialog>
  );
}
