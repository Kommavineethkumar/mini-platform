// The app: the list, one invoice, or the form. App holds what is on screen; every change goes through the worker's actions, and
// what the worker answers is what is shown.
import { mini } from "@mini/sdk";
import { mineId } from "@mini/sdk/linked";
import { isTeamWorkspace } from "@mini/types";
import { asksFirstStep, Banner, Button, EmptyPanel, SearchField, IconButton, LinkButton, MenuItem, Popover, Skeleton, type StackToast, ToastStack } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { type InvoiceOut, minorOf, type RowOut, sheetIn } from "./answers";
import { copyText } from "@mini/kit/src/copyText";
import { BY_KEY } from "@mini/kit/src/rowStops";
import { type PastedLine, sentLines } from "./pasted";
import { ClientsDialog, DetailsDialog, type Payable, PaymentDialog, SentDialog, YearDialog } from "./dialogs";
import { Editor } from "./Editor";
import { isOpen } from "./invoice";
import { InvoiceList } from "./InvoiceList";
import { InvoicePage } from "./InvoicePage";
import { useScreen } from "./motion";
import { paperHtml, paperName, paperPage } from "./paper";
import { isPlace, type Place, Places } from "./Places";
import { clearPrint, pagesFor, printPaper } from "./print";
import { RepeatDialog } from "./RepeatDialog";
import { Repeating, RepeatNews, type RepeatWhere, sayDone } from "./RepeatingView";
import { api, type Desk, messageOf, saveFile, w } from "./shared";
import { toSchedule } from "./toSchedule";
import { STEP, useInvoices } from "./useInvoices";
import { useRepeats } from "./useRepeats";
import { invoicesWord, invoiceText, joined, reminderText, overdueSum, waitingText } from "./words";
import type { Changed, Did, ListOut } from "./worker";

const TITLE = "Invoices";
/** Said where a team works together: what other apps keep there is for everyone, and these are not. */
const ONLY_YOU = "Only you see these invoices, on this device.";
/** Long enough to read and to take back; the stack waits while it is pointed at or has the keyboard. */
const TOAST_MS = 8000;
/** From this many on there is a box to find one. */
const FIND_FROM = 6;
const FIND_MS = 160;

type Where = { at: "list" } | { at: "one"; id: string } | { at: "form"; of?: InvoiceOut; /** Lines another app handed over, and which hand-over it was. */ sent?: PastedLine[]; turn?: number };
type Open = { kind: "details" } | { kind: "clients" } | { kind: "year" } | { kind: "pay"; of: Payable } | { kind: "sent"; of: InvoiceOut } | { kind: "repeat"; of: InvoiceOut };
type Also = { label: string; run: () => void };

/** "3 invoices, €1,200 and $80 to be paid": what a search found. With more than the list holds, only how many. */
function foundText(list: ListOut): string {
  const left = new Map<string, number>();
  for (const r of list.invoices) if (isOpen(r.state)) left.set(r.currency, (left.get(r.currency) ?? 0) + minorOf(r.left, r.currency));
  return `${invoicesWord(list.count)}${list.more ? "" : left.size ? `, ${joined([...left].map(([code, n]) => w.say(n, code)))} to be paid` : ", nothing to be paid"}`;
}

