// “Coming up”: what to decide, what waits to be paid, then the payments by when they come, and what is over folded away.
import { Button, Disclosure, EmptyPanel, Field, KindTile, ListRow, listStep, RollingFigures, useKeepFocus, useListMotion } from "@mini/kit";
import { type ComponentChildren, Fragment, type RefObject } from "preact";
import { useRef, useState } from "preact/hooks";
import { Amount, sayAmount, useMoney } from "./amounts";
import { spokenDates } from "./days";
import { add, type BillOut, billsWord, byWhen, capital, type Decision, groups, type Overview, type PriceChange, rowAmount } from "./outlook";
import { lookOf } from "./billPicture";
import { newPriceText } from "./PricePagePart";
import { holds } from "./teamSubs";
import { BY_KEY, useRowStops } from "@mini/kit/src/rowStops";

/** With this many bills, one is found by typing. */
const SEARCH_FROM = 12;

/** Rows marked paid a moment ago, as they were before: they keep their place, so nothing moves under a second press. */
export type Held = ReadonlyMap<string, BillOut>;
interface Acts { onOpen: (id: string) => void; onPaid: (b: BillOut) => void; onKeep: (d: Decision) => void; onCancel: (id: string) => void; onUse: (c: PriceChange) => void }

function Row({ bill, held, open, amounts, onOpen, onPaid }: Pick<Acts, "onOpen" | "onPaid"> & { bill: BillOut; held?: BillOut; open: boolean; amounts: readonly number[] }) {
  const m = useMoney(), b = held ?? bill, over = b.group === "over", lasts = over && b.howOften !== "once";
  const facts = [<span key="when" class="bi-when" data-now={b.group === "to-pay" ? "" : undefined}>{capital(b.when)}</span>, lasts ? `it was ${sayAmount(m, b.amount, b.changesEachTime)} ${b.howOften}` : b.howOften, b.freeTrial && "free until then", !over && b.pricePage?.state === "choose" && "choose your price"].filter(Boolean);
  const cost = lasts ? `${sayAmount(m, b.perYear, b.changesEachTime)} a year` : sayAmount(m, rowAmount(b), b.estimated);
  return (
    <li data-id={b.id} data-flip-key={over ? `over ${b.id}` : b.id}>
      <ListRow size="lg" wrap selected={open} lead={over ? <KindTile glyph={lookOf(b).glyph} /> : <KindTile {...lookOf(b)} />} title={b.name} data-col="open" aria-label={spokenDates(`${b.name}, ${cost}, ${b.when}, ${b.howOften}${b.freeTrial ? ", free until then" : ""}${!over && b.pricePage?.state === "choose" ? ", choose your price" : ""}`)} onClick={() => onOpen(b.id)}
        sub={facts.map((f, i) => <Fragment key={i}><span class="bi-fact">{f}{i < facts.length - 1 && " ·"}</span> </Fragment>)}
        actions={<>
          {/* A later one is marked from the bill itself: here its “Paid” would read as if it were. Just pressed: it stays a button, so the keyboard stays on it and the second press of a double click does nothing. */}
          {held ? <span data-col="act"><Button size="sm" class="bi-did" icon="check" label={`${b.name}, marked as paid`} pressed>Paid</Button></span>
            : b.payMyself && (b.group === "to-pay" || b.group === "soon") && <span data-col="act"><Button size="sm" label={`Mark ${b.name} as paid`} haspopup={b.changesEachTime ? "dialog" : undefined} onClick={() => onPaid(bill)}>Paid</Button></span>}
          <span class="bi-cost" aria-hidden="true">{over ? <Amount value={b.perYear} of={amounts} estimated={b.changesEachTime} unit={lasts ? "a year" : undefined} /> : <Amount value={rowAmount(b)} of={amounts} estimated={b.estimated} />}</span>
        </>} />
    </li>
  );
}

