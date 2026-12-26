// The place of the quotes: their list, one quote, or the form. App says where the person is and what was done; the changes go through the
// worker's actions, as everywhere.
import { Banner, Button, EmptyPanel, SearchField, Skeleton } from "@mini/kit";
import { copyText } from "@mini/kit/src/copyText";
import { BY_KEY } from "@mini/kit/src/rowStops";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { minorOf } from "./answers";
import type { Content } from "./content";
import { SentDialog } from "./dialogs";
import { Editor } from "./Editor";
import { type Answer, quotesNote, quotesWaitingText, quotesWord, type QuoteState } from "./quote";
import type { QuoteChanged } from "./quoteActions";
import { type QuoteOut, type QuoteRowOut, quoteSheet } from "./quoteAnswers";
import { AnswerDialog, SentDayDialog } from "./quoteDialogs";
import { type QuoteExtra, QuoteFields } from "./QuoteFields";
import { QuoteFilter, QuoteList } from "./QuoteList";
import { QuotePage } from "./QuotePage";
import { api, type Desk, w } from "./shared";
import { STEP } from "./useInvoices";
import { useQuotes } from "./useQuotes";
import { invoiceText, type Sheet } from "./words";
import type { Did, SetupOut } from "./worker";

export type QuoteWhere = { at: "list" } | { at: "one"; id: string } | { at: "form"; of?: QuoteOut };
type Open = { kind: "answer"; of: QuoteRowOut; is: Answer } | { kind: "day"; of: QuoteRowOut } | { kind: "sent"; of: QuoteOut };

const FIND_FROM = 6, FIND_MS = 160;
/** Days a price is held that are a press away. */
const HOLDS = [7, 14, 30, 60];

export interface QuotesViewProps {
  setup: SetupOut; desk: Desk; /** Goes up when anything stored changed. */ version: number;
  where: QuoteWhere; onWhere: (to: QuoteWhere) => void;
  /** The tabs above the list, and the menu beside its button. */
  places: ComponentChildren; more: ComponentChildren; /** Said under the list where a team works together. */ alone: string;
  onOpenInvoice: (id: string) => void; onDetails: () => void; onClient: (name: string) => void;
  onPrint: (sheet: Sheet, logo: string | null, id: string, also?: { label: string; run: () => void }) => void;
}

