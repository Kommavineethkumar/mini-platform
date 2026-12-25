// "Import Mermaid": a dialog with a field for the text, what inserting it would add, and what the parser left out, by
// line. A text that cannot be read, or a diagram the board has no room for, says why and Insert stays off. The dialog
// only reads: the owner (mermaid.tsx) writes the shapes.
import { useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Dialog } from "@mini/kit";
import type { EditConfirmation } from "./edits";
import { refusalFor } from "./graphBoard";
import { MAX_SOURCE } from "./graph/mermaid";
import { costWords, readMermaid, unreadWords, type MermaidRead } from "./mermaidBoard";
import "./mermaid.css";

export interface MermaidImportProps {
  /** How many shapes the board holds now: a diagram that would not fit is not offered. */
  shapes: number;
  /** The board is being opened again: nothing can be inserted until it is, and the dialog says so. */
  paused?: boolean;
  pausedReason?: string;
  /** Insert this diagram. The owner closes the dialog when it is on the board. */
  onInsert: (read: Extract<MermaidRead, { ok: true }>) => Promise<EditConfirmation>;
  onClose: () => void;
}

const SAMPLE = "flowchart TD\n  A[Start] --> B{Ready?}\n  B -->|yes| C[Ship]";

const PAUSED = "The board is opening again. Insert works as soon as it is open.";

export function MermaidImport({ shapes, paused = false, pausedReason = PAUSED, onInsert, onClose }: MermaidImportProps) {
  const problemId = useId();
  const [text, setText] = useState("");
  const latest = useRef("");
  const retired = useRef(false);
  const inserting = useRef(false);
  const unconfirmed = useRef(false);
  const [receipt, setReceipt] = useState<"pending" | "unconfirmed">();
  const composing = useRef(false);
  const [unfinished, setUnfinished] = useState(false);
  useLayoutEffect(() => () => { retired.current = true; }, []);
  const update = (next: string) => { latest.current = next; setText(next); };
  const composition = (next: boolean) => { composing.current = next; setUnfinished(next); };
  const blank = !text.trim();
  const read = useMemo(() => (blank ? null : readMermaid(text)), [text, blank]);
  const full = read?.ok ? refusalFor(shapes, read.cost.total) : null;
  const ready = !!read?.ok && !full;
  const problem = read && !read.ok ? (read.line > 0 ? `Line ${read.line}: ${read.error}` : read.error) : full?.message;

  const cancel = () => {
    if (retired.current || inserting.current) return;
    retired.current = true;
    onClose();
  };
  const insert = async () => {
    if (paused || retired.current || inserting.current || unconfirmed.current || composing.current) return;
    const current = latest.current === text ? read : latest.current.trim() ? readMermaid(latest.current) : null;
    if (!current?.ok || refusalFor(shapes, current.cost.total)) return;
    inserting.current = true;
    setReceipt("pending");
    let result: EditConfirmation = "unconfirmed";
    try { result = await onInsert(current); } catch { /* No receipt: never replay the insertion. */ }
    inserting.current = false;
    if (retired.current) return;
    if (result === "confirmed") { retired.current = true; return; }
    unconfirmed.current = result === "unconfirmed";
    setReceipt(unconfirmed.current ? "unconfirmed" : undefined);
  };

  return (
    <Dialog
      title="Import Mermaid" sub="A flowchart or a mind map becomes shapes and connectors on the board." width={560} onClose={cancel} class="canvas-mermaid"
      footer={<>
        <Button kind="ghost" disabled={receipt === "pending"} onClick={cancel}>{receipt === "unconfirmed" ? "Close and check board" : "Cancel"}</Button>
        <Button kind="primary" disabled={!ready || paused || unfinished || !!receipt} title={paused ? pausedReason : undefined} describedBy={paused ? "canvas-mermaid-paused" : undefined} onClick={() => void insert()}>Insert</Button>
      </>}>
      <div onCompositionStartCapture={() => composition(true)}
        onCompositionEndCapture={event => {
          if (event.target instanceof HTMLTextAreaElement) update(event.target.value);
          composition(false);
        }}>
        <textarea class="inp" aria-label="Mermaid text" spellcheck={false} autocapitalize="off" autocorrect="off"
          rows={10} value={text} onInput={event => update(event.currentTarget.value)} placeholder={SAMPLE}
          maxLength={MAX_SOURCE} aria-invalid={!!problem || undefined} aria-describedby={problem ? problemId : undefined} readOnly={!!receipt}
          style={{ height: "auto", padding: "var(--sp-2) var(--sp-25)", fontFamily: "var(--mono)" }} />
      </div>
      <p class="canvas-mermaid-count" role="status" aria-live="polite">
        {read?.ok ? `${read.kind === "mindmap" ? "Mind map" : "Flowchart"}: adds ${costWords(read.cost)}.` : blank ? "Paste or type Mermaid text." : ""}
        {/* The lines are listed further down; the count is said here, where a screen reader is told of a change. */}
        {read?.ok && read.warnings.length > 0 && <span class="sr-only"> {unreadWords(read.warnings.length)}.</span>}
      </p>
      {receipt && <p class="canvas-mermaid-count" role="status">{receipt === "pending" ? "Waiting for the board to confirm the diagram…"
        : "Mini couldn’t confirm the whole diagram was added. Copy your source if needed, then close and check the board before inserting again."}</p>}
      {paused && <p id="canvas-mermaid-paused" class="canvas-mermaid-count" role="status">{pausedReason}</p>}
      {problem && <p id={problemId} class="canvas-mermaid-error" role="alert">{problem}</p>}
      {read?.ok && read.warnings.length > 0 && (
        <div class="canvas-mermaid-warnings">
          <p>{unreadWords(read.warnings.length)}:</p>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
          <ul aria-label="Warnings" tabIndex={0}>
            {read.warnings.map((w, i) => <li key={i}><span class="canvas-mermaid-line">Line {w.line}:</span> {w.message}</li>)}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
