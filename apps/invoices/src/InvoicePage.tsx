// One invoice: where it stands, the one thing to do next, the paper itself, and what was paid on it.
import { mini } from "@mini/sdk";
import { mineKey } from "@mini/sdk/linked";
import { Button, EmptyPanel, ErrorNote, IconButton, LinkButton, ListRow, MenuItem, MenuSep, Popover, RollingFigures, Skeleton, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type InvoiceOut, minorOf, rowIn, sheetIn } from "./answers";
import { dayOf, longDay, shortDay } from "./days";
import { isOpen } from "./invoice";
import { useShown } from "./motion";
import { PaperView } from "./PaperView";
import { usePrintKey } from "./printKey";
import { useMoneyIn } from "./useMoneyIn";
import { api, messageOf, w } from "./shared";
import { creditedText, partText, whenText } from "./words";

export interface PageActs {
  onBack: () => void;
  onPrint: (o: InvoiceOut, logo: string | null) => void;
  onCopyText: (o: InvoiceOut) => void;
  onSent: (o: InvoiceOut, sent: boolean) => void;
  onPaid: (o: InvoiceOut) => void;
  onUnpay: (o: InvoiceOut, payment: string) => void;
  /** Adds a payment to the money that came in, in Spending. */
  onMoneyIn: (o: InvoiceOut, payment: string) => void;
  onEdit: (o: InvoiceOut) => void;
  onAgain: (o: InvoiceOut, corrected: boolean) => void;
  onCancel: (o: InvoiceOut) => void;
  onDelete: (o: InvoiceOut) => void;
  onDetails: () => void;
  onRemind: (o: InvoiceOut) => void;
  onSchedule: (o: InvoiceOut) => void;
  /** "Remind me": one reminder of Mini's own that opens this invoice again. */
  onRemindMe: (o: InvoiceOut) => void;
  onRepeat: (o: InvoiceOut) => void;
  /** To the repeating invoice that made it. */
  onRepeating: (id: string) => void;
  /** What stands on it is what the ones that follow start with. */
  onForNext: (o: InvoiceOut) => void;
  onQuote: (id: string) => void;
  onClient: (name: string) => void;
  /** Takes back all or a part of one that was sent. */
  onCredit: (o: InvoiceOut) => void;
  onCreditNote: (id: string) => void;
  onGivenBack: (o: InvoiceOut) => void;
  onNotGivenBack: (o: InvoiceOut, refund: string) => void;
}

/** What is missing before it can go out, the most important first, and where it is filled in. A name can still be added after. */
function missing(o: InvoiceOut): { text: string; label: string; where: "edit" | "details" } | null {
  if (isOpen(o.state) && !o.from.name) return { text: "It went out without your name.", label: "Add your details", where: "details" };
  if (o.state !== "draft") return null;
  if (!o.client) return { text: "It does not say who it is for yet.", label: "Add the client", where: "edit" };
  if (!o.lines.length) return { text: "Nothing is on it yet.", label: "Add a line", where: "edit" };
  if (!o.from.name) return { text: "Your name is not on it yet.", label: "Add your details", where: "details" };
  if (!o.from.howToPay) return { text: "It does not say how to pay you yet.", label: "Add how to pay", where: "details" };
  return null;
}

