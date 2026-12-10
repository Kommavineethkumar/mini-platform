// "Import Mermaid": a dialog with a field for the text, what inserting it would add, and what the parser left out, by
// line. A text that cannot be read, or a diagram the board has no room for, says why and Insert stays off. The dialog
// only reads: the owner (mermaid.tsx) writes the shapes.
import { useMemo, useState } from "preact/hooks";
import { Button, Dialog, TextArea } from "@mini/kit";
import { refusalFor } from "./graphBoard";
import { MAX_SOURCE } from "./graph/mermaid";
import { costWords, readMermaid, type MermaidRead } from "./mermaidBoard";
import "./mermaid.css";

export interface MermaidImportProps {
  /** How many shapes the board holds now: a diagram that would not fit is not offered. */
  shapes: number;
  /** Insert this diagram. The owner closes the dialog when it is on the board. */
  onInsert: (read: Extract<MermaidRead, { ok: true }>) => void;
  onClose: () => void;
}

const SAMPLE = "flowchart TD\n  A[Start] --> B{Ready?}\n  B -->|yes| C[Ship]";

export function MermaidImport({ shapes, onInsert, onClose }: MermaidImportProps) {
  const [text, setText] = useState("");
  const blank = !text.trim();
  const read = useMemo(() => (blank ? null : readMermaid(text)), [text, blank]);
  const full = read?.ok ? refusalFor(shapes, read.cost.total) : null;
  const ready = !!read?.ok && !full;
  const problem = read && !read.ok ? (read.line > 0 ? `Line ${read.line}: ${read.error}` : read.error) : full?.message;

  return (
    <Dialog
      title="Import Mermaid" sub="A flowchart or a mind map becomes shapes and connectors on the board." width={560} onClose={onClose} class="canvas-mermaid"
      footer={<>
        <Button kind="ghost" onClick={onClose}>Cancel</Button>
        <Button kind="primary" disabled={!ready} onClick={() => { if (read?.ok && !full) onInsert(read); }}>Insert</Button>
      </>}>
      <TextArea ariaLabel="Mermaid text" mono rows={10} value={text} onInput={setText} placeholder={SAMPLE} maxLength={MAX_SOURCE} invalid={!!problem} />
      <p class="canvas-mermaid-count" role="status" aria-live="polite">
        {read?.ok ? `${read.kind === "mindmap" ? "Mind map" : "Flowchart"}: adds ${costWords(read.cost)}.` : blank ? "Paste or type Mermaid text." : ""}
      </p>
      {problem && <p class="canvas-mermaid-error" role="alert">{problem}</p>}
      {read?.ok && read.warnings.length > 0 && (
        <div class="canvas-mermaid-warnings">
          <p>{read.warnings.length === 1 ? "1 line was not read:" : `${read.warnings.length} lines were not read:`}</p>
          <ul aria-label="Warnings">
            {read.warnings.map((w, i) => <li key={i}><span class="canvas-mermaid-line">Line {w.line}</span> {w.message}</li>)}
          </ul>
        </div>
      )}
    </Dialog>
  );
}
