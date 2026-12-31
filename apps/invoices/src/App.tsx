// The app: the list, one invoice, or the form. App holds what is on screen; every change goes through the worker's actions, and
// what the worker answers is what is shown.
import { mini } from "@mini/sdk";
import { mineId } from "@mini/sdk/linked";
import { isTeamWorkspace } from "@mini/types";
import { asksFirstStep, Banner, Button, EmptyPanel, SearchField, IconButton, LinkButton, MenuItem, Popover, RemindMeDialog, Skeleton, type StackToast, ToastStack } from "@mini/kit";
import { LeftForm } from "@mini/kit/src/keptForm";
import { useEffect, useRef, useState } from "preact/hooks";
import { type InvoiceOut, minorOf, type RowOut, sheetIn } from "./answers";
import { copyText } from "@mini/kit/src/copyText";
import { BY_KEY } from "@mini/kit/src/rowStops";
import { type PastedLine, sentLines } from "./pasted";
import { DetailsDialog, YearDialog, Editor, ClientPage, CreditDialog, CreditPage, InvoicePage, QuotesView, RefundDialog, StatementView } from "./later";
import { ClientsDialog, type Payable, PaymentDialog, SentDialog } from "./dialogs";
import { isOpen, type Party } from "./invoice";
import { InvoiceList } from "./InvoiceList";
import type { ClientPageOut } from "./clientActions";
import { STATEMENT } from "./ClientPage";
import { creditSheet } from "./creditAnswers";
import { useScreen } from "./motion";
import { paperHtml, paperName, paperPage } from "./paper";
import { isPlace, type Place, Places } from "./Places";
import { clearPrint, pagesFor, printPaper } from "./print";
import type { QuoteWhere } from "./QuotesView";
import { RepeatDialog } from "./RepeatDialog";
import { Repeating, RepeatNews, type RepeatWhere, sayDone } from "./RepeatingView";
import { api, type Desk, messageOf, saveFile, type Undone, w, writeBeside } from "./shared";
import { statementName, type StatementSheet } from "./statement";
import { statementHtml } from "./statementPaper";
import { toSchedule } from "./toSchedule";
import { STEP, useInvoices } from "./useInvoices";
import { useRepeats } from "./useRepeats";
import { invoicesWord, invoiceText, joined, reminderText, overdueSum, type Sheet, waitingText } from "./words";
import type { Changed, Did, ListOut } from "./worker";

const TITLE = "Invoices";
/** Said where a team works together: what other apps keep there is for everyone, and these are not. */
const ONLY_YOU = "Only you see these invoices, on this device.";
const ONLY_YOU_QUOTES = "Only you see these quotes, on this device.";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
/** From this many on there is a box to find one. */
const FIND_FROM = 6;
const FIND_MS = 160;

type Where = { at: "list" } | { at: "one"; id: string } | { at: "credit"; id: string; /** The id of its invoice. */ invoice: string } | { at: "form"; of?: InvoiceOut; /** Lines another app handed over, and which hand-over it was. */ sent?: PastedLine[]; turn?: number; /** Whom a new one is for, from their page. */ whom?: Party };
/** A client's page or statement stands over the place it was opened from. `land`: what was opened from it. */
type ClientWhere = { name: string; statement?: true; land?: string };
/** Where the person was before a client's page, or before what they opened from it. */
interface Spot { place: Place; where: Where; quote: QuoteWhere; repeat: RepeatWhere; client: ClientWhere | null }
const SPOTS = 20;
type Open = { kind: "details" } | { kind: "clients" } | { kind: "year" } | { kind: "pay"; of: Payable } | { kind: "sent"; of: InvoiceOut } | { kind: "repeat"; of: InvoiceOut } | { kind: "remind"; of: InvoiceOut } | { kind: "credit"; of: InvoiceOut } | { kind: "back"; of: InvoiceOut };
type Also = { label: string; run: () => void };