function DecisionRow({ d, onOpen, onKeep, onCancel }: Pick<Acts, "onOpen" | "onKeep" | "onCancel"> & { d: Decision }) {
  const m = useMoney(), what = `Cancel ${d.name} ${d.until} to avoid ${sayAmount(m, d.amount, d.estimated)}`;
  return (
    <li class="bi-decide" data-decide={d.id} data-flip-key={`decide ${d.id}`}>
      <ListRow size="lg" wrap lead={<KindTile icon="clock" tone="amber" />} title={what} aria-label={spokenDates(`${what}. ${d.why}`)} sub={d.why} data-col="open" onClick={() => onOpen(d.id)} />
      <span class="bi-decide-acts" data-col="act">
        <Button size="sm" label={`Keep ${d.name}`} onClick={() => onKeep(d)}>Keep it</Button>
        <Button size="sm" label={`I cancelled ${d.name}`} onClick={() => onCancel(d.id)}>I cancelled it</Button>
      </span>
    </li>
  );
}

/** A new price on the bill's page. One that is not the bill's own to take over is answered on the bill itself. */
function PriceRow({ c, onOpen, onUse, onCancel }: Pick<Acts, "onOpen" | "onUse" | "onCancel"> & { c: PriceChange }) {
  const what = newPriceText(c);
  return (
    <li class="bi-decide" data-price={c.id} data-flip-key={`price ${c.id}`}>
      <ListRow size="lg" wrap lead={<KindTile icon="update" tone="amber" />} title={what} aria-label={spokenDates(`${what}. ${c.why}`)} sub={c.why} data-col="open" onClick={() => onOpen(c.id)} />
      <span class="bi-decide-acts" data-col="act">
        {c.yours && <Button size="sm" label={`Use the new price of ${c.name}`} onClick={() => onUse(c)}>Use new price</Button>}
        <Button size="sm" label={`I cancelled ${c.name}`} onClick={() => onCancel(c.id)}>I cancelled it</Button>
      </span>
    </li>
  );
}

/** Up and Down go to the same control of the next row, Home and End to the first and last (the kit's rowStops.ts has the Tab stops). */
export function moveRows(e: KeyboardEvent): void {
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  const from = (e.target as HTMLElement).closest<HTMLElement>("[data-col]"), row = from?.closest("li");
  if (!from || !row) return;
  const rows = [...(e.currentTarget as HTMLElement).querySelectorAll("li")].filter((li) => li.getClientRects().length > 0);
  const at = rows.indexOf(row), aim = listStep(e.key, at, rows.length);
  if (aim === null || aim === at) return;
  const step = e.key === "ArrowDown" || e.key === "Home" ? 1 : -1;
  // Not every row has the button: it goes on to the next one that does.
  for (let i = aim; rows[i]; i += step) {
    const to = rows[i]?.querySelector<HTMLElement>(`[data-col="${from.dataset.col}"]`);
    if (!to) continue;
    e.preventDefault();
    (to.matches("button") ? to : to.querySelector<HTMLElement>("button"))?.focus();
    return;
  }
}

/** Groups of rows under one roof, drawn when there is something to list: the same keys, and the keyboard stays when a row goes. */
export function Rows({ box, children }: { box: RefObject<HTMLDivElement>; children: ComponentChildren }) {
  useKeepFocus(box);
  useRowStops(box);
  // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys only move between the buttons inside
  return <div ref={box} class="bi-groups" onKeyDown={moveRows}>{children}</div>;
}

