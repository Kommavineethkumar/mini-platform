// One invoice: where it stands, the one thing to do next, the paper itself, and what was paid on it.
import { mini } from "@mini/sdk";
import { mineKey } from "@mini/sdk/linked";
import { Button, ErrorNote, IconButton, LinkButton, MenuItem, MenuSep, Popover, Skeleton, useKeepFocus } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type InvoiceOut, minorOf, rowIn, sheetIn } from "./answers";
import { dayOf, longDay, shortDay } from "./days";
import { isOpen } from "./invoice";
import { PaperView } from "./PaperView";
import { api, messageOf, w } from "./shared";
import { partText, whenText } from "./words";

export interface PageActs {
  onBack: () => void;
  onPrint: (o: InvoiceOut, logo: string | null) => void;
  onCopyText: (o: InvoiceOut) => void;
  onSent: (o: InvoiceOut, sent: boolean) => void;
  onPaid: (o: InvoiceOut) => void;
  onUnpay: (o: InvoiceOut, payment: string) => void;
  onEdit: (o: InvoiceOut) => void;
  onAgain: (o: InvoiceOut, corrected: boolean) => void;
  onCancel: (o: InvoiceOut) => void;
  onDelete: (o: InvoiceOut) => void;
  onDetails: () => void;
  onRemind: (o: InvoiceOut) => void;
  onSchedule: (o: InvoiceOut) => void;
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

export function InvoicePage({ id, version, onGone, ...on }: PageActs & { id: string; version: number; onGone: () => void }) {
  const [o, setO] = useState<InvoiceOut | null>(null), [logo, setLogo] = useState<string | null>(null), [error, setError] = useState("");
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), gone = useRef(onGone);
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
  }, [id, version]);
  // The keyboard comes along to the page that opened.
  const there = o?.id === id;
  useEffect(() => { if (there && !document.querySelector("[aria-modal=true]")) title.current?.focus({ preventScroll: true }); }, [there]);
  const number = there ? o.number : "";
  useEffect(() => { mini.shared?.linkable?.(number ? { key: mineKey(id), title: number } : null); return () => mini.shared?.linkable?.(null); }, [id, number]);
  const sheet = useMemo(() => o && sheetIn(o), [o]);

  // Ctrl or Cmd+P prints the invoice, not the app around it.
  const now = useRef<() => void>(() => {});
  now.current = () => { if (o) on.onPrint(o, logo); };
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== "p") return;
      e.preventDefault();
      if (!e.repeat && !document.querySelector('[role="dialog"]')) now.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  if (!o || !sheet || !there) {
    return <div class="column paper-column">{error ? <ErrorNote error={error} /> : <><Skeleton height={34} /><Skeleton height={320} /></>}<LinkButton onClick={on.onBack}>All invoices</LinkButton></div>;
  }
  const today = dayOf(new Date()), row = rowIn(o), open = isOpen(o.state), draft = o.state === "draft", lacks = missing(o), over = o.state === "cancelled" || o.state === "replaced";
  const pick = (run: () => void) => (): void => { setMenu(null); run(); };
  const left = `${w.full(minorOf(o.left, o.currency), o.currency)} to be paid`;
  const line = draft ? "Draft, not sent yet" : <><b>{open ? `${left} · ` : ""}<span data-late={o.state === "overdue" ? "" : undefined}>{whenText(row, today)}</span></b><span class="muted">{[partText(row, today, w), o.sentOn && open ? `sent ${shortDay(o.sentOn, today)}` : ""].filter(Boolean).map((x) => ` · ${x}`).join("")}</span></>;
  const print = <Button kind={draft && !lacks ? "primary" : ""} icon="print" onClick={() => on.onPrint(o, logo)}>Print or save as PDF</Button>;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back, as the button at the top does
    <div ref={box} class="column paper-column" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented && !menu) on.onBack(); }}>
      <header class="page-head">
        <IconButton icon="left" label="All invoices" onClick={on.onBack} />
        <div class="page-name"><h2 ref={title} tabIndex={-1}>{o.number}{o.client && <span class="muted"> {o.client}</span>}</h2><p>{line}</p></div>
        <IconButton icon="more" label={`More for ${o.number}`} haspopup="menu" expanded={!!menu} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setMenu({ x: r.right - 230, y: r.bottom + 4 }); }} />
      </header>
      <div class="acts">
        {open && <Button kind="primary" haspopup="dialog" onClick={() => on.onPaid(o)}>Mark as paid</Button>}
        {o.state === "overdue" && <Button icon="copy" onClick={() => on.onRemind(o)}>Copy a reminder</Button>}
        {print}
        {draft && <Button onClick={() => on.onSent(o, true)} disabled={!o.client || !o.lines.length}>Mark as sent</Button>}
        {draft && <Button onClick={() => on.onEdit(o)}>Edit</Button>}
      </div>
      {error && <ErrorNote error={error} />}
      {lacks && <p class="lacks"><span>{lacks.text}</span> <LinkButton size="inline" onClick={() => (lacks.where === "edit" ? on.onEdit(o) : on.onDetails())}>{lacks.label}</LinkButton></p>}
      {o.corrects && draft && <p class="muted note-line">{`It takes the place of ${o.corrects.number} once you mark it as sent.`}</p>}
      <PaperView sheet={sheet} logo={logo} />
      {o.payments.length > 0 && (
        <section class="payments">
          <h3 class="group mini-home-label">Payments</h3>
          {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
          <ul class="card mini-home-list" role="list">{o.payments.map((p) => {
            const sum = w.full(minorOf(p.amount, o.currency), o.currency);
            return <li key={p.id}><span class="grow">{longDay(p.date)}</span><span class="money">{sum}</span>{!over && <IconButton icon="trash" label={`Remove ${sum} of ${longDay(p.date)}`} onClick={() => on.onUnpay(o, p.id)} />}</li>;
          })}</ul>
        </section>
      )}
      {menu && (
        <Popover label={`More for ${o.number}`} x={menu.x} y={menu.y} width={230} onClose={() => setMenu(null)}>
          <MenuItem icon="copy" onClick={pick(() => on.onCopyText(o))}>Copy as text</MenuItem>
          {!draft && !over && <MenuItem icon="edit" onClick={pick(() => on.onEdit(o))}>Edit…</MenuItem>}
          {open && o.due >= today && <MenuItem icon="cal" onClick={pick(() => on.onSchedule(o))}>Put the due day in Schedule</MenuItem>}
          <MenuItem icon="plus" onClick={pick(() => on.onAgain(o, false))}>Use for a new invoice</MenuItem>
          <MenuSep />
          {!draft && !over && !o.payments.length && <MenuItem icon="undo" onClick={pick(() => on.onSent(o, false))}>Not sent after all</MenuItem>}
          {!draft && !over && <MenuItem icon="x" onClick={pick(() => on.onCancel(o))}>Cancel this invoice</MenuItem>}
          <MenuItem icon="trash" danger onClick={pick(() => on.onDelete(o))}>Delete</MenuItem>
        </Popover>
      )}
    </div>
  );
}