/** "3 invoices, €1,200 and $80 to be paid": what a search found. With more than the list holds, only how many. */
function foundText(list: ListOut): string {
  const left = new Map<string, number>();
  for (const r of list.invoices) if (isOpen(r.state)) left.set(r.currency, (left.get(r.currency) ?? 0) + minorOf(r.left, r.currency));
  return `${invoicesWord(list.count)}${list.more ? "" : left.size ? `, ${joined([...left].map(([code, n]) => w.say(n, code)))} to be paid` : ", nothing to be paid"}`;
}

export function App() {
  const [where, setWhere] = useState<Where>({ at: "list" }), [dialog, setDialog] = useState<Open | null>(null), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  /** What is looked at: `where` is a screen of the invoices, `quote` one of the quotes, `repeat` one of those that repeat. */
  const [place, setPlace] = useState<Place>("invoices"), [quote, setQuote] = useState<QuoteWhere>({ at: "list" }), [repeat, setRepeat] = useState<RepeatWhere>({ at: "list" }), [client, setClient] = useState<ClientWhere | null>(null), trail = useRef<Spot[]>([]), writing = useRef(false), chosen = useRef(false), tabbed = useRef(false);
  // An open form can hold words that are nowhere else.
  writing.current = client ? false : place === "quotes" ? quote.at === "form" : place === "repeating" ? repeat.at === "form" : where.at === "form";
  const [typed, setTyped] = useState(""), [query, setQuery] = useState(""), [limit, setLimit] = useState(STEP), [toasts, setToasts] = useState<StackToast[]>([]);
  const { shown, error, reload } = useInvoices(query, limit), toastId = useRef(0), page = useRef<HTMLElement>(null), wantFirst = useRef(false), cameFrom = useRef<string | null>(null), retried = useRef(false);
  // Try again goes with the error it stood beside: the keyboard stays in the page.
  useEffect(() => { if (!error && retried.current) { retried.current = false; if (document.activeElement === document.body) page.current?.querySelector<HTMLElement>("button, input")?.focus(); } }, [error]);

  useEffect(() => { const t = setTimeout(() => setQuery(typed.trim()), typed ? FIND_MS : 0); return () => clearTimeout(t); }, [typed]);
  useEffect(() => clearPrint, []);
  // Opened from the launcher or the widget. What is being written stays: only an open form can hold words that are nowhere else.
  useEffect(() => mini.onViewParams((p) => {
    if (asksFirstStep(p)) wantFirst.current = true;
    if (sentLines(p, "EUR")) { setSent(p); return; }
    if (writing.current) return;
    if (isPlace(p.place) || typeof p.invoice === "string" || p.new === true) { chosen.current = true; leaveClient(); setPlace(isPlace(p.place) && typeof p.invoice !== "string" ? p.place : "invoices"); }
    if (p.place === "quotes") { setQuote((now) => (p.new === true ? { at: "form" } : typeof p.quote === "string" ? { at: "one", id: p.quote } : now)); return; }
    if (p.place === "repeating") { setRepeat((now) => (p.new === true ? { at: "form" } : typeof p.repeat === "string" ? { at: "one", id: p.repeat } : now)); return; }
    setWhere((now) => (typeof p.invoice === "string" ? { at: "one", id: p.invoice } : p.new === true ? { at: "form" } : now));
  }), []);
  useEffect(() => { if (wantFirst.current && shown) { wantFirst.current = false; if (!shown.setup.invoices && !shown.setup.quotes.count) setWhere({ at: "form" }); } }, [shown]);
  // Somebody who has only written quotes begins with them.
  useEffect(() => { if (!shown || chosen.current) return; chosen.current = true; if (!shown.setup.invoices && shown.setup.quotes.count) setPlace("quotes"); }, [!shown]);
  // Counts only: the title may show on a shared screen.
  useEffect(() => {
    if (!shown) return;
    const late = shown.list.waiting.reduce((n, x) => n + x.overdueCount, 0), open = shown.list.waiting.reduce((n, x) => n + x.count, 0);
    mini.ui.setTitle(TITLE, late ? `${late} overdue` : open ? `${open} to be paid` : undefined);
  }, [shown]);

  // ---------------------------------------------------------------- what is said
  const gone = (id: StackToast["id"]): void => setToasts((all) => all.filter((t) => t.id !== id));
  function tell(text: string, sub: string | undefined, actions: { label: string; run: (id: number) => void }[], bad = false): void {
    const id = ++toastId.current;
    // One message at a time: only the last change is offered back.
    setToasts([{ id, text, duration: TOAST_MS, ...(sub ? { sub } : {}), ...(bad ? { kind: "warn" as const } : {}), ...(actions.length ? { actions: actions.map((a) => ({ label: a.label, run: () => a.run(id) })) } : {}) }]);
  }
  const extra = (also?: Also) => (also ? [{ label: also.label, run: (id: number): void => { gone(id); also.run(); } }] : []);
  const desk: Desk = {
    did: (d, also) => tell(d.message.replace(/\.$/, ""), d.detail, [...extra(also), { label: "Undo", run: (id) => { gone(id); void takeBack(d); } }]),
    say: (text, also) => tell(text.replace(/\.$/, ""), undefined, extra(also)),
    fail: (e) => tell(messageOf(e), undefined, [], true),
    reload,
  };
  async function takeBack({ undo }: Undone): Promise<void> {
    try { desk.say((await (undo.action === "invoices.undo.v1" ? api.call(undo.action, undo.input) : api.call(undo.action, undo.input))).message); await reload(); } catch (e) { desk.fail(e); }
  }
  /** Makes a change outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<Did | Changed>, after?: (d: Did | Changed) => void): Promise<void> => {
    try { const d = await work(); desk.did(d); after?.(d); await reload(); } catch (e) { desk.fail(e); }
  };

  // ---------------------------------------------------------------- where the person is
  function leaveClient(): void { trail.current = []; setClient(null); }
  /** Goes on to something that Back leads out of again. */
  function onward(go: () => void): void {
    trail.current = [...trail.current, { place, where, quote, repeat, client }].slice(-SPOTS);
    setClient(null);
    go();
    page.current?.scrollTo?.(0, 0);
  }
  /** Back to where the person was, or `otherwise` where that is the list. `from`: what was open. */
  function back(from: string, otherwise: () => void): void {
    const was = trail.current.pop();
    if (!was) { otherwise(); return; }
    setPlace(was.place); setWhere(was.where); setQuote(was.quote); setRepeat(was.repeat); setClient(was.client && { ...was.client, land: from });
    page.current?.scrollTo?.(0, 0);
  }
  const toClient = (name: string): void => onward(() => setClient({ name }));
  // The page of a client is gone and nothing else took the keyboard.
  useEffect(() => { if (!client && shown && document.activeElement === document.body) page.current?.querySelector<HTMLElement>(".btn.primary")?.focus(); }, [client]);
  function toList(id?: string): void { back(id ?? "", () => listAt(id)); }
  function listAt(id?: string): void {
    cameFrom.current = id ?? "";
    setWhere({ at: "list" });
    page.current?.scrollTo?.(0, 0);
  }
  // Each place draws the tabs above its own list, so the keyboard goes along to the one that was pressed.
  useEffect(() => { if (tabbed.current) { tabbed.current = false; page.current?.querySelector<HTMLElement>('[role=tab][aria-selected="true"]')?.focus(); } }, [place]);
  // Back in the list the keyboard is on the row of the invoice that was open, or on the button for a new one.
  // After “Try again” too: that button is gone once the list is read.
  useEffect(() => {
    const id = cameFrom.current;
    if (where.at !== "list" || id === null || !shown) return;
    cameFrom.current = null;
    ((id && page.current?.querySelector<HTMLElement>(`li[data-id="${CSS.escape(id)}"] button`)) || page.current?.querySelector<HTMLElement>(".btn.primary"))?.focus();
  }, [where, !shown]);
  // The button goes away with what it says, so the keyboard goes back to the search.
  const showAll = (): void => { setTyped(""); (page.current?.querySelector<HTMLElement>("input[type=search]") ?? page.current?.querySelector<HTMLElement>(".btn.primary"))?.focus(); };
  /** Down goes from the box to the first invoice that was found. */
  function toRows(e: KeyboardEvent): void {
    const first = e.key === "ArrowDown" && !e.isComposing && page.current?.querySelector<HTMLElement>(".groups li button");
    if (first) { e.preventDefault(); first.focus(BY_KEY); }
  }
  const toOne = (id: string): void => { setClient(null); setPlace("invoices"); setWhere({ at: "one", id }); page.current?.scrollTo?.(0, 0); };
  const toCredit = (id: string, invoice: string): void => { setWhere({ at: "credit", id, invoice }); page.current?.scrollTo?.(0, 0); };
  const toForm = (of?: InvoiceOut): void => { setWhere(of ? { at: "form", of } : { at: "form" }); page.current?.scrollTo?.(0, 0); };

  const newFor = (c: ClientPageOut): void => { setPlace("invoices"); setWhere({ at: "form", whom: { name: c.name, address: c.address, taxNumber: c.taxNumber } }); };

  const toRepeat = (to: RepeatWhere): void => { setPlace("repeating"); setRepeat(to); page.current?.scrollTo?.(0, 0); };
  const { got: repeats, error: unread } = useRepeats(shown?.version, { made: (m) => { sayDone(desk, m); void reload(); }, fail: desk.fail });
  const isRepeating = (id: string): boolean => !!repeats?.repeats.some((r) => r.id === id);
  /** The ones that follow start with what stands on this one. */
  const forNext = (o: InvoiceOut): void => { api.call("invoices.repeat.save.v1", { id: o.repeat?.id, invoice: o.id }).then(async (d) => { sayDone(desk, d); await reload(); }).catch(desk.fail); };
  const toQuote = (to: QuoteWhere): void => { setPlace("quotes"); setQuote(to); page.current?.scrollTo?.(0, 0); };

  const moneyIn = (o: InvoiceOut, payment: string): void => { api.call("invoices.spending.set.v1", { id: o.id, payment }).then(async (r) => { if (r.undo) desk.did({ ...r, undo: r.undo }); else desk.say(r.message); await reload(); }).catch(desk.fail); };

  /** The quote an invoice was made from. It may be deleted since. */
  const fromQuote = (id: string): void => { api.call("invoices.quote.get.v1", { id }).then(() => toQuote({ at: "one", id }), (e: unknown) => desk.fail((e as { code?: string }).code === "not_found" ? new Error("That quote is not there any more.") : e)); };

  // One that is linked to something in another app, once the list is here.
  const [linked, setLinked] = useState<string | null>(null);
  useEffect(() => mini.shared?.onOpen(setLinked), []);
  useEffect(() => {
    if (linked === null || !shown) return;
    const id = mineId(linked), missing = new Error("That invoice is not there any more.");
    setLinked(null);
    if (writing.current || dialog) desk.fail(new Error("Finish or close what is open in Invoices first."));
    else if (!id) desk.fail(missing);
    else api.call("invoices.get.v1", { id }).then(() => { leaveClient(); toOne(id); }, (e: unknown) => desk.fail((e as { code?: string }).code === "not_found" ? missing : e));
  }, [linked, shown]);

  // Words another app hands over with "Make an invoice" (pasted.ts), once it is known in which currency they are read.
  const [handOver, setSent] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!handOver || !shown) return;
    setSent(null);
    if (writing.current || dialog) { desk.fail(new Error("Finish or close what is open in Invoices first, then send it again.")); return; }
    leaveClient();
    setPlace("invoices");
    setWhere({ at: "form", sent: sentLines(handOver, shown.setup.currency.code) ?? [], turn: ++toastId.current });
    page.current?.scrollTo?.(0, 0);
  }, [handOver, shown]);

  // ---------------------------------------------------------------- one invoice
  const markSent = (o: Pick<InvoiceOut, "id">, sent: boolean): Promise<void> => attempt(() => api.call("invoices.sent.v1", { id: o.id, sent }));
  const handed = (o: Pick<InvoiceOut, "id">): void => { api.call("invoices.handed.v1", { id: o.id }).catch(desk.fail); };
  async function print(o: InvoiceOut, logo: string | null): Promise<void> {
    await printSheet(sheetIn(o), logo, o.id, o.state === "draft" && o.client && o.lines.length ? { label: "Mark as sent", run: () => void markSent(o, true) } : undefined);
  }
  /** An invoice or a quote. `also`: what is offered once it is printed. */
  async function printSheet(sheet: Sheet, logo: string | null, id: string, also?: Also): Promise<void> {
    await printOn(paperName(sheet), (pages) => paperHtml(sheet, w, logo, pages), () => handed({ id }), also);
  }
  const printStatement = (s: StatementSheet, logo: string | null): Promise<void> => printOn(statementName(s), (pages) => statementHtml(s, w, logo, pages), () => {});
  /** Any paper of the app. `out`: it left the app. */
  async function printOn(name: string, paper: (pages?: number[]) => string, out: () => void, also?: Also): Promise<void> {
    const html = paper(pagesFor(paper()));
    try {
      if (await printPaper(name, html) === "printed") { out(); if (also) desk.say("Did you send it?", also); return; }
      // No print window here: the same paper as a web page, which any browser prints.
      if (!saveFile(`${name}.html`, paperPage(name, html), "text/html;charset=utf-8")) throw new Error("The print window cannot open here.");
      out();
      tell("Saved as a web page", "The print window cannot open here. Open the file in a browser to print it or save a PDF.", extra(also));
    } catch (e) { desk.fail(e); }
  }
  const copy = (o: InvoiceOut): Promise<void> => copySheet(sheetIn(o), o.id);
  async function copySheet(sheet: Sheet, id: string): Promise<void> {
    if (!(await copyText(invoiceText(sheet, w)))) { desk.fail(new Error("The text could not be copied from this window.")); return; }
    handed({ id });
    desk.say("Copied as text");
  }
  async function remind(o: InvoiceOut): Promise<void> {
    if (await copyText(reminderText(sheetIn(o), w))) desk.say("Copied a reminder, ready to paste");
    else desk.fail(new Error("The text could not be copied from this window."));
  }
  /** A form that was open when Mini closed: `invoice` or `quote`, with the id of the one that was changed. */
  function leftOff(form: string): { title: string; goOn: () => void } | null {
    const [kind = "", id = ""] = form.split(" "), quoted = kind === "quote";
    if (!quoted && kind !== "invoice") return null;
    const go = (): void => {
      leaveClient();
      if (!id) { if (quoted) toQuote({ at: "form" }); else { setPlace("invoices"); toForm(); } return; }
      if (quoted) api.call("invoices.quote.get.v1", { id }).then((of) => toQuote({ at: "form", of }), desk.fail);
      else api.call("invoices.get.v1", { id }).then((of) => { setPlace("invoices"); toForm(of); }, desk.fail);
    };
    return { title: `You were ${id ? "changing" : "writing"} ${quoted ? "a quote" : "an invoice"}`, goOn: go };
  }
  const again = (o: InvoiceOut, corrected: boolean): Promise<void> => attempt(() => api.call("invoices.copy.v1", { id: o.id, corrected }), (d) => { if ("invoice" in d) toForm(d.invoice); });

  const openMenu = (e: MouseEvent): void => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 4 }); };
  const pick = (kind: "details" | "clients" | "year") => (): void => { setMenu(null); setDialog({ kind }); };
  const more = <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={openMenu} />;

  if (shown) writeBeside(shown.setup.currency.code);
  const list = shown?.list, setup = shown?.setup, sums = list?.waiting.map((x) => ({ ...x, total: minorOf(x.total, x.currency), overdue: minorOf(x.overdue, x.currency) })) ?? [], { late, rest } = overdueSum(sums, w);
  const inTeam = isTeamWorkspace(mini.context), repeating = !!repeats && repeats.repeats.length > 0, any = !!setup && (setup.invoices + setup.quotes.count > 0 || repeating);
  const places = any || place !== "invoices" ? <Places place={place} setPlace={(to) => { tabbed.current = true; leaveClient(); setPlace(to); setWhere({ at: "list" }); setQuote({ at: "list" }); setRepeat({ at: "list" }); }} repeating={repeating} /> : null;
  useScreen(page, !shown ? "" : client ? `client ${client.name} ${client.statement ? "statement" : ""}` : place === "repeating" ? `repeating ${repeat.at} ${repeat.at === "one" ? repeat.id : ""}` : place === "quotes" ? `quotes ${quote.at} ${quote.at === "form" ? quote.of?.id ?? "" : ""}` : where.at === "list" ? `list ${setup?.invoices ? "" : "first"}` : `${where.at} ${where.at === "credit" ? where.id : where.at === "form" ? where.of?.id ?? where.turn ?? "" : ""}`, !!client || (place === "quotes" ? quote.at === "one" : place === "invoices" && (where.at === "one" || where.at === "credit")));
  /** A place that goes back to its own list goes back to the client it was opened from. */
  const listOr = <T extends { at: string; id?: string },>(now: T, go: (to: T) => void) => (to: T): void => { if (to.at === "list") back(now.id ?? "", () => go(to)); else go(to); };
  return (
    <main ref={page} class="page mini-root" data-page-scroll aria-busy={!shown && !error}>
      <h1 class="sr-only">{TITLE}</h1>
      {shown && <div class="left-form"><LeftForm key={mini.context.workspace} host={mini} what="an invoice" busy={!!dialog || writing.current} nameOf={() => undefined} onGoOn={() => {}} other={leftOff} /></div>}
      {!list || !setup ? <div class="column">{error ? <EmptyPanel kind="error" title="Your invoices could not be read" body={error} action={{ label: "Try again", onClick: () => { cameFrom.current = ""; void reload(); } }} /> : <><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></>}</div>
        : client?.statement ? <StatementView name={client.name} version={shown.version} setup={setup} desk={desk} onBack={() => setClient({ name: client.name, land: STATEMENT })} onGone={() => toList()} onPrint={(s, logo) => void printStatement(s, logo)} />
        : client ? <ClientPage key={client.name} name={client.name} land={client.land} version={shown.version} setup={setup} desk={desk} onBack={() => toList()} onGone={() => toList()} onStatement={() => { setClient({ name: client.name, statement: true }); page.current?.scrollTo?.(0, 0); }}
            onInvoice={(id) => onward(() => toOne(id))} onQuote={(id) => onward(() => toQuote({ at: "one", id }))} onRepeat={(id) => onward(() => toRepeat({ at: "one", id }))} onPaid={(of) => setDialog({ kind: "pay", of })} onNew={(c) => onward(() => newFor(c))} />
        : place === "quotes" ? <QuotesView setup={setup} desk={desk} version={shown.version} where={quote} onWhere={listOr(quote, toQuote)} onClient={toClient} places={places} more={more} alone={inTeam ? ONLY_YOU_QUOTES : ""} onOpenInvoice={toOne} onDetails={() => setDialog({ kind: "details" })} onPrint={(sheet, logo, id, also) => void printSheet(sheet, logo, id, also)} />
        : place === "repeating" ? <Repeating got={repeats} error={unread} setup={setup} desk={desk} where={repeat} onWhere={listOr(repeat, toRepeat)} places={places} onInvoice={toOne} />
        : where.at === "form" ? <Editor key={where.of?.id ?? `new ${where.turn ?? where.whom?.name ?? ""}`} setup={setup} of={where.of} sent={where.sent} whom={where.whom} onDetails={() => setDialog({ kind: "details" })} onClose={() => (where.of ? toOne(where.of.id) : toList())}
            onSaved={(r) => { if (r.undo) desk.did({ ...r, undo: r.undo }, where.of && r.invoice.repeat && isRepeating(r.invoice.repeat.id) ? { label: "Use these for the ones that follow", run: () => forNext(r.invoice) } : undefined); else desk.say(r.message); toOne(r.invoice.id); void reload(); }} />
        : where.at === "one" ? <InvoicePage id={where.id} version={shown.version} repeats={repeats?.repeats.map((r) => r.id) ?? []} onRepeat={(of) => setDialog({ kind: "repeat", of })} onRepeating={(id) => toRepeat({ at: "one", id })} onForNext={forNext} onGone={() => toList()} onBack={() => toList(where.id)} onPrint={(o, logo) => void print(o, logo)} onCopyText={(o) => void copy(o)} onSchedule={(o) => { toSchedule(o, inTeam).catch(desk.fail); }} onRemind={(o) => void remind(o)} onRemindMe={(of) => setDialog({ kind: "remind", of })} onSent={(o, sent) => void markSent(o, sent)}
            onPaid={(of) => setDialog({ kind: "pay", of })} onUnpay={(o, payment) => void attempt(() => api.call("invoices.payment.remove.v1", { id: o.id, payment }))} onMoneyIn={moneyIn} onEdit={(of) => (of.sentOn ? setDialog({ kind: "sent", of }) : toForm(of))}
            onAgain={(o, corrected) => void again(o, corrected)} onCancel={(o) => void attempt(() => api.call("invoices.cancel.v1", { id: o.id }))} onDelete={(o) => void attempt(() => api.call("invoices.delete.v1", { id: o.id }), () => toList())} onDetails={() => setDialog({ kind: "details" })} onQuote={fromQuote} onClient={toClient}
            onCredit={(of) => setDialog({ kind: "credit", of })} onCreditNote={(id) => toCredit(id, where.id)} onGivenBack={(of) => setDialog({ kind: "back", of })} onNotGivenBack={(o, refund) => void attempt(() => api.call("invoices.refund.remove.v1", { id: o.id, refund }))} />
        : where.at === "credit" ? <CreditPage id={where.id} version={shown.version} onBack={() => toOne(where.invoice)} onPrint={(c, logo) => void printSheet(creditSheet(c), logo, c.id)} onCopyText={(c) => void copySheet(creditSheet(c), c.id)} onDelete={(c) => void attempt(() => api.call("invoices.credit.delete.v1", { id: c.id }), () => toOne(where.invoice))} onClient={toClient} />
        : (
          <div class="column">
            {places}
            {error && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => { retried.current = true; void reload(); }}>Try again</Button>}>{error}</Banner>}
            {!setup.invoices ? (
              <EmptyPanel fill level={2} icon="doc" title="Write an invoice in a minute" body="Say who it is for and what it costs, then print it or save it as a PDF. Invoices never sends anything itself." action={{ label: "New invoice", icon: "plus", onClick: () => toForm() }} {...(any ? {} : { secondary: { label: "Write a quote", onClick: () => toQuote({ at: "form" }) } })}>
                <p class="muted plain">{`Amounts are in ${setup.currency.name}. `}<LinkButton size="inline" haspopup="dialog" onClick={() => setDialog({ kind: "details" })}>Your details and currency</LinkButton></p>
                {inTeam && <p class="muted plain">{ONLY_YOU}</p>}
              </EmptyPanel>
            ) : <>
              <header class="head">
                <div class="sum"><p class="waits mini-home-figure">{waitingText(sums, w)}</p>{sums.length > 0 && <p>{late && <><span data-late="">{late}</span>, </>}{rest}</p>}</div>
                <Button kind="primary" icon="plus" onClick={() => toForm()}>New invoice</Button>
                {more}
              </header>
              {repeats && !typed && !error && <RepeatNews got={repeats} onInvoice={toOne} onRepeat={(id) => toRepeat({ at: "one", id })} />}
              {(setup.invoices >= FIND_FROM || typed) && (
                // biome-ignore lint/a11y/noStaticElementInteractions: the arrow key only leaves the box for the list under it
                <div onKeyDown={toRows}><SearchField label="Find by client or number" value={typed} onInput={setTyped} /></div>
              )}
              {/* Always here, or the first count would not be read out. */}
              <p class={list.invoices.length ? "found" : "sr-only"} role="status">{!typed || !query ? "" : list.invoices.length ? foundText(list) : "No invoice has those words"}</p>
              {list.invoices.length ? <InvoiceList rows={list.invoices} more={list.more} onOpen={toOne} onPaid={(of: RowOut) => setDialog({ kind: "pay", of })} onMore={() => setLimit((n) => n + STEP)} />
                : <EmptyPanel size="compact" icon="search" title="No invoice has those words" body="Try the client's name or the number." secondary={{ label: "Show all", onClick: showAll }} />}
              {inTeam && <p class="muted plain">{ONLY_YOU}</p>}
            </>}
          </div>
        )}

      {menu && setup && (
        <Popover label="More" x={menu.x} y={menu.y} width={220} onClose={() => setMenu(null)}>
          <MenuItem icon="user" onClick={pick("details")}>Your details</MenuItem>
          {setup.clients.length > 0 && <MenuItem icon="users" onClick={pick("clients")}>Clients</MenuItem>}
          {place === "invoices" && repeats && !repeats.repeats.length && <MenuItem icon="refresh" onClick={() => { setMenu(null); toRepeat({ at: "list" }); }}>Repeating invoices</MenuItem>}
          {place === "invoices" && <MenuItem icon="chart" onClick={pick("year")}>Total for a year</MenuItem>}
        </Popover>
      )}
      {dialog?.kind === "details" && setup && <DetailsDialog setup={setup} desk={desk} onClose={() => setDialog(null)} />}
      {dialog?.kind === "clients" && setup && <ClientsDialog setup={setup} desk={desk} onOpen={(name) => { setDialog(null); toClient(name); }} onClose={() => setDialog(null)} />}
      {dialog?.kind === "year" && <YearDialog desk={desk} onClose={() => setDialog(null)} />}
      {/* One reminder of Mini's own that opens this invoice again. No client and no amount in its words: a notice can be seen by others. */}
      {dialog?.kind === "remind" && <RemindMeDialog what={{ text: `Look at invoice ${dialog.of.number}`, about: { app: mini.app.id, params: { invoice: dialog.of.id }, ...(mini.context.workspace ? { workspace: mini.context.workspace } : {}) } }}
        invoke={mini.invoke} onClose={() => setDialog(null)} onSet={(said) => desk.say(said)} />}
      {dialog?.kind === "pay" && <PaymentDialog of={dialog.of} desk={desk} onClose={() => setDialog(null)} />}
      {dialog?.kind === "credit" && <CreditDialog of={dialog.of} desk={desk} onMade={(c) => toCredit(c.id, c.invoice.id)} onClose={() => setDialog(null)} />}
      {dialog?.kind === "back" && <RefundDialog of={dialog.of} desk={desk} onClose={() => setDialog(null)} />}
      {dialog?.kind === "sent" && <SentDialog of={dialog.of} onClose={() => setDialog(null)} onAnyway={() => { setDialog(null); toForm(dialog.of); }} onCorrect={() => { setDialog(null); void again(dialog.of, true); }} />}
      {dialog?.kind === "repeat" && <RepeatDialog of={dialog.of} usual={setup} onClose={() => setDialog(null)} onSaved={(r) => { setDialog(null); sayDone(desk, r, { label: "Show it", run: () => toRepeat({ at: "one", id: r.repeat.id }) }); void reload(); }} />}
      <ToastStack label="Messages" center pauseOnHover pauseWhenHidden items={toasts} onDismiss={gone} />
    </main>
  );
}
