// "Describe a diagram" (Labs: `labsDiagram`): a dialog with the ask, the wait, and what the answer would put on the
// board. It only reads and reports: the owner (diagram.tsx) asks the model and writes the shapes, and nothing is
// written until Insert or Apply is pressed.
import { useId, useLayoutEffect, useRef } from "preact/hooks";
import { Button, Dialog, Segmented, Spinner, TextArea, frameHidden } from "@mini/kit";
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

export function DiagramPanel(p: DiagramPanelProps) {
  const { mode, state } = p;
  const diagnosticId = useId();
  const asking = state?.step === "asking", ready = state?.step === "ready" ? state : null, failed = state?.step === "failed" ? state : null;
  const blank = !p.ask.trim(), paused = !!p.paused;
  const retryFocus = useRef<{ button: HTMLButtonElement; dialog: HTMLElement } | null>(null);
  const retry = (event: MouseEvent) => {
    const button = event.currentTarget;
    const dialog = button instanceof HTMLButtonElement ? button.closest<HTMLElement>(".canvas-diagram") : null;
    retryFocus.current = button instanceof HTMLButtonElement && dialog && button.ownerDocument.activeElement === button
      ? { button, dialog } : null;
    p.onSend();
  };
  useLayoutEffect(() => {
    const previous = retryFocus.current;
    retryFocus.current = null;
    if (!previous || paused || state?.step !== "asking" || state.attempt !== 1 ||
        previous.button.isConnected || !previous.dialog.isConnected) return;
    const doc = previous.dialog.ownerDocument;
    if (!doc.hasFocus() || frameHidden(doc) || (doc.activeElement && doc.activeElement !== doc.body)) return;
    // Retry has gone away in this same dialog. Cancel is now the action the keyboard can use.
    const cancel = previous.dialog.querySelector<HTMLButtonElement>("button.canvas-diagram-cancel-ask");
    if (cancel?.isConnected && !cancel.disabled && !cancel.closest("[hidden], [inert]")) cancel.focus({ preventScroll: true });
  }, [state, paused]);
  const pausedReason = p.pausedReason ?? PAUSED;
  const wait = paused ? { disabled: true, title: pausedReason, describedBy: PAUSED_ID } : {};
  const sub = mode === "new" ? "Your model writes it as Mermaid; the Canvas turns that into shapes you can edit."
    : mode === "refine" ? `Changes ${p.subject} in place: shapes that stay keep their position and comments.`
      : `Adds a few ideas under ${p.subject}.`;
  const problem = ready ? (mode === "new" ? p.full : p.change?.problem) : null;
  const nothing = !!ready && mode !== "new" && !p.change?.problem && !p.change?.words;
  const footer = asking ? <Button kind="ghost" class="canvas-diagram-cancel-ask" onClick={p.onCancel}>Cancel</Button>
    : ready ? <>
      <Button kind="ghost" onClick={mode === "children" ? p.onClose : p.onBack}>{mode === "children" ? "Discard" : "Back"}</Button>
      <Button kind="primary" disabled={!!problem || nothing} {...wait} onClick={p.onDone}>{mode === "new" ? "Insert" : "Apply"}</Button>
    </>
      : failed ? <>
        <Button kind="ghost" onClick={mode === "children" ? p.onClose : p.onBack}>{mode === "children" ? "Close" : "Back"}</Button>
        <Button kind="primary" disabled={p.unfinished || (mode !== "children" && blank)} {...wait} onClick={retry}>Try again</Button>
      </>
        : <>
          <Button kind="ghost" onClick={p.onClose}>Cancel</Button>
          <Button kind="primary" disabled={blank || p.unfinished} {...wait} onClick={p.onSend}>{mode === "new" ? "Generate" : "Refine"}</Button>
        </>;

  return (
    <Dialog title={TITLE[mode]} sub={sub} width={560} onClose={p.onClose} preserveNewerFocus class="canvas-diagram" footer={footer}>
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
      {ready && (
        <p class="canvas-diagram-found" role="status" aria-live="polite">
          {mode === "new"
            ? `${ready.read.kind === "mindmap" ? "Mind map" : "Flowchart"}: adds ${costWords(ready.read.cost)}.`
            : nothing ? "The answer changes nothing." : p.change?.words ? `Applying: ${p.change.words}.` : ""}
          {ready.repaired ? " Read on the second try." : ""}
        </p>
      )}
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
          {failed.raw && <div class="canvas-diagram-raw">
            <div>
              <label class="lbl" for={diagnosticId}>What came back</label>
              <textarea id={diagnosticId} class="inp" rows={8} value={failed.raw} readOnly spellcheck={false}
                autocapitalize="off" autocorrect="off" style={{ height: "auto", padding: "var(--sp-2) var(--sp-25)", fontFamily: "var(--mono)" }} />
            </div>
          </div>}
        </>
      )}
    </Dialog>
  );
}