export function QuotesView({ setup, desk, version, where, onWhere, places, more, alone, onOpenInvoice, onDetails, onClient, onPrint }: QuotesViewProps) {
  const [typed, setTyped] = useState(""), [query, setQuery] = useState(""), [state, setState] = useState<QuoteState | null>(null), [limit, setLimit] = useState(STEP), [dialog, setDialog] = useState<Open | null>(null);
  const { list, error, reload } = useQuotes(query, state, limit, version), box = useRef<HTMLDivElement>(null), cameFrom = useRef<string | null>(null), making = useRef(false);
  useEffect(() => { const t = setTimeout(() => setQuery(typed.trim()), typed ? FIND_MS : 0); return () => clearTimeout(t); }, [typed]);

  const toList = (id = ""): void => { cameFrom.current = id; onWhere({ at: "list" }); };
  const toOne = (id: string): void => onWhere({ at: "one", id });
  // Back in the list the keyboard is on the quote that was open, or on the button for a new one.
  useEffect(() => {
    const id = cameFrom.current;
    if (where.at !== "list" || id === null || !list) return;
    cameFrom.current = null;
    ((id && box.current?.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`)) || box.current?.querySelector<HTMLElement>(".btn.primary"))?.focus();
  }, [where, !list]);

  /** Makes a change outside a dialog, where a problem has no form to show in. */
  async function attempt<T extends Did>(work: () => Promise<T>, after?: (d: T) => void): Promise<void> {
    try { const d = await work(); desk.did(d); after?.(d); await desk.reload(); } catch (e) { desk.fail(e); }
  }
  /** One press, one invoice: the worker answers the one that is there when it is asked twice. */
  async function invoice(q: Pick<QuoteRowOut, "id">): Promise<void> {
    if (making.current) return;
    making.current = true;
    try {
      const r = await api.call("invoices.quote.invoice.v1", { id: q.id });
      if (r.undo) desk.did({ ...r, undo: r.undo }); else desk.say(r.message);
      onOpenInvoice(r.invoice.id);
      await desk.reload();
    } catch (e) { desk.fail(e); } finally { making.current = false; }
  }
  const again = (q: QuoteOut, corrected: boolean): Promise<void> => attempt(() => api.call("invoices.quote.copy.v1", { id: q.id, corrected }), (d: QuoteChanged) => onWhere({ at: "form", of: d.quote }));
  const mark = (q: Pick<QuoteOut, "id">, status: "sent" | "draft"): Promise<void> => attempt(() => api.call("invoices.quote.status.v1", { id: q.id, status }));
  const handed = (q: QuoteOut): void => { api.call("invoices.handed.v1", { id: q.id }).catch(desk.fail); };
  async function copy(q: QuoteOut): Promise<void> {
    if (!(await copyText(invoiceText(quoteSheet(q), w)))) { desk.fail(new Error("The text could not be copied from this window.")); return; }
    handed(q);
    desk.say("Copied as text");
  }

  // The box and the buttons that go away hand the keyboard on.
  const showAll = (): void => { setTyped(""); setState(null); (box.current?.querySelector<HTMLElement>("input[type=search]") ?? box.current?.querySelector<HTMLElement>(".btn.primary"))?.focus(); };
  function toRows(e: KeyboardEvent): void {
    const first = e.key === "ArrowDown" && !e.isComposing && box.current?.querySelector<HTMLElement>(".groups li button");
    if (first) { e.preventDefault(); first.focus(BY_KEY); }
  }

  const windows = <>
    {dialog?.kind === "answer" && <AnswerDialog of={dialog.of} is={dialog.is} desk={desk} onClose={() => setDialog(null)} />}
    {dialog?.kind === "day" && <SentDayDialog of={dialog.of} desk={desk} onClose={() => setDialog(null)} />}
    {dialog?.kind === "sent" && <SentDialog of={dialog.of} onClose={() => setDialog(null)} onAnyway={() => { setDialog(null); onWhere({ at: "form", of: dialog.of }); }} onCorrect={() => { setDialog(null); void again(dialog.of, true); }} />}
  </>;

  if (where.at === "form") {
    const of = where.of, start: QuoteExtra = { opening: of?.opening ?? "", terms: of?.terms ?? setup.quotes.terms, showHowToPay: of?.showHowToPay ?? setup.quotes.showHowToPay };
    const save = async ({ due, ...content }: Content, extra: Record<string, unknown>, changeSent: boolean): Promise<void> => {
      const given = { ...content, ...(due === undefined ? {} : { until: due }), ...extra };
      const r = await (of ? api.call("invoices.quote.update.v1", { id: of.id, set: given, ...(changeSent ? { changeSent } : {}) }) : api.call("invoices.quote.create.v1", given));
      if (r.undo) desk.did({ ...r, undo: r.undo }); else desk.say(r.message);
      toOne(r.quote.id);
      void desk.reload();
    };
    return (
      <Editor key={of?.id ?? "new quote"} setup={setup} {...(of ? { of: { ...of, due: of.until } } : {})} onDetails={onDetails} onClose={() => (of ? toOne(of.id) : toList())}
        other={{
          word: "quote", number: setup.quotes.nextNumber, days: setup.quotes.holdDays, offers: HOLDS, until: "Holds until", untilWords: (n) => (n === 0 ? "Only that day" : `${n} day${n === 1 ? "" : "s"}`), extra: { ...start }, save,
          fields: (value, put) => <QuoteFields value={value as unknown as QuoteExtra} put={put} />, now: () => api.call("invoices.quote.get.v1", { id: of?.id ?? "" }),
        }} />
    );
  }
  if (where.at === "one") {
    return <>
      <QuotePage id={where.id} version={version} onBack={() => toList(where.id)} onGone={() => toList()} onDetails={onDetails} onClient={onClient} onOpenInvoice={onOpenInvoice} onCopyText={(q) => void copy(q)} onInvoice={(q) => void invoice(q)}
        onPrint={(q, logo) => onPrint(quoteSheet(q), logo, q.id, q.state === "draft" && q.client && q.lines.length ? { label: "Mark as sent", run: () => void mark(q, "sent") } : undefined)}
        onStatus={(q, status) => void mark(q, status)} onAnswer={(q, is) => setDialog({ kind: "answer", of: q, is })} onSentDay={(q) => setDialog({ kind: "day", of: q })}
        onEdit={(q) => (q.sentOn ? setDialog({ kind: "sent", of: q }) : onWhere({ at: "form", of: q }))} onAgain={(q) => void again(q, false)} onDelete={(q) => void attempt(() => api.call("invoices.quote.delete.v1", { id: q.id }), () => toList())} />
      {windows}
    </>;
  }

  const count = setup.quotes.count, narrowed = !!query || !!state, note = list ? quotesNote(list.expiringSoon, list.toInvoice) : "", write = (): void => onWhere({ at: "form" });
  return (
    <div ref={box} class="column">
      {places}
      {error && list && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={reload}>Try again</Button>}>{error}</Banner>}
      {!list ? (error ? <EmptyPanel kind="error" title="Your quotes could not be read" body={error} action={{ label: "Try again", onClick: reload }} /> : <><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></>)
        : !count && !list.count && !narrowed ? (
          <EmptyPanel fill level={2} icon="doc" title="Agree on a price first" body="Write down what the work would cost and how long that holds. When the client says yes, one press makes the invoice." action={{ label: "New quote", icon: "plus", onClick: write }} />
        ) : <>
          <header class="head">
            <div class="sum"><p class="waits mini-home-figure">{quotesWaitingText(list.waiting.map((x) => ({ ...x, total: minorOf(x.total, x.currency) })), w)}</p>{note && <p>{note}</p>}</div>
            <Button kind="primary" icon="plus" onClick={write}>New quote</Button>
            {more}
          </header>
          {(count >= FIND_FROM || typed) && (
            // biome-ignore lint/a11y/noStaticElementInteractions: the arrow key only leaves the box for the list under it
            <div onKeyDown={toRows}><SearchField label="Find by client or number" value={typed} onInput={setTyped} /></div>
          )}
          {(state || (count >= FIND_FROM && list.states.filter((s) => s.state !== "replaced").length > 1)) && <QuoteFilter states={list.states} state={state} onState={(s) => { setState(s); setLimit(STEP); }} />}
          {/* Always here, or the first count would not be read out. */}
          <p class={list.quotes.length ? "found" : "sr-only"} role="status">{!narrowed ? "" : list.quotes.length ? quotesWord(list.count) : "No quote fits"}</p>
          {list.quotes.length ? <QuoteList rows={list.quotes} more={list.more} view={`${query} ${state ?? ""}`} onOpen={toOne} onAnswer={(of) => setDialog({ kind: "answer", of, is: "accepted" })} onInvoice={(q) => void invoice(q)} onMore={() => setLimit((n) => n + STEP)} />
            : <EmptyPanel size="compact" icon="search" title={query ? "No quote has those words" : "No quote like that now"} body={query ? "Try the client's name or the number." : undefined} secondary={{ label: "Show all", onClick: showAll }} />}
          {alone && <p class="muted plain">{alone}</p>}
        </>}
      {windows}
    </div>
  );
}