export function InvoicePage({ id, version, repeats, onGone, ...on }: PageActs & { id: string; version: number; /** The ids of the invoices that repeat. */ repeats: readonly string[]; onGone: () => void }) {
  const [o, setO] = useState<InvoiceOut | null>(null), [logo, setLogo] = useState<string | null>(null), [error, setError] = useState(""), [tries, setTries] = useState(0);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), stands = useRef<HTMLParagraphElement>(null), acts = useRef<HTMLDivElement>(null), gone = useRef(onGone);
  gone.current = onGone;
  useKeepFocus(box);
  useEffect(() => {
    let live = true;
    api.call("invoices.get.v1", { id }).then(async (got) => {
      // The logo comes first, so the paper is not drawn twice.
      const image = got.from.logo ? (await api.call("invoices.logo.v1", { logo: got.from.logo })).image : null;
      if (live) { setO(got); setLogo(image); setError(""); }
    }).catch((e: unknown) => { if (!live) return; if ((e as { code?: string }).code === "not_found") gone.current(); else setError(messageOf(e)); });
    return () => { live = false; };
  }, [id, version, tries]);
  // The keyboard comes along to the page that opened.
  const there = o?.id === id;
  useEffect(() => { if (there && !document.querySelector("[aria-modal=true]")) title.current?.focus({ preventScroll: true }); }, [there]);
  const number = there ? o.number : "", lacks = there ? missing(o) : null, takesPlace = there && o.corrects && o.state === "draft";
  // It settles once it was read. What a press changes on it then moves by itself: a payment, what is still missing, what can be done next.
  useShown(box, there ? id : "", true);
  useShown(stands, there ? `${id} ${isOpen(o.state) ? "open" : o.state}` : "");
  useListMotion(box, there ? [...(lacks ? ["lacks"] : []), ...(takesPlace ? ["corrects"] : []), ...(o.toGiveBack ? ["back"] : []), ...(o.creditNotes ? ["credits"] : []), ...(o.creditNotes ?? []).map((c) => c.id), ...(o.payments.length ? ["payments"] : []), ...[...o.payments, ...(o.refunds ?? [])].map((p) => p.id)] : [], { view: id, ready: there });
  const nexts = !there ? [] : [...(isOpen(o.state) ? ["paid"] : []), ...(o.state === "overdue" ? ["remind"] : []), "print", ...(o.state === "draft" ? ["sent", "edit"] : [])];
  useListMotion(acts, nexts, { selector: ":scope > .btn", view: id, ready: there });
  useEffect(() => { mini.shared?.linkable?.(number ? { key: mineKey(id), title: number } : null); return () => mini.shared?.linkable?.(null); }, [id, number]);
  const moneyIn = useMoneyIn(there ? o : null);
  const sheet = useMemo(() => o && sheetIn(o), [o]);

  // Ctrl or Cmd+P prints the invoice, not the app around it.
  usePrintKey(() => { if (o) on.onPrint(o, logo); });

  if (!o || !sheet || !there) {
    return <div class="column paper-column">{error ? <EmptyPanel kind="error" title="This invoice could not be read" body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} secondary={{ label: "All invoices", onClick: on.onBack }} /> : <><Skeleton height={34} /><Skeleton height={320} /><LinkButton onClick={on.onBack}>All invoices</LinkButton></>}</div>;
  }
  const today = dayOf(new Date()), row = rowIn(o), open = isOpen(o.state), draft = o.state === "draft", from = o.repeat && repeats.includes(o.repeat.id) ? o.repeat.id : undefined, over = o.state === "cancelled" || o.state === "replaced", credited = !!o.creditNotes;
  const pick = (run: () => void) => (): void => { setMenu(null); run(); };
  const left = `${w.full(minorOf(o.left, o.currency), o.currency)} to be paid`;
  const line = draft ? "Draft, not sent yet" : <><b>{open && <RollingFigures text={`${left} · `} />}<span data-late={o.state === "overdue" ? "" : undefined}>{whenText(row, today)}</span></b><span class="muted">{[partText(row, today, w), creditedText(row, today, w), o.sentOn && open ? `sent ${shortDay(o.sentOn, today)}` : ""].filter(Boolean).map((x) => ` · ${x}`).join("")}</span></>;
  const print = <Button kind={draft && !lacks ? "primary" : ""} icon="print" onClick={() => on.onPrint(o, logo)}>Print or save as PDF</Button>;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back, as the button at the top does
    <div ref={box} class="column paper-column" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !menu) on.onBack(); }}>
      <header class="page-head">
        <IconButton icon="left" label="All invoices" onClick={on.onBack} />
        <div class="page-name"><h2 ref={title} tabIndex={-1}>{o.number}{o.client && <> <LinkButton size="inline" tone="muted" title={`Everything for ${o.client}`} onClick={() => on.onClient(o.client)}>{o.client}</LinkButton></>}</h2><p ref={stands}>{line}</p></div>
        <IconButton icon="more" label={`More for ${o.number}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 260, y: r.bottom + 4 }); }} />
      </header>
      <div ref={acts} class="acts">
        {open && <Button kind="primary" haspopup="dialog" onClick={() => on.onPaid(o)}>Mark as paid</Button>}
        {o.state === "overdue" && <Button icon="copy" onClick={() => on.onRemind(o)}>Copy a reminder</Button>}
        {print}
        {draft && <Button onClick={() => on.onSent(o, true)} disabled={!o.client || !o.lines.length}>Mark as sent</Button>}
        {draft && <Button onClick={() => on.onEdit(o)}>Edit</Button>}
      </div>
      {error && <ErrorNote error={error} />}
      {lacks && <p class="lacks" data-flip-key="lacks"><span>{lacks.text}</span> <LinkButton size="inline" onClick={() => (lacks.where === "edit" ? on.onEdit(o) : on.onDetails())}>{lacks.label}</LinkButton></p>}
      {o.toGiveBack ? <p class="lacks" data-flip-key="back"><span>{`${w.full(minorOf(o.toGiveBack, o.currency), o.currency)} is to be given back to ${o.client}.`}</span> <LinkButton size="inline" haspopup="dialog" onClick={() => on.onGivenBack(o)}>Mark as given back</LinkButton></p> : null}
      {takesPlace && o.corrects && <p class="muted note-line" data-flip-key="corrects">{`It takes the place of ${o.corrects.number} once you mark it as sent.`}</p>}
      {o.repeat && <p class="muted plain">{from ? <>From a <LinkButton size="inline" onClick={() => on.onRepeating(from)}>repeating invoice</LinkButton></> : "From a repeating invoice"}{`, for ${longDay(o.repeat.on)}.`}</p>}
      {o.quote && <p class="muted note-line">From quote <LinkButton size="inline" onClick={() => o.quote && on.onQuote(o.quote.id)}>{o.quote.number}</LinkButton></p>}
      <PaperView sheet={sheet} logo={logo} />
      {o.creditNotes && (
        <section class="payments">
          <h3 class="group mini-home-label" data-flip-key="credits">Credit notes</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="card mini-home-list" role="list">{o.creditNotes.map((c) => { const sum = w.full(minorOf(c.total, o.currency), o.currency); return <li key={c.id} data-id={c.id} data-flip-key={c.id}><ListRow title={c.number} sub={longDay(c.date)} data-col="open" onClick={() => on.onCreditNote(c.id)} aria-label={`Credit note ${c.number}, ${longDay(c.date)}, ${sum}`} actions={<span class="money" aria-hidden="true">{sum}</span>} /></li>; })}</ul>
        </section>
      )}
      {o.payments.length > 0 && (
        <section class="payments">
          <h3 class="group mini-home-label" data-flip-key="payments">Payments</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="card mini-home-list" role="list">{o.payments.map((p) => {
            const sum = w.full(minorOf(p.amount, o.currency), o.currency), added = moneyIn?.payments.includes(p.id);
            return <li key={p.id} data-flip-key={p.id}><span class="grow">{longDay(p.date)}</span>{added ? <span class="muted">In Spending</span> : moneyIn?.ready && !over && <LinkButton size="inline" title="Write it down in Spending as money that came in" label={`Add to money in: ${sum} of ${longDay(p.date)}`} onClick={() => on.onMoneyIn(o, p.id)}>Add to money in</LinkButton>}<span class="money">{sum}</span>{!over && <IconButton icon="trash" label={`Remove ${sum} of ${longDay(p.date)}`} onClick={() => on.onUnpay(o, p.id)} />}</li>;
          })}{(o.refunds ?? []).map((p) => {
            const sum = w.full(minorOf(p.amount, o.currency), o.currency);
            return <li key={p.id} data-flip-key={p.id}><span class="grow">{`Given back, ${longDay(p.date)}`}</span><span class="money">{w.full(-minorOf(p.amount, o.currency), o.currency)}</span><IconButton icon="trash" label={`Remove ${sum} given back on ${longDay(p.date)}`} onClick={() => on.onNotGivenBack(o, p.id)} /></li>;
          })}</ul>
          {moneyIn?.why && !over && <p class="muted plain">{moneyIn.why}</p>}
        </section>
      )}
      {menu && (
        <Popover label={`More for ${o.number}`} x={menu.x} y={menu.y} width={260} onClose={() => setMenu(null)}>
          <MenuItem icon="copy" onClick={pick(() => on.onCopyText(o))}>Copy as text</MenuItem>
          {!draft && !over && !credited && <MenuItem icon="edit" onClick={pick(() => on.onEdit(o))}>Edit…</MenuItem>}
          {open && o.due >= today && <MenuItem icon="cal" onClick={pick(() => on.onSchedule(o))}>Put the due day in Schedule</MenuItem>}
          <MenuItem icon="bell" onClick={pick(() => on.onRemindMe(o))}>Remind me about it…</MenuItem>
          <MenuItem icon="plus" onClick={pick(() => on.onAgain(o, false))}>Use for a new invoice</MenuItem>
          {from ? <MenuItem icon="refresh" onClick={pick(() => on.onForNext(o))}>Use these for the ones that follow</MenuItem> : o.client && o.lines.length > 0 && <MenuItem icon="refresh" onClick={pick(() => on.onRepeat(o))}>Repeat this invoice…</MenuItem>}
          <MenuSep />
          {!draft && !over && o.state !== "credited" && o.total > 0 && <MenuItem icon="doc" onClick={pick(() => on.onCredit(o))}>Credit note…</MenuItem>}
          {!draft && !over && !credited && !o.payments.length && <MenuItem icon="undo" onClick={pick(() => on.onSent(o, false))}>Not sent after all</MenuItem>}
          {!draft && !over && !credited && <MenuItem icon="x" onClick={pick(() => on.onCancel(o))}>Cancel this invoice</MenuItem>}
          <MenuItem icon="trash" danger onClick={pick(() => on.onDelete(o))}>Delete</MenuItem>
        </Popover>
      )}
    </div>
  );
}
