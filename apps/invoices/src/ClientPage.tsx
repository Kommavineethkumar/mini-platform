// The page of one client: what they owe, how they pay, and everything that was written for them. What is shown is worked out by the worker
// (`invoices.client.get.v1`), so the page and the Agent say the same. Their statement is StatementView.tsx.
import { BusyButton, Button, Dialog, EmptyPanel, ErrorNote, Field, IconButton, LinkButton, ListRow, Skeleton, TextArea, useKeepFocus } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { minorOf, type RowOut } from "./answers";
import type { ClientPageOut } from "./clientActions";
import { nameKey } from "./client";
import { shortDay } from "./days";
import { useWork } from "./dialogs";
import { InvoiceList, moveRows } from "./InvoiceList";
import { useShown } from "./motion";
import { api, type Desk, messageOf, w } from "./shared";
import { STEP } from "./useInvoices";
import type { SetupOut } from "./worker";
import { invoicesWord, joined, overdueSum, waitingText } from "./words";

const SHOWN = 6;
/** What was open was their statement. */
export const STATEMENT = "statement";

export interface ClientActs {
  onBack: () => void; onGone: () => void;
  onInvoice: (id: string) => void; onQuote: (id: string) => void; onRepeat: (id: string) => void;
  onPaid: (r: RowOut) => void;
  onNew: (c: ClientPageOut) => void;
  onStatement: () => void;
}

export function ClientPage({ name, land, version, setup, desk, ...on }: ClientActs & { name: string; /** What was open from here: the keyboard goes back to it. */ land?: string; /** Goes up when anything stored changed. */ version: number; setup: SetupOut; desk: Desk }) {
  const [c, setC] = useState<ClientPageOut | null>(null), [error, setError] = useState(""), [tries, setTries] = useState(0), [limit, setLimit] = useState(STEP), [editing, setEditing] = useState(false);
  const box = useRef<HTMLDivElement>(null), title = useRef<HTMLHeadingElement>(null), gone = useRef(on.onGone);
  gone.current = on.onGone;
  useKeepFocus(box);
  useEffect(() => {
    let live = true;
    api.call("invoices.client.get.v1", { client: name, limit }).then((got) => { if (live) { setC(got); setError(""); } })
      .catch((e: unknown) => { if (!live) return; if ((e as { code?: string }).code === "not_found") gone.current(); else setError(messageOf(e)); });
    return () => { live = false; };
  }, [name, version, limit, tries]);
  // The keyboard comes along to the page that opened, and back to the row that was open.
  useEffect(() => {
    if (!c || document.querySelector("[aria-modal=true]")) return;
    const row = land && box.current?.querySelector<HTMLElement>(land === STATEMENT ? ".to-statement" : `li[data-id="${CSS.escape(land)}"] button`);
    if (row) row.focus(); else title.current?.focus({ preventScroll: true });
  }, [!c, name]);
  useShown(box, c ? name : "", true);

  if (!c) return <div class="column">{error ? <EmptyPanel kind="error" title="This client could not be read" body={error} action={{ label: "Try again", onClick: () => setTries((n) => n + 1) }} secondary={{ label: "Back", onClick: on.onBack }} /> : <><Skeleton height={34} /><Skeleton height={48} /><Skeleton height={48} /><LinkButton onClick={on.onBack}>Back</LinkButton></>}</div>;

  const sums = c.owed.map((x) => ({ ...x, total: minorOf(x.total, x.currency), overdue: minorOf(x.overdue, x.currency) })), { late, rest } = overdueSum(sums, w), year = c.today.slice(0, 4);
  const all = (field: "thisYear" | "inAll"): string => joined(c.invoiced.filter((x) => x.count && (field === "inAll" || x.thisYear)).map((x) => w.full(minorOf(x[field], x.currency), x.currency))) || "Nothing";
  const count = c.invoiced.reduce((n, x) => n + x.count, 0), keep = (): void => { api.call("invoices.client.save.v1", { client: c.name, address: c.address }).then(async (r) => { if (r.undo) desk.did({ ...r, undo: r.undo }); else desk.say(r.message); await desk.reload(); }).catch(desk.fail); };
  return <>
    {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape goes back, as the button at the top does */}
    <div ref={box} class="column client-page" onKeyDown={(e) => { if (e.key === "Escape" && !e.defaultPrevented) on.onBack(); }}>
      <header class="page-head">
        <IconButton icon="left" label="Back" onClick={on.onBack} />
        <div class="page-name"><h2 ref={title} tabIndex={-1}>{c.name}</h2><p><b>{waitingText(sums, w)}</b>{late && <span data-late="">{` · ${late}`}</span>}{rest && <span class="muted">{` · ${rest}`}</span>}</p></div>
      </header>
      <div class="acts">
        <Button kind="primary" icon="plus" onClick={() => on.onNew(c)}>New invoice</Button>
        {c.currencies.length > 0 && <Button icon="doc" class="to-statement" onClick={on.onStatement}>Statement</Button>}
        <Button icon="edit" haspopup="dialog" onClick={() => setEditing(true)}>Change details</Button>
      </div>
      {error && <ErrorNote error={error} />}
      <dl class="client-facts">
        {c.pays && <div><dt>Pays</dt><dd>{`${c.pays.words.replace(/\.$/, "")}, from ${c.pays.invoices} paid invoices`}</dd></div>}
        {count > 0 && <div><dt>{`Invoiced in ${year}`}</dt><dd>{all("thisYear")}</dd></div>}
        {count > 0 && <div><dt>Invoiced in all</dt><dd>{`${all("inAll")}, ${invoicesWord(count)}`}</dd></div>}
        {c.address && <div><dt>Address</dt><dd class="client-address">{c.address}</dd></div>}
        {c.taxNumber && <div><dt>{setup.details.taxLabel}</dt><dd>{c.taxNumber}</dd></div>}
        {c.before.length > 0 && <div><dt>Called before</dt><dd>{c.before.join(", ")}</dd></div>}
      </dl>
      {!c.kept && <p class="muted plain">Their details are not kept for the next invoice. <LinkButton size="inline" onClick={keep}>Keep them</LinkButton></p>}
      {c.invoices.length ? <InvoiceList one rows={c.invoices} more={c.more} onOpen={on.onInvoice} onPaid={on.onPaid} onMore={() => setLimit((n) => n + STEP)} />
        : <EmptyPanel size="compact" icon="doc" title="No invoices for them yet" body="Their details are filled in when you write one." />}
      <Part title="Quotes" rows={c.quotes.map((q) => ({ id: q.id, title: q.number, sub: q.stands, money: w.say(minorOf(q.total, q.currency), q.currency) }))} onOpen={on.onQuote} />
      <Part title="Repeating invoices" rows={c.repeats.map((r) => ({ id: r.id, title: r.when, sub: r.state === "ended" ? "Ended" : r.state === "paused" ? "Paused" : r.next ? `Next ${r.next === c.today ? "today" : shortDay(r.next, c.today)}` : "", money: w.say(minorOf(r.total, r.currency), r.currency) }))} onOpen={on.onRepeat} />
    </div>
    {editing && <ClientDialog c={c} taxLabel={setup.details.taxLabel} desk={desk} onClose={() => setEditing(false)} />}
  </>;
}