export function App() {
  const [where, setWhere] = useState<Where>({ at: "list" }), [dialog, setDialog] = useState<Open | null>(null), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  /** What is looked at: `where` is a screen of the invoices, `repeat` one of those that repeat. */
  const [place, setPlace] = useState<Place>("invoices"), [repeat, setRepeat] = useState<RepeatWhere>({ at: "list" }), writing = useRef(false);
  // An open form can hold words that are nowhere else.
  writing.current = place === "repeating" ? repeat.at === "form" : where.at === "form";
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
    if (isPlace(p.place) || typeof p.invoice === "string" || p.new === true) setPlace(isPlace(p.place) && typeof p.invoice !== "string" ? p.place : "invoices");
    if (p.place === "repeating") { setRepeat((now) => (p.new === true ? { at: "form" } : typeof p.repeat === "string" ? { at: "one", id: p.repeat } : now)); return; }
    setWhere((now) => (typeof p.invoice === "string" ? { at: "one", id: p.invoice } : p.new === true ? { at: "form" } : now));
  }), []);
  useEffect(() => { if (wantFirst.current && shown) { wantFirst.current = false; if (!shown.setup.invoices) setWhere({ at: "form" }); } }, [shown]);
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
  async function takeBack(d: Did): Promise<void> {
    try { desk.say((await api.call("invoices.undo.v1", d.undo.input)).message); await reload(); } catch (e) { desk.fail(e); }
  }
  /** Makes a change outside a dialog, where a problem has no form to show in. */
  const attempt = async (work: () => Promise<Did | Changed>, after?: (d: Did | Changed) => void): Promise<void> => {
    try { const d = await work(); desk.did(d); after?.(d); await reload(); } catch (e) { desk.fail(e); }
  };

  // ---------------------------------------------------------------- where the person is
  function toList(id?: string): void {
    cameFrom.current = id ?? "";
    setWhere({ at: "list" });
    page.current?.scrollTo?.(0, 0);
  }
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
  const toOne = (id: string): void => { setPlace("invoices"); setWhere({ at: "one", id }); page.current?.scrollTo?.(0, 0); };
  const toForm = (of?: InvoiceOut): void => { setWhere(of ? { at: "form", of } : { at: "form" }); page.current?.scrollTo?.(0, 0); };

  const toRepeat = (to: RepeatWhere): void => { setPlace("repeating"); setRepeat(to); page.current?.scrollTo?.(0, 0); };
  const { got: repeats, error: unread } = useRepeats(shown?.version, { made: (m) => { sayDone(desk, m); void reload(); }, fail: desk.fail });
  const isRepeating = (id: string): boolean => !!repeats?.repeats.some((r) => r.id === id);
  /** The ones that follow start with what stands on this one. */
  const forNext = (o: InvoiceOut): void => { api.call("invoices.repeat.save.v1", { id: o.repeat?.id, invoice: o.id }).then(async (d) => { sayDone(desk, d); await reload(); }).catch(desk.fail); };

  // One that is linked to something in another app, once the list is here.
  const [linked, setLinked] = useState<string | null>(null);
  useEffect(() => mini.shared?.onOpen(setLinked), []);
  useEffect(() => {
    if (linked === null || !shown) return;
    const id = mineId(linked), missing = new Error("That invoice is not there any more.");
    setLinked(null);
    if (writing.current || dialog) desk.fail(new Error("Finish or close what is open in Invoices first."));
    else if (!id) desk.fail(missing);
    else api.call("invoices.get.v1", { id }).then(() => toOne(id), (e: unknown) => desk.fail((e as { code?: string }).code === "not_found" ? missing : e));
  }, [linked, shown]);

  // Words another app hands over with "Make an invoice" (pasted.ts), once it is known in which currency they are read.
  const [handOver, setSent] = useState<Record<string, unknown> | null>(null);
  useEffect(() => {
    if (!handOver || !shown) return;
    setSent(null);
    if (writing.current || dialog) { desk.fail(new Error("Finish or close what is open in Invoices first, then send it again.")); return; }
    setPlace("invoices");
    setWhere({ at: "form", sent: sentLines(handOver, shown.setup.currency.code) ?? [], turn: ++toastId.current });
    page.current?.scrollTo?.(0, 0);
  }, [handOver, shown]);

  // ---------------------------------------------------------------- one invoice
  const markSent = (o: Pick<InvoiceOut, "id">, sent: boolean): Promise<void> => attempt(() => api.call("invoices.sent.v1", { id: o.id, sent }));
  const handed = (o: InvoiceOut): void => { api.call("invoices.handed.v1", { id: o.id }).catch(desk.fail); };
  async function print(o: InvoiceOut, logo: string | null): Promise<void> {
    const sheet = sheetIn(o), name = paperName(sheet), html = paperHtml(sheet, w, logo, pagesFor(paperHtml(sheet, w, logo))), also = o.state === "draft" && o.client && o.lines.length ? { label: "Mark as sent", run: () => void markSent(o, true) } : undefined;
    try {
      if (await printPaper(name, html) === "printed") { handed(o); if (also) desk.say("Did you send it?", also); return; }
      // No print window here: the same paper as a web page, which any browser prints.
      if (!saveFile(`${name}.html`, paperPage(name, html), "text/html;charset=utf-8")) throw new Error("The print window cannot open here.");
      handed(o);
      tell("Saved as a web page", "The print window cannot open here. Open the file in a browser to print it or save a PDF.", extra(also));
    } catch (e) { desk.fail(e); }
  }
  async function copy(o: InvoiceOut): Promise<void> {
    if (!(await copyText(invoiceText(sheetIn(o), w)))) { desk.fail(new Error("The text could not be copied from this window.")); return; }
    handed(o);
    desk.say("Copied as text");
  }
  async function remind(o: InvoiceOut): Promise<void> {
    if (await copyText(reminderText(sheetIn(o), w))) desk.say("Copied a reminder, ready to paste");
    else desk.fail(new Error("The text could not be copied from this window."));
  }
  const again = (o: InvoiceOut, corrected: boolean): Promise<void> => attempt(() => api.call("invoices.copy.v1", { id: o.id, corrected }), (d) => { if ("invoice" in d) toForm(d.invoice); });

  const openMenu = (e: MouseEvent): void => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 220, y: r.bottom + 4 }); };
  const pick = (kind: "details" | "clients" | "year") => (): void => { setMenu(null); setDialog({ kind }); };
  const more = <IconButton icon="more" label="More" haspopup="menu" expanded={!!menu} onClick={openMenu} />;

  const list = shown?.list, setup = shown?.setup, sums = list?.waiting.map((x) => ({ ...x, total: minorOf(x.total, x.currency), overdue: minorOf(x.overdue, x.currency) })) ?? [], { late, rest } = overdueSum(sums, w);
  const inTeam = isTeamWorkspace(mini.context), places = <Places place={place} setPlace={(to) => { setPlace(to); setWhere({ at: "list" }); setRepeat({ at: "list" }); }} repeating={!!repeats && repeats.repeats.length > 0} />;
  useScreen(page, !shown ? "" : place === "repeating" ? `repeating ${repeat.at} ${repeat.at === "one" ? repeat.id : ""}` : where.at === "list" ? `list ${setup?.invoices ? "" : "first"}` : `${where.at} ${where.at === "form" ? where.of?.id ?? where.turn ?? "" : ""}`, place === "invoices" && where.at === "one");
  return (
    <main ref={page} class="page mini-root" data-page-scroll aria-busy={!shown && !error}>
      <h1 class="sr-only">{TITLE}</h1>
      {!list || !setup ? <div class="column">{error ? <EmptyPanel kind="error" title="Your invoices could not be read" body={error} action={{ label: "Try again", onClick: () => { cameFrom.current = ""; void reload(); } }} /> : <><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /></>}</div>
        : place === "repeating" ? <Repeating got={repeats} error={unread} setup={setup} desk={desk} where={repeat} onWhere={toRepeat} places={places} onInvoice={toOne} />
        : where.at === "form" ? <Editor key={where.of?.id ?? `new ${where.turn ?? ""}`} setup={setup} of={where.of} sent={where.sent} onDetails={() => setDialog({ kind: "details" })} onClose={() => (where.of ? toOne(where.of.id) : toList())}
            onSaved={(r) => { if (r.undo) desk.did({ ...r, undo: r.undo }, where.of && r.invoice.repeat && isRepeating(r.invoice.repeat.id) ? { label: "Use these for the ones that follow", run: () => forNext(r.invoice) } : undefined); else desk.say(r.message); toOne(r.invoice.id); void reload(); }} />
        : where.at === "one" ? <InvoicePage id={where.id} version={shown.version} repeats={repeats?.repeats.map((r) => r.id) ?? []} onRepeat={(of) => setDialog({ kind: "repeat", of })} onRepeating={(id) => toRepeat({ at: "one", id })} onForNext={forNext} onGone={() => toList()} onBack={() => toList(where.id)} onPrint={(o, logo) => void print(o, logo)} onCopyText={(o) => void copy(o)} onSchedule={(o) => { toSchedule(o, inTeam).catch(desk.fail); }} onRemind={(o) => void remind(o)} onSent={(o, sent) => void markSent(o, sent)}
            onPaid={(of) => setDialog({ kind: "pay", of })} onUnpay={(o, payment) => void attempt(() => api.call("invoices.payment.remove.v1", { id: o.id, payment }))} onEdit={(of) => (of.sentOn ? setDialog({ kind: "sent", of }) : toForm(of))}
            onAgain={(o, corrected) => void again(o, corrected)} onCancel={(o) => void attempt(() => api.call("invoices.cancel.v1", { id: o.id }))} onDelete={(o) => void attempt(() => api.call("invoices.delete.v1", { id: o.id }), () => toList())} onDetails={() => setDialog({ kind: "details" })} />
        : (
          <div class="column">
            {error && <Banner tone="danger" role="alert" action={<Button size="sm" onClick={() => { retried.current = true; void reload(); }}>Try again</Button>}>{error}</Banner>}
            {places}
            {!setup.invoices ? (
              <EmptyPanel fill level={2} icon="doc" title="Write an invoice in a minute" body="Say who it is for and what it costs, then print it or save it as a PDF. Invoices never sends anything itself." action={{ label: "New invoice", icon: "plus", onClick: () => toForm() }}>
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
          {repeats && !repeats.repeats.length && <MenuItem icon="refresh" onClick={() => { setMenu(null); toRepeat({ at: "list" }); }}>Repeating invoices</MenuItem>}
          <MenuItem icon="chart" onClick={pick("year")}>Total for a year</MenuItem>
        </Popover>
      )}
      {dialog?.kind === "details" && setup && <DetailsDialog setup={setup} desk={desk} onClose={() => setDialog(null)} />}
      {dialog?.kind === "clients" && setup && <ClientsDialog setup={setup} desk={desk} onClose={() => setDialog(null)} />}
      {dialog?.kind === "year" && <YearDialog desk={desk} onClose={() => setDialog(null)} />}
      {dialog?.kind === "pay" && <PaymentDialog of={dialog.of} desk={desk} onClose={() => setDialog(null)} />}
      {dialog?.kind === "sent" && <SentDialog of={dialog.of} onClose={() => setDialog(null)} onAnyway={() => { setDialog(null); toForm(dialog.of); }} onCorrect={() => { setDialog(null); void again(dialog.of, true); }} />}
      {dialog?.kind === "repeat" && <RepeatDialog of={dialog.of} onClose={() => setDialog(null)} onSaved={(r) => { setDialog(null); sayDone(desk, r, { label: "Show it", run: () => toRepeat({ at: "one", id: r.repeat.id }) }); void reload(); }} />}
      <ToastStack label="Messages" center pauseOnHover pauseWhenHidden items={toasts} onDismiss={gone} />
    </main>
  );
}
