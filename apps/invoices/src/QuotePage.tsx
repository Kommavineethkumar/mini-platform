// One quote: where it stands, the one thing to do next, and the paper itself. It is laid out like the page of an invoice.
import { Button, EmptyPanel, ErrorNote, IconButton, LinkButton, MenuItem, MenuSep, Popover, Skeleton, useKeepFocus, useListMotion } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { dayOf, shortDay } from "./days";
import { useShown } from "./motion";
import { PaperView } from "./PaperView";
import { usePrintKey } from "./printKey";
import { type Answer, quoteStands } from "./quote";
import { type QuoteOut, quoteSheet, standsIn } from "./quoteAnswers";
import { api, messageOf, w } from "./shared";
import { minorOf } from "./answers";

export interface QuoteActs {
  onBack: () => void;
  onPrint: (q: QuoteOut, logo: string | null) => void;
  onCopyText: (q: QuoteOut) => void;
  onStatus: (q: QuoteOut, status: "sent" | "draft") => void;
  onAnswer: (q: QuoteOut, is: Answer) => void;
  onSentDay: (q: QuoteOut) => void;
  onInvoice: (q: QuoteOut) => void;
  onOpenInvoice: (id: string) => void;
  onEdit: (q: QuoteOut) => void;
  onAgain: (q: QuoteOut) => void;
  onDelete: (q: QuoteOut) => void;
  onDetails: () => void;
  onClient: (name: string) => void;
}

/** What is missing before it can go out, the most important first, and where it is filled in. */
function missing(q: QuoteOut): { text: string; label: string; where: "edit" | "details" } | null {
  if (q.state !== "draft") return null;
  if (!q.client) return { text: "It does not say who it is for yet.", label: "Add the client", where: "edit" };
  if (!q.lines.length) return { text: "Nothing is on it yet.", label: "Add a line", where: "edit" };
  if (!q.from.name) return { text: "Your name is not on it yet.", label: "Add your details", where: "details" };
  if (q.showHowToPay && !q.from.howToPay) return { text: "It does not say how to pay you yet.", label: "Add how to pay", where: "details" };
  return null;
}

