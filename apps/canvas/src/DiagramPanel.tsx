// "Describe a diagram" (Labs: `labsDiagram`): a dialog with the ask, the wait, and what the answer would put on the
// board. It only reads and reports: the owner (diagram.tsx) asks the model and writes the shapes, and nothing is
// written until Insert or Apply is pressed.
import { Button, Dialog, Segmented, Spinner, TextArea } from "@mini/kit";
import { useLayoutEffect, useRef } from "preact/hooks";
import { paintBoard, pictureView } from "./boardPicture";
import type { ShapeId } from "./model";
import type { Palette } from "./render";
import type { Layout } from "./spatial";
import type { Ask, Want } from "./diagramAsk";
import { MAX_ASK } from "./diagramAsk";
import { costWords } from "./mermaidBoard";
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

export interface DiagramDraft {
  layout: Layout;
  shapes: ShapeId[];
  description: string[];
  palette: Palette | null;
}

function DrawingPreview({ draft }: { draft: DiagramDraft }) {
  const sample = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const around = draft.shapes.flatMap(id => { const bounds = draft.layout.bounds(id); return bounds ? [bounds] : []; });
    const frame = pictureView(around, { w: 506, h: 320 });
    const picture = frame && draft.palette && paintBoard(draft.layout, draft.palette, { ...frame, dpr: window.devicePixelRatio || 1 });
    if (!sample.current || !picture) return;
    picture.canvas.style.display = "block";
    picture.canvas.style.marginInline = "auto";
    picture.canvas.style.maxWidth = "100%";
    picture.canvas.style.height = "auto";
    picture.canvas.style.width = `${frame.w}px`;
    sample.current.replaceChildren(picture.canvas);
  }, [draft]);
  return (
    <figure aria-label="Diagram preview" class="canvas-diagram-found" style={{ marginInline: 0 }}>
      <div ref={sample} aria-hidden="true" />
      <figcaption class="canvas-diagram-note">Only you can see this preview until you insert it.</figcaption>
      <details class="canvas-diagram-note">
        <summary>Diagram text</summary>
        <ul>{draft.description.map((line, i) => <li key={i}>{line}</li>)}</ul>
      </details>
    </figure>
  );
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
  change: { words: string; labels?: string[]; problem?: string } | null;
  /** Why a new diagram that was read cannot go on the board, when it cannot. */
  full: string | null;
  draft: DiagramDraft | null;
  placement?: "saving" | "unconfirmed" | "not-started";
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

export function DiagramPanel(p: DiagramPanelProps) {
  const { mode, state } = p;
  const asking = state?.step === "asking", ready = state?.step === "ready" ? state : null, failed = state?.step === "failed" ? state : null;
  const blank = !p.ask.trim(), paused = !!p.paused;
  const pausedReason = p.pausedReason ?? PAUSED;
  const wait = paused ? { disabled: true, title: pausedReason, describedBy: PAUSED_ID } : {};
  const sub = mode === "new" ? "Describe what to draw, then review it before adding it to the board."
    : mode === "refine" ? `Changes ${p.subject} in place: shapes that stay keep their position and comments.`
      : `Adds a few ideas under ${p.subject}.`;
  const problem = ready && !p.placement ? (mode === "new" ? p.full : p.change?.problem) : null;
  const nothing = !!ready && mode !== "new" && !p.change?.problem && !p.change?.words;
  const footer = p.placement === "saving" ? null
    : p.placement === "unconfirmed" || p.placement === "not-started" ? <Button kind="ghost" onClick={p.onClose}>Close</Button>
    : asking ? <Button kind="ghost" onClick={p.onCancel}>Cancel</Button>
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
    <Dialog title={TITLE[mode]} sub={sub} width={560} onClose={p.placement === "saving" ? undefined : p.onClose} class="canvas-diagram" footer={footer}>
      {paused && <p id={PAUSED_ID} class="canvas-diagram-note" role="status">{pausedReason}</p>}
      {mode !== "children" && !(mode === "new" && ready) && (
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
        <div class="canvas-diagram-row"><Segmented label="Diagram kind" items={WANTS} value={p.want} onChange={p.onWant} /></div>
      )}
      {!state && mode === "refine" && p.path && <p class="canvas-diagram-note canvas-diagram-path">{pathNote(p.path, p.under ?? null)}</p>}
      {!state && mode !== "children" && <p class="canvas-diagram-note">Your words{mode === "refine" ? " and the diagram's labels" : ""} are sent to the model set in Settings › Models. Nothing is added to the board until you say so.</p>}
      {asking && (
        <p class="canvas-diagram-wait" role="status" aria-live="polite">
          <Spinner /> {state.attempt === 1 ? "Asking the model…" : "The answer could not be read. Asking once more…"}
        </p>
      )}
      {/* Outside the live region: it changes with every line and would be read out each time. */}
      {asking && p.written > 0 && <p class="canvas-diagram-note canvas-diagram-progress">{p.written} {p.written === 1 ? "line" : "lines"} written so far</p>}
      {ready && !p.placement && (
        <p class="canvas-diagram-found" role="status" aria-live="polite">
          {mode === "new"
            ? `${ready.read.kind === "mindmap" ? "Mind map" : "Flowchart"}: adds ${costWords(ready.read.cost)}.`
            : nothing ? "The answer changes nothing." : p.change?.words ? `${mode === "refine" ? "Private preview" : "Applying"}: ${p.change.words}.` : ""}
          {ready.repaired ? " Read on the second try." : ""}
        </p>
      )}
      {p.draft && ready && mode === "new" && !p.placement && <DrawingPreview draft={p.draft} />}
      {!!p.change?.labels?.length && !p.placement && !paused && (
        <ul aria-label="Proposed label changes" class="canvas-diagram-found" style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap", paddingInlineStart: "var(--sp-4)" }}>
          {p.change.labels.map((label, i) => <li key={i}>{label}</li>)}
        </ul>
      )}
      {p.placement === "saving" && <p class="canvas-diagram-wait" role="status"><Spinner /> {mode === "refine" ? "Saving changes…" : "Saving the diagram…"}</p>}
      {p.placement === "unconfirmed" && <p class="canvas-diagram-note" role="alert">{mode === "refine" ? "Some changes may have been saved. Check the board before trying again." : "Some or all shapes may be on the board. Check it before trying again."}</p>}
      {p.placement === "not-started" && <p class="canvas-diagram-note" role="alert">{mode === "refine" ? "Changes were not applied. Close to check the board." : "The diagram was not added. Close to check the board."}</p>}
      {problem && <p class="canvas-mermaid-error" role="alert">{problem}</p>}
      {ready && ready.read.warnings.length > 0 && (
        <div class="canvas-mermaid-warnings">
          <p>{ready.read.warnings.length === 1 ? "1 line was not read:" : `${ready.read.warnings.length} lines were not read:`}</p>
          <ul aria-label="Warnings">
            {ready.read.warnings.map((w, i) => <li key={i}><span class="canvas-mermaid-line">Line {w.line}</span> {w.message}</li>)}
          </ul>
        </div>
      )}
      {failed && (
        <>
          <p class="canvas-mermaid-error" role="alert">{failed.line > 0 ? `Line ${failed.line}: ${failed.error}` : failed.error}</p>
          {failed.raw && <div class="canvas-diagram-raw"><TextArea label="What came back" mono rows={8} value={failed.raw} disabled /></div>}
        </>
      )}
    </Dialog>
  );
}
