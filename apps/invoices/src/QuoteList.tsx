// The quotes: the ones that wait for an answer, soonest to expire on top, those to make an invoice from, drafts, and the rest. It looks and
// moves like the list of invoices.
import { Button, Chip, ChipGroup, type KindPicture, KindTile, ListRow, useKeepFocus, useListMotion } from "@mini/kit";
import { fileCheckGlyph, filePenGlyph, receiptGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { useRef } from "preact/hooks";
import { minorOf } from "./answers";
import { dayOf, daysBetween } from "./days";
import { moveRows } from "./InvoiceList";
import { quoteStands, type QuoteState, SOON } from "./quote";
import type { QuoteListOut } from "./quoteActions";
import { type QuoteRowOut, standsIn } from "./quoteAnswers";
import { w } from "./shared";

interface Group { id: string; title: string; rows: QuoteRowOut[] }
export function quoteGroups(rows: readonly QuoteRowOut[]): Group[] {
  const toBill = (q: QuoteRowOut): boolean => q.state === "accepted" && !q.invoice, done = rows.filter((q) => q.state === "declined" || q.state === "replaced" || (q.state === "accepted" && !!q.invoice));
  return [
    { id: "sent", title: "Waiting for an answer", rows: rows.filter((q) => q.state === "sent") },
    { id: "accepted", title: "Accepted, no invoice yet", rows: rows.filter(toBill) },
    { id: "draft", title: "Drafts", rows: rows.filter((q) => q.state === "draft") },
    { id: "expired", title: "Expired without an answer", rows: rows.filter((q) => q.state === "expired") },
    { id: "done", title: done.every((q) => q.invoice) ? "Invoiced" : done.every((q) => q.state === "declined") ? "Declined" : "Done", rows: done },
  ].filter((g) => g.rows.length);
}

const LOOK: Record<QuoteState, Partial<KindPicture> & { glyph: string }> = {
  draft: { glyph: filePenGlyph, tone: "violet" }, sent: { glyph: receiptGlyph, tone: "blue" }, accepted: { glyph: fileCheckGlyph, tone: "green" }, declined: { glyph: receiptGlyph }, expired: { glyph: receiptGlyph }, replaced: { glyph: receiptGlyph },
};

const CHIPS: { state: QuoteState; label: string }[] = [{ state: "sent", label: "Waiting" }, { state: "accepted", label: "Accepted" }, { state: "draft", label: "Drafts" }, { state: "expired", label: "Expired" }, { state: "declined", label: "Declined" }];
/** One state alone, with how many there are. A second press shows all again. */
export function QuoteFilter({ states, state, onState }: { states: QuoteListOut["states"]; state: QuoteState | null; onState: (s: QuoteState | null) => void }) {
  const count = (s: QuoteState): number => states.find((x) => x.state === s)?.count ?? 0;
  return <ChipGroup label="Show only">{CHIPS.filter((c) => count(c.state) || c.state === state).map((c) => <Chip key={c.state} count={count(c.state)} pressed={state === c.state} onClick={() => onState(state === c.state ? null : c.state)}>{c.label}</Chip>)}</ChipGroup>;
}

function Row({ q, onOpen, onAnswer, onInvoice }: { q: QuoteRowOut; onOpen: (id: string) => void; onAnswer: (q: QuoteRowOut) => void; onInvoice: (q: QuoteRowOut) => void }) {
  const today = dayOf(new Date()), stands = quoteStands(standsIn(q), today), money = w.say(minorOf(q.total, q.currency), q.currency), name = q.client || "No client yet", over = q.state === "replaced" || q.state === "declined";
  const then = q.invoice ? `invoice ${q.invoice.number}${q.invoiceCancelled ? " was cancelled" : ""}` : q.invoiceDeleted ? `invoice ${q.invoiceDeleted} was deleted` : "", soon = q.state === "sent" && daysBetween(today, q.until) <= SOON;
  return (
    <li data-id={q.id} data-flip-key={q.id}>
      <ListRow size="lg" wrap lead={<KindTile {...LOOK[q.state]} />} title={name} data-col="open" onClick={() => onOpen(q.id)} aria-label={[name, `quote ${q.number}`, money, stands, then].filter(Boolean).join(", ")}
        sub={<><span class="fact">{q.number} ·</span> <span class="fact" data-soon={soon ? "" : undefined}>{stands}{then && ","}</span>{then && <> <span class="fact">{then}</span></>}</>}
        actions={<>
          {q.state === "sent" && <span data-col="next"><Button size="sm" haspopup="dialog" label={`Answer to ${q.number}`} onClick={() => onAnswer(q)}>Answer</Button></span>}
          {q.state === "accepted" && !q.invoice && <span data-col="next"><Button size="sm" label={`Make an invoice from ${q.number}`} onClick={() => onInvoice(q)}>Invoice</Button></span>}
          <span class="money" data-over={over ? "" : undefined} aria-hidden="true">{money}</span>
        </>} />
    </li>
  );
}

export function QuoteList({ rows, more, view, onMore, ...on }: { rows: readonly QuoteRowOut[]; more: number; /** What it is narrowed to. */ view: string; onOpen: (id: string) => void; onAnswer: (q: QuoteRowOut) => void; onInvoice: (q: QuoteRowOut) => void; onMore: () => void }) {
  const box = useRef<HTMLDivElement>(null), groups = quoteGroups(rows);
  useKeepFocus(box);
  useListMotion(box, groups.flatMap((g) => [g.id, ...g.rows.map((q) => q.id)]), { view });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside
    <div ref={box} class="groups" onKeyDown={moveRows}>
      {groups.map((g) => (
        <section key={g.id} aria-labelledby={`q-${g.id}`}>
          <h2 id={`q-${g.id}`} class="group mini-home-label" data-flip-key={g.id} data-now={g.id === "sent" ? "" : undefined}>{g.title}</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="card mini-home-list" role="list">{g.rows.map((q) => <Row key={q.id} q={q} {...on} />)}</ul>
        </section>
      ))}
      {more > 0 && <Button kind="ghost" onClick={onMore}>{`Show more (${more})`}</Button>}
    </div>
  );
}
