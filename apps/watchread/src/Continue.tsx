// What is under way, as covers to go on with: where the person is, how much is left where that is known, and the one next step. A few
// are in sight; the rest are one press away, so that the list under them is never far.
import { Button, RollingFigures } from "@mini/kit";
import { paceText, progressOf } from "./progress";
import { type Row, KIND_WORD } from "./rows";
import { stepWord } from "./glances";
import { Dots, Tile } from "./Tile";

/** The line that fills up, and what is left in words. Nothing while the end is not known. */
export function HowFar({ row, today }: { row: Row; /** Says when they would be done, too. */ today?: string }) {
  const p = row.state === "underway" ? progressOf(row) : null;
  if (!p) return null;
  const pace = today && paceText(row, today);
  return (
    <span class="wr-far">
      <span class="wr-bar" data-kind={row.kind} aria-hidden="true"><i style={{ inlineSize: `${Math.max(2, Math.round((p.done / p.total) * 100))}%` }} /></span>
      <span class="muted"><RollingFigures text={row.left ?? ""} />{pace && <>. {pace}.</>}</span>
    </span>
  );
}

export interface ContinueActions { openId: string | null; /** The words of the notes a search found a title by. */ quoteOf?: ((row: Row) => string | undefined) | undefined; onOpen: (row: Row, keyboard: boolean) => void; onNext: (row: Row) => void; onFinish: (row: Row) => void }

export function ContinueCard({ row, openId, quoteOf, onOpen, onNext, onFinish }: ContinueActions & { row: Row }) {
  const step = stepWord(row), quote = quoteOf?.(row), last = !!row.left?.startsWith("Last");
  // Where they are stands on a line of its own; the rest is said once, under it.
  const at = row.at ?? KIND_WORD[row.kind].one, rest = row.line.split(" · ").filter((f) => f !== at).join(" · ").replace(/^started/, "Started");
  return (
    <li data-id={row.id} data-flip-key={row.id} class="wr-now mini-home-card" data-selected={row.id === openId ? "" : undefined}>
      <button type="button" class="wr-now-open" data-col="open" aria-label={[row.name, quote ? `“${quote}”` : row.line, row.left].filter(Boolean).join(", ")} aria-current={row.id === openId ? "true" : undefined} onClick={(e) => onOpen(row, e.detail === 0)}>
        <Tile row={row} large />
        <span class="wr-now-words">
          <span class="wr-now-name">{row.name}</span>
          <span class="wr-now-at"><RollingFigures text={at} /></span>
          {quote ? <span class="wr-now-rest muted">{`“${quote}”`}</span> : rest && <span class="wr-now-rest muted"><Dots text={rest} /></span>}
          <HowFar row={row} />
        </span>
      </button>
      <span class="wr-now-act" data-col="act">
        {step ? <Button size="sm" label={`${step} of ${row.name}`} onClick={() => onNext(row)}>{step}</Button>
          // The page is typed on the title's own page.
          : row.page && !last ? <Button size="sm" label={`Set the page of ${row.name}`} onClick={() => onOpen(row, true)}>Set page</Button>
          : <Button size="sm" icon="check" label={`${row.name} is finished`} onClick={() => onFinish(row)}>Finished</Button>}
      </span>
    </li>
  );
}