/** What else there is for them, a few at first. */
function Part({ title, rows, onOpen }: { title: string; rows: { id: string; title: string; sub: string; money: string }[]; onOpen: (id: string) => void }): ComponentChildren {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  return (
    <section class="repeat-part">
      <h3 class="group mini-home-label">{title}</h3>
      {/* biome-ignore lint/a11y/noRedundantRoles: WebKit drops list semantics from a list styled list-style: none */}
      <ul class="card mini-home-list" role="list" onKeyDown={moveRows}>{(all ? rows : rows.slice(0, SHOWN)).map((r) => (
        <li key={r.id} data-id={r.id}><ListRow title={r.title} sub={r.sub} data-col="open" onClick={() => onOpen(r.id)} actions={<span class="money" aria-hidden="true">{r.money}</span>} aria-label={[r.title, r.sub, r.money].filter(Boolean).join(", ")} /></li>
      ))}</ul>
      {!all && rows.length > SHOWN && <Button kind="ghost" onClick={() => setAll(true)}>{`Show more (${rows.length - SHOWN})`}</Button>}
    </section>
  );
}

function ClientDialog({ c: given, taxLabel, desk, onClose }: { c: ClientPageOut; taxLabel: string; desk: Desk; onClose: () => void }) {
  // As they were when the window opened: only what is changed here is saved.
  const [c] = useState(given), [now, setNow] = useState({ name: c.name, address: c.address, taxNumber: c.taxNumber }), { busy, error, run, clear } = useWork();
  const put = (key: keyof typeof now) => (v: string): void => { clear(); setNow((n) => ({ ...n, [key]: v })); }, renames = !!now.name.trim() && nameKey(now.name) !== nameKey(c.name) && c.count > 0;
  const save = (): void => run(async () => {
    const changed = Object.fromEntries(Object.entries(now).filter(([k, v]) => v !== c[k as keyof typeof now]));
    if (!Object.keys(changed).length && c.kept) { onClose(); return; }
    const r = await api.call("invoices.client.save.v1", { client: c.name, ...(c.kept ? {} : { address: now.address }), ...changed });
    onClose();
    if (r.undo) desk.did({ ...r, undo: r.undo }); else desk.say(r.message);
    await desk.reload();
  });
  return (
    <Dialog title="Change details" sub="For the next invoices and quotes. The ones you wrote already stay as they are." width={420} onClose={onClose} typed={[now]}
      footer={<><Button onClick={onClose}>Cancel</Button><BusyButton kind="primary" busy={busy} busyLabel="Saving…" onClick={save}>Save details</BusyButton></>}>
      <form class="fields" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <ErrorNote error={error} />
        <Field label="Name" value={now.name} onInput={put("name")} hint={renames ? `Earlier invoices keep the name ${c.name} and stay on this page.` : undefined} autoFocus />
        <TextArea label="Address" value={now.address} onInput={put("address")} rows={3} />
        <Field label={taxLabel} value={now.taxNumber} onInput={put("taxNumber")} />
        <button type="submit" hidden>Save</button>
      </form>
    </Dialog>
  );
}
