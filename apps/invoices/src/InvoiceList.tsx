// The list: what is overdue, what waits, drafts, and what is paid. Up and Down move between rows, Tab goes on.
import { Button, type KindPicture, KindTile, ListRow, listStep, useKeepFocus, useListMotion } from "@mini/kit";
import { fileCheckGlyph, filePenGlyph, receiptGlyph } from "@mini/kit/src/parts/homeGlyphs";
import { useRef } from "preact/hooks";
import { rowIn, type RowOut } from "./answers";
import { dayOf } from "./days";
import { dueOf, isOpen, leftOf, type State } from "./invoice";
import { w } from "./shared";
import { creditText, standsText, whenText } from "./words";

interface Group { id: string; title: string; rows: RowOut[] }

export function groupsOf(rows: readonly RowOut[]): Group[] {
  const done = rows.filter((r) => !isOpen(r.state) && r.state !== "draft"), all = done.every((r) => r.state === "paid"), credited = done.some((r) => r.state === "credited"), over = done.some((r) => r.state === "cancelled" || r.state === "replaced");
  return [
    { id: "overdue", title: "Overdue", rows: rows.filter((r) => r.state === "overdue") },
    { id: "waiting", title: "Waiting to be paid", rows: rows.filter((r) => r.state === "waiting" || r.state === "partly") },
    { id: "draft", title: "Drafts", rows: rows.filter((r) => r.state === "draft") },
    { id: "done", title: all ? "Paid" : !credited ? "Paid and cancelled" : over ? "Paid, credited and cancelled" : "Paid and credited", rows: done },
  ].filter((g) => g.rows.length);
}

/** Up and Down go to the same control of the next row, Home and End to the first and last. */
export function moveRows(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]"), row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")], at = rows.indexOf(row), aim = listStep(e.key, at, rows.length);
  if (aim === null || aim === at) return;
  const to = rows[aim], same = to?.querySelector<HTMLElement>(`button[data-col="${from.dataset.col}"], [data-col="${from.dataset.col}"] button`) ?? to?.querySelector<HTMLElement>("button");
  e.preventDefault();
  same?.focus();
}

/** What an invoice looks like by how it stands. One that is over is grey. */
const STATE_LOOK: Record<State, Partial<KindPicture> & { glyph: string }> = {
  draft: { glyph: filePenGlyph, tone: "violet" }, waiting: { glyph: receiptGlyph, tone: "blue" }, partly: { glyph: receiptGlyph, tone: "blue" }, overdue: { glyph: receiptGlyph, tone: "red" },
  paid: { glyph: fileCheckGlyph, tone: "green" }, credited: { glyph: receiptGlyph }, cancelled: { glyph: receiptGlyph }, replaced: { glyph: receiptGlyph },
};

function Row({ row, one, onOpen, onPaid }: { row: RowOut; one: boolean; onOpen: (id: string) => void; onPaid: (r: RowOut) => void }) {
  const it = rowIn(row), open = isOpen(row.state), taken = row.state === "credited", money = w.say(open ? leftOf(it) : taken ? it.total : dueOf(it), row.currency);
  const today = dayOf(new Date()), partly = open && row.paid > 0, name = row.client || "No client yet", over = taken || row.state === "cancelled" || row.state === "replaced", credit = creditText(it, today, w);
  return (
    <li data-id={row.id} data-flip-key={row.id}>
      <ListRow size="lg" wrap lead={<KindTile {...STATE_LOOK[row.state]} />} title={one ? row.number : name} data-col="open" onClick={() => onOpen(row.id)} aria-label={`${one ? "" : `${name}, `}${row.number}, ${money}${open ? " to pay" : ""}, ${standsText(it, today, w)}`}
        sub={<>{!one && <><span class="fact">{row.number} ·</span> </>}<span class="fact" data-late={row.state === "overdue" ? "" : undefined}>{whenText(it, today)}{partly ? "," : credit && " ·"}</span>{partly && <> <span class="fact">partly paid{credit && " ·"}</span></>}{credit && <> <span class="fact">{credit}</span></>}</>}
        actions={<>
          {open && <span data-col="paid"><Button size="sm" haspopup="dialog" label={`Mark ${row.number} as paid`} onClick={() => onPaid(row)}>Paid</Button></span>}
          <span class="money" data-over={over ? "" : undefined} aria-hidden="true">{money}</span>
        </>} />
    </li>
  );
}

export function InvoiceList({ rows, more, one = false, onOpen, onPaid, onMore }: { rows: readonly RowOut[]; more: number; /** They are all of one client, whose name stands above. */ one?: boolean; onOpen: (id: string) => void; onPaid: (r: RowOut) => void; onMore: () => void }) {
  const box = useRef<HTMLDivElement>(null), groups = groupsOf(rows), Title = one ? "h3" : "h2";
  useKeepFocus(box);
  useListMotion(box, groups.flatMap((g) => [g.id, ...g.rows.map((r) => r.id)]));
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside
    <div ref={box} class="groups" onKeyDown={moveRows}>
      {groups.map((g) => (
        <section key={g.id} aria-labelledby={`g-${g.id}`}>
          <Title id={`g-${g.id}`} class="group mini-home-label" data-flip-key={g.id} data-now={g.id === "overdue" ? "" : undefined}>{g.title}</Title>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="card mini-home-list" role="list">{g.rows.map((r) => <Row key={r.id} row={r} one={one} onOpen={onOpen} onPaid={onPaid} />)}</ul>
        </section>
      ))}
      {more > 0 && <Button kind="ghost" onClick={onMore}>{`Show more (${more})`}</Button>}
    </div>
  );
}