export function BillList({ data, held, openId, ...on }: Acts & { data: Overview; held: Held; openId: string | null }) {
  const list = useRef<HTMLDivElement>(null), m = useMoney();
  const [query, setQuery] = useState(""), looking = !!query.trim();
  const fits = (b: BillOut) => !looking || holds(query, [b.name, b.kind, b.paidWith, b.note]);
  const shown = data.bills.map((b) => held.get(b.id) ?? b).filter(fits).sort(byWhen), found = new Set(shown.map((b) => b.id)), now = new Map(data.bills.map((b) => [b.id, b]));
  const over = shown.filter((b) => b.group === "over"), gone = over.filter((b) => b.cancelled), amounts = shown.map(rowAmount);
  // One bill is asked about once: its row about the new price says the last day to cancel too.
  const changes = data.priceChanges.filter((c) => found.has(c.id)), decide = data.decisions.filter((d) => found.has(d.id) && !changes.some((c) => c.id === d.id));
  // A bill goes to its next date, or leaves for the ones that are over: those may be folded away, so there it is another row.
  const coming = groups(shown);
  // What is marked as paid a moment ago keeps its place, and is no longer in the sum.
  const due = data.bills.filter((b) => b.group === "to-pay" && found.has(b.id));
  useListMotion(list, [...(decide.length + changes.length ? ["decide"] : []), ...changes.map((c) => `price ${c.id}`), ...decide.map((d) => `decide ${d.id}`), ...coming.flatMap((g) => [g.when, ...g.bills.map((b) => b.id)]), ...over.map((b) => `over ${b.id}`)]);
  const row = (b: BillOut, of: readonly number[]) => <Row key={b.id} bill={now.get(b.id) ?? b} held={held.get(b.id)} open={b.id === openId} amounts={of} onOpen={on.onOpen} onPaid={on.onPaid} />;
  // biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none
  const overRows = <ul class="bi-card mini-home-list" role="list">{over.map((b) => row(b, over.map((x) => x.perYear)))}</ul>;
  const overName = gone.length === over.length ? "Cancelled" : gone.length ? "Cancelled and ended" : "Ended";
  const rows = (
    <Rows box={list}>
      {decide.length + changes.length > 0 && (
        <section aria-labelledby="bi-decide">
          <h2 id="bi-decide" class="bi-group mini-home-label" data-now="" data-flip-key="decide">Decide soon</h2>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="bi-card mini-home-list" role="list">{changes.map((c) => <PriceRow key={c.id} c={c} {...on} />)}{decide.map((d) => <DecisionRow key={d.id} d={d} {...on} />)}</ul>
        </section>
      )}
      {coming.map((g) => (
        <section key={g.when} aria-labelledby={`bi-${g.when}`}>
          <div class="bi-group-head" data-flip-key={g.when}>
            <h2 id={`bi-${g.when}`} class="bi-group mini-home-label" data-now={g.when === "to-pay" ? "" : undefined}>{g.title}</h2>
            {g.when === "to-pay" && due.length > 1 && <p class="bi-group-sum muted"><RollingFigures text={`${capital(sayAmount(m, add(due.map(rowAmount), m.cash), due.some((b) => b.estimated)))} together`} /></p>}
          </div>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="bi-card mini-home-list" role="list">{g.bills.map((b) => row(b, amounts))}</ul>
        </section>
      ))}
      {over.length > 0 && (looking ? <section aria-labelledby="bi-over"><h2 id="bi-over" class="bi-group mini-home-label">{overName}</h2>{overRows}</section> : (
        <Disclosure class="bi-over" title={`${overName} (${over.length})`}
          sub={gone.length > 0 && `You no longer pay ${sayAmount(m, add(gone.map((b) => b.perYear), m.cash), gone.some((b) => b.changesEachTime))} a year`}>{overRows}</Disclosure>
      ))}
    </Rows>
  );
  if (data.bills.length < SEARCH_FROM && !looking) return rows;
  const used = shown.filter((b) => b.group !== "over");
  const says = [used.length > 0 && `${billsWord(used.length)}, ${sayAmount(m, add(used.map((b) => b.perYear), m.cash), used.some((b) => b.changesEachTime))} a year`, over.length > 0 && `${over.length} ${gone.length === over.length ? "cancelled" : gone.length ? "cancelled or ended" : "ended"}`].filter(Boolean).join(", and ");
  /** Down goes from the box to the first bill that was found. */
  const into = (e: KeyboardEvent) => { if (e.key !== "ArrowDown" || e.isComposing) return; const first = list.current?.querySelector<HTMLElement>("li [data-col] button, li button[data-col]"); if (first) { e.preventDefault(); first.focus(BY_KEY); } };
  return (
    <div class="bi-many">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the arrow key only leaves the box for the list under it */}
      <div onKeyDown={into}><Field ariaLabel="Search your bills" type="search" icon="search" placeholder="Search" value={query} onInput={setQuery} /></div>
      <p class="bi-found muted" role="status">{looking ? says : ""}</p>
      {looking && !shown.length ? <EmptyPanel size="compact" icon="search" announce title="Nothing fits" action={{ label: "Show all bills", onClick: () => setQuery("") }} /> : rows}
    </div>
  );
}
