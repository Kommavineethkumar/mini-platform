// Look again (Labs), forget one page from History (browse.html#look-again, "To forget: this page's Forget button"): a History row
// whose page Mini keeps text of gets a button that forgets that text, in the profile the page was visited in, without opening the
// page (opening it would ask the site for it again). The first press asks under the row, since it can't be undone and unseen
// changes go with it; Forget then forgets, Cancel or Escape leaves it. The visit stays in History. Shown only with the switch on,
// in a tab that is neither private nor the Agent's, for the person's own visits. The words are core/lookAgainHistory.ts; the
// runtime is src/lookAgainHistory.ts. The Bookmarks page's rows use the same two parts with `place="bookmarks"`: the words say the
// bookmark stays, and the page is the one the bookmark opens in the profile of the tab the list is shown in.
import { useEffect, useRef } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { type ForgetPlace, HISTORY_FORGET_PROBLEM, HISTORY_FORGOT_TEXT, forgetTip, historyForgetLabel, historyForgetQuestion } from "../core/lookAgainHistory";
import type { HistoryEntry } from "../core/types";
import { askForgetHistoryRow, cancelForgetHistoryRow, forgetHistoryRow, historyForgetFor, historyKeptFor, type HistoryViewer } from "../lookAgainHistory";

type Row = Pick<HistoryEntry, "url" | "by" | "profile">;

/** The row's button: shown while Mini keeps text of the page and nothing is being asked about it. */
export function LookAgainRowForget({ row, rowKey, viewer, title, disabled, place = "history", unseen }: {
  row: Row; rowKey: string; viewer: HistoryViewer; title: string; disabled?: boolean;
  /** Where the row is; only the words differ. */
  place?: ForgetPlace;
  /** Changes not looked at yet, where the list counts them itself (the Bookmarks page); History's own count otherwise. */
  unseen?: number;
}) {
  const f = historyForgetFor(row, viewer);
  if (!historyKeptFor(row, viewer) || f?.state === "ask" || f?.state === "busy") return null;
  return <IconButton icon="eyeoff" label={historyForgetLabel(title)} title={forgetTip(place)} size={13} disabled={disabled} onClick={() => askForgetHistoryRow(row, viewer, rowKey, place, unseen)} />;
}

/** Under the row that was pressed: the question, or what came of it. */
export function LookAgainRowAsk({ row, rowKey, viewer, indent }: { row: Row; rowKey: string; viewer: HistoryViewer; indent?: "tile" }) {
  const mine = historyForgetFor(row, viewer);
  const f = mine?.rowKey === rowKey ? mine : undefined;
  const box = useRef<HTMLFieldSetElement>(null);
  const asking = f?.state === "ask";
  // The row's button went away with the press: the question takes the focus, on Cancel, the safe choice.
  useEffect(() => { if (asking) box.current?.querySelectorAll<HTMLButtonElement>("button")[1]?.focus(); }, [asking, f?.key]);
  if (!f) return null;
  // A Bookmarks row has no time column: the question lines up with the title after the site's icon.
  const cls = indent === "tile" ? "la-hist-ask la-hist-ask-tile" : "la-hist-ask";
  if (f.state === "done") return <div class={cls}><span class="la-hist-note" role="status">{HISTORY_FORGOT_TEXT}</span></div>;
  if (f.state === "problem") return <div class={cls}><span class="la-hist-note" role="alert">{HISTORY_FORGET_PROBLEM}</span></div>;
  const busy = f.state === "busy";
  return (
    <fieldset ref={box} class={cls} aria-label="Forget this page's kept text" onKeyDown={(e) => { if (e.key === "Escape" && !busy) { e.stopPropagation(); cancelForgetHistoryRow(); } }}>
      <span class="la-hist-q">{historyForgetQuestion(f.unseen, f.place)}</span>
      <span class="la-hist-acts">
        <Button size="sm" kind="danger" disabled={busy} onClick={() => void forgetHistoryRow(viewer)}>Forget</Button>
        <Button size="sm" disabled={busy} onClick={() => cancelForgetHistoryRow()}>Cancel</Button>
      </span>
    </fieldset>
  );
}