export function QuotePage({ id, version, onGone, ...on }: QuoteActs & { id: string; version: number; onGone: () => void }) {
  const [q, setQ] = useState<QuoteOut | null>(null), [logo, setLogo] = useState<string | null>(null), [error, setError] = useState(""), [tries, setTries] = useState(0), [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), stands = useRef<HTMLParagraphElement>(null), acts = useRef<HTMLDivElement>(null), gone = useRef(onGone);
  gone.current = onGone;
  useKeepFocus(box);
  useEffect(() => {
    let live = true;
    api.call("invoices.quote.get.v1", { id }).then(async (got) => {
      // The logo comes first, so the paper is not drawn twice.
      const image = got.from.logo ? (await api.call("invoices.logo.v1", { logo: got.from.logo })).image : null;
      if (live) { setQ(got); setLogo(image); setError(""); }
    }).catch((e: unknown) => { if (!live) return; if ((e as { code?: string }).code === "not_found") gone.current(); else setError(messageOf(e)); });
    return () => { live = false; };
  }, [id, version, tries]);
  // The keyboard comes along to the page that opened.
  const there = q?.id === id;
  useEffect(() => { if (there && !document.querySelector("[aria-modal=true]")) title.current?.focus({ preventScroll: true }); }, [there]);
  const lacks = there ? missing(q) : null, waits = there && (q.state === "sent" || q.state === "expired"), toBill = there && q.state === "accepted" && !q.invoice, draft = there && q.state === "draft";
  const settled = there && (q.state === "replaced" || !!q.invoice), notes = !there ? [] : [...(lacks ? ["lacks"] : []), ...(q.invoice || q.invoiceDeleted ? ["invoice"] : []), ...(q.reason ? ["reason"] : []), ...(q.corrects && draft ? ["corrects"] : [])];
  useShown(box, there ? id : "", true);
  useShown(stands, there ? `${id} ${q.state}` : "");
  useListMotion(box, notes, { view: id, ready: there });
  useListMotion(acts, !there ? [] : [...(waits ? ["accepted", "declined"] : []), ...(toBill ? ["invoice"] : []), "print", ...(draft ? ["sent", "edit"] : [])], { selector: ":scope > .btn", view: id, ready: there });
  const sheet = useMemo(() => q && quoteSheet(q), [q]);
  usePrintKey(() => { if (q) on.onPrint(q, logo); });

  if (!q || !sheet || !there) {
    return <div class="column paper-column">{error ? <EmptyPanel kind="error" title="This quote could not be read" body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} secondary={{ label: "All quotes", onClick: on.onBack }} /> : <><Skeleton height={34} /><Skeleton height={320} /><LinkButton onClick={on.onBack}>All quotes</LinkButton></>}</div>;
  }
  const today = dayOf(new Date()), pick = (run: () => void) => (): void => { setMenu(null); run(); };
  const facts = [w.full(minorOf(q.total, q.currency), q.currency), ...(q.sentOn ? [`sent ${shortDay(q.sentOn, today)}`] : [])];
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back, as the button at the top does
    <div ref={box} class="column paper-column" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !menu) on.onBack(); }}>
      <header class="page-head">
        <IconButton icon="left" label="All quotes" onClick={on.onBack} />
        <div class="page-name"><h2 ref={title} tabIndex={-1}>{q.number}{q.client && <> <LinkButton size="inline" tone="muted" title={`Everything for ${q.client}`} onClick={() => on.onClient(q.client)}>{q.client}</LinkButton></>}</h2>
          <p ref={stands}>{draft ? "Draft, not sent yet" : <><b>{quoteStands(standsIn(q), today)}</b><span class="muted">{facts.map((f) => ` · ${f}`).join("")}</span></>}</p></div>
        <IconButton icon="more" label={`More for ${q.number}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 230, y: r.bottom + 4 }); }} />
      </header>
      <div ref={acts} class="acts">
        {waits && <Button kind="primary" haspopup="dialog" onClick={() => on.onAnswer(q, "accepted")}>Mark as accepted</Button>}
        {waits && <Button haspopup="dialog" onClick={() => on.onAnswer(q, "declined")}>Mark as declined</Button>}
        {toBill && <Button kind="primary" onClick={() => on.onInvoice(q)}>Make an invoice</Button>}
        <Button kind={draft && !lacks ? "primary" : ""} icon="print" onClick={() => on.onPrint(q, logo)}>Print or save as PDF</Button>
        {draft && <Button onClick={() => on.onStatus(q, "sent")} disabled={!q.client || !q.lines.length}>Mark as sent</Button>}
        {draft && <Button onClick={() => on.onEdit(q)}>Edit</Button>}
      </div>
      {error && <ErrorNote error={error} />}
      {lacks && <p class="lacks" data-flip-key="lacks"><span>{lacks.text}</span> <LinkButton size="inline" onClick={() => (lacks.where === "edit" ? on.onEdit(q) : on.onDetails())}>{lacks.label}</LinkButton></p>}
      {q.invoice && <p class="muted note-line" data-flip-key="invoice">Became invoice <LinkButton size="inline" onClick={() => q.invoice && on.onOpenInvoice(q.invoice.id)}>{q.invoice.number}</LinkButton>{q.invoiceCancelled ? ", which was cancelled. Open it to use it for a new invoice." : ""}</p>}
      {q.invoiceDeleted && <p class="muted note-line" data-flip-key="invoice">{`Invoice ${q.invoiceDeleted}, which was made from it, was deleted.${toBill ? " You can make another." : ""}`}</p>}
      {q.reason && <p class="muted note-line said" data-flip-key="reason">{`They said: ${q.reason}`}</p>}
      {q.corrects && draft && <p class="muted note-line" data-flip-key="corrects">{`It takes the place of ${q.corrects.number} once you mark it as sent.`}</p>}
      <PaperView sheet={sheet} logo={logo} />
      {menu && (
        <Popover label={`More for ${q.number}`} x={menu.x} y={menu.y} width={230} onClose={() => setMenu(null)}>
          <MenuItem icon="copy" onClick={pick(() => on.onCopyText(q))}>Copy as text</MenuItem>
          {!draft && !settled && <MenuItem icon="edit" onClick={pick(() => on.onEdit(q))}>Edit…</MenuItem>}
          {waits && <MenuItem icon="doc" onClick={pick(() => on.onInvoice(q))}>Make an invoice</MenuItem>}
          <MenuItem icon="plus" onClick={pick(() => on.onAgain(q))}>Use for a new quote</MenuItem>
          <MenuSep />
          {!settled && (q.state === "accepted" || q.state === "declined") && <MenuItem icon="edit" onClick={pick(() => on.onAnswer(q, q.state === "declined" ? "declined" : "accepted"))}>Change the answer…</MenuItem>}
          {!settled && (q.state === "accepted" || q.state === "declined") && <MenuItem icon="undo" onClick={pick(() => on.onStatus(q, "sent"))}>No answer after all</MenuItem>}
          {waits && <MenuItem icon="cal" onClick={pick(() => on.onSentDay(q))}>Sent on another day…</MenuItem>}
          {waits && <MenuItem icon="undo" onClick={pick(() => on.onStatus(q, "draft"))}>Not sent after all</MenuItem>}
          <MenuItem icon="trash" danger onClick={pick(() => on.onDelete(q))}>Delete</MenuItem>
        </Popover>
      )}
    </div>
  );
}
