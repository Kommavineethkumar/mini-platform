import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Field, Icon, Radio } from "@mini/kit";
import { PRINT_WARN_PAGES, pagesFor, type PrintChoice } from "./print";
import type { PrintState } from "./usePrint";

export interface PrintDialogProps {
  /** The page in view: what "Current page" prints. */
  page: number;
  /** The open document's page count. */
  pages: number;
  state: PrintState;
  /** Print these pages (1-based, in order). */
  onPrint: (pages: number[]) => void;
  /** Stop preparing and close the dialog. */
  onCancel: () => void;
  /** Close the dialog (nothing is being prepared). */
  onClose: () => void;
  /** Close the dialog and save a copy of the file instead. */
  onSaveCopy: () => void;
  /** Back from "could not prepare" to choosing. */
  onRetry: () => void;
}

type Kind = PrintChoice["kind"];
const RADIO_NAME = "print-pages";

/** The Print dialog: draws the choice and the job's state. The choice and the range text live here and survive a retry. */
export function PrintDialog({ page, pages, state, onPrint, onCancel, onClose, onSaveCopy, onRetry }: PrintDialogProps) {
  const [kind, paintKind] = useState<Kind>("all");
  const [text, paintText] = useState("");
  const [composing, showComposing] = useState(false);
  const composingNow = useRef(false);
  const markComposition = (active: boolean) => { composingNow.current = active; showComposing(active); };
  const currentKind = useRef(kind), currentText = useRef(text);
  const setKind = (next: Kind) => { currentKind.current = next; paintKind(next); };
  const setText = (next: string) => { currentText.current = next; paintText(next); };
  const choice: PrintChoice = kind === "range" ? { kind, text } : { kind };
  const picked = pagesFor(choice, page, pages);
  const rangeError = kind === "range" && text.trim() !== "" && picked === null
    ? `Enter pages like 1, 3-7, from 1 to ${pages}.` : undefined;
  const closed = useRef(false);
  useLayoutEffect(() => () => { closed.current = true; }, []);
  const print = () => {
    if (closed.current || composingNow.current) return;
    const selected = currentKind.current;
    const pagesToPrint = pagesFor(selected === "range" ? { kind: selected, text: currentText.current } : { kind: selected }, page, pages);
    if (pagesToPrint) onPrint(pagesToPrint);
  };

  const preparing = state.phase === "preparing";
  // The kit's Dialog hears Escape through the handler it was first given, so the one it gets never changes: it asks here.
  const leave = useRef(preparing ? onCancel : onClose);
  leave.current = preparing ? onCancel : onClose;
  const close = () => {
    closed.current = true;
    leave.current();
  };

  const saveCopy = () => {
    if (closed.current) return;
    closed.current = true;
    onSaveCopy();
  };

  const retryPhase = useRef({ phase: state.phase, requested: false });
  if (retryPhase.current.phase !== state.phase) retryPhase.current = { phase: state.phase, requested: false };
  const reviewedRetry = retryPhase.current;
  const retry = () => {
    if (closed.current || retryPhase.current !== reviewedRetry || reviewedRetry.requested) return;
    reviewedRetry.requested = true;
    onRetry();
  };

  // Capture only the control this phase is about to replace. Kit still owns focus on first open.
  const body = useRef<HTMLDivElement>(null);
  const paintedPhase = useRef(state.phase);
  const dialog = paintedPhase.current === state.phase ? null : body.current?.closest<HTMLElement>('[role="dialog"]');
  const active = dialog?.ownerDocument.activeElement;
  const focusedBefore = active?.closest('[role="dialog"]') === dialog ? active : null;
  useLayoutEffect(() => {
    paintedPhase.current = state.phase;
    if (!dialog?.isConnected || !focusedBefore || focusedBefore.isConnected) return;
    const doc = dialog.ownerDocument;
    // BODY alone isn't evidence of ownership; the removed control must have had focus before this commit.
    if (!doc.hasFocus() || doc.activeElement !== doc.body) return;
    const next = dialog.querySelector<HTMLElement>(".df .btn.primary:not([disabled]), .db input:checked, .df button");
    (next ?? dialog).focus({ preventScroll: true });
  }, [dialog, focusedBefore, state.phase]);

  let content, footer;
  if (state.phase === "preparing") {
    const n = Math.min(state.done + 1, state.total);
    content = (
      <div role="status" class="print-status">
        <span class="sr">Preparing pages to print</span>
        <span aria-hidden="true">Preparing page {n} of {state.total}</span>
      </div>
    );
    footer = <Button kind="ghost" onClick={close}>Cancel</Button>;
  } else if (state.phase === "unavailable" || state.phase === "failed") {
    const gone = state.phase === "unavailable";
    content = (
      <div role="alert" class="print-status">
        {gone ? "Printing isn't available here. Save a copy and print it from another app."
              : "Could not prepare the pages for printing."}
      </div>
    );
    footer = <>
      <Button kind="ghost" onClick={close}>Close</Button>
      {gone ? <Button kind="primary" onClick={saveCopy}>Save a copy</Button>
            : <Button kind="primary" onClick={retry}>Try again</Button>}
    </>;
  } else {
    content = <>
      {/* The dialog opens with the keyboard on the choice: Enter prints it, as in the field beside it. */}
      <div role="radiogroup" aria-label="Pages" class="print-choices" onKeyDown={(e) => {
        if (e.key !== "Enter" || e.repeat || e.isComposing || !(e.target instanceof HTMLInputElement) || e.target.type !== "radio") return;
        e.preventDefault();
        print();
      }}>
        <Radio name={RADIO_NAME} checked={kind === "all"} onChange={() => setKind("all")} label="All pages" sub={pages === 1 ? "1 page" : `${pages} pages`} />
        <Radio name={RADIO_NAME} checked={kind === "current"} onChange={() => setKind("current")} label="Current page" sub={`Page ${page}`} />
        <div class="print-range">
          <Radio name={RADIO_NAME} checked={kind === "range"} onChange={() => setKind("range")} label="Pages" />
          <Field ariaLabel="Page range" placeholder="e.g. 1, 3-7" value={text} error={rangeError} onEnter={kind === "range" ? () => { if (currentKind.current === "range") print(); } : undefined}
            onCompositionStart={() => markComposition(true)}
            onCompositionEnd={(v) => { markComposition(false); setText(v); setKind("range"); }}
            onInput={(v) => { if (!composingNow.current) { setText(v); setKind("range"); } }} />
        </div>
      </div>
      {/* There before it has words, so a range typed longer is warned about aloud too. */}
      <div role="status" style={{ display: "contents" }}>{picked !== null && picked.length > PRINT_WARN_PAGES && (
        <div class="print-warn"><Icon name="warn" size={14} /><span>Printing {picked.length} pages can take a while and use a lot of memory.</span></div>
      )}</div>
    </>;
    footer = <>
      <Button kind="ghost" onClick={close}>Cancel</Button>
      <Button kind="primary" disabled={composing || picked === null} onClick={print}>Print</Button>
    </>;
  }

  return (
    <Dialog title="Print" width={420} onClose={close} canEscape={() => !composingNow.current} footer={footer}>
      <div ref={body} class="print-body">{content}</div>
    </Dialog>
  );
}
