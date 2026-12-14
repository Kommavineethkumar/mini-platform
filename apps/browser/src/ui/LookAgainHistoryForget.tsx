// Look again (Labs), forget one page from History (browse.html#look-again, "To forget: this page's Forget button"): a History row
// whose page Mini keeps text of gets a button that forgets that text, in the profile the page was visited in, without opening the
// page (opening it would ask the site for it again). The first press asks under the row, since it can't be undone and unseen
// changes go with it; Forget then forgets, Cancel or Escape leaves it. The visit stays in History. Shown only with the switch on,
// in a tab that is neither private nor the Agent's, for the person's own visits. The words are core/lookAgainHistory.ts; the
// runtime is src/lookAgainHistory.ts.
import { useEffect, useRef } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { HISTORY_FORGET_PROBLEM, HISTORY_FORGET_TIP, HISTORY_FORGOT_TEXT, historyForgetLabel, historyForgetQuestion } from "../core/lookAgainHistory";
import type { HistoryEntry } from "../core/types";
import { askForgetHistoryRow, cancelForgetHistoryRow, forgetHistoryRow, historyForgetFor, historyKeptFor, type HistoryViewer } from "../lookAgainHistory";

type Row = Pick<HistoryEntry, "url" | "by" | "profile">;

/** The row's button: shown while Mini keeps text of the page and nothing is being asked about it. */
export function LookAgainRowForget({ row, rowKey, viewer, title, disabled }: { row: Row; rowKey: string; viewer: HistoryViewer; title: string; disabled?: boolean }) {
  const f = historyForgetFor(row, viewer);
  if (!historyKeptFor(row, viewer) || f?.state === "ask" || f?.state === "busy") return null;
  return <span data-history-forget-trigger="" style={{ display: "contents" }}><IconButton icon="eyeoff" label={historyForgetLabel(title)} title={HISTORY_FORGET_TIP} size={13} disabled={disabled} onClick={() => askForgetHistoryRow(row, viewer, rowKey)} /></span>;
}

/** Under the row that was pressed: the question, or what came of it. */
export function LookAgainRowAsk({ row, rowKey, viewer }: { row: Row; rowKey: string; viewer: HistoryViewer }) {
  const mine = historyForgetFor(row, viewer);
  const f = mine?.rowKey === rowKey ? mine : undefined;
  const box = useRef<HTMLFieldSetElement>(null);
  const asking = f?.state === "ask";
  // The trigger goes away. Focus the safe choice only if another control has not already taken focus.
  useEffect(() => {
    const active = document.activeElement;
    if (asking && (!active?.isConnected || active === document.body)) {
      box.current?.querySelectorAll<HTMLButtonElement>("button")[1]?.focus();
    }
  }, [asking, f?.key]);
  if (!f) return null;
  if (f.state === "done") return <div class="la-hist-ask"><span class="la-hist-note" role="status">{HISTORY_FORGOT_TEXT}</span></div>;
  if (f.state === "problem") return <div class="la-hist-ask"><span class="la-hist-note" role="alert">{HISTORY_FORGET_PROBLEM}</span></div>;
  const busy = f.state === "busy";
  const cancel = () => {
    const current = historyForgetFor(row, viewer);
    if (current !== f || current.state !== "ask") return;
    const question = box.current;
    const historyRow = question?.previousElementSibling;
    const restore = question?.contains(document.activeElement);
    cancelForgetHistoryRow();
    if (!restore || !historyRow?.classList.contains("hist-row")) return;
    setTimeout(() => {
      if (historyRow.isConnected && document.activeElement === document.body) {
        historyRow.querySelector<HTMLButtonElement>("[data-history-forget-trigger] button:not(:disabled)")?.focus();
      }
    }, 0);
  };
  return (
    <fieldset ref={box} class="la-hist-ask" aria-label="Forget this page's kept text" onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229 && !busy) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) cancel(); } }}>
      <span class="la-hist-q">{historyForgetQuestion(f.unseen)}</span>
      <span class="la-hist-acts">
        <Button size="sm" kind="danger" disabled={busy} onClick={() => void forgetHistoryRow(f, viewer)}>Forget</Button>
        <Button size="sm" disabled={busy} onClick={cancel}>Cancel</Button>
      </span>
    </fieldset>
  );
}
