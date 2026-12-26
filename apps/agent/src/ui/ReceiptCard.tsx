// A receipt the agent read, as one card to check before anything is saved (core/receipt.ts). A row for each entry says where it
// goes and what it holds; a value the agent was not sure of stands open under its row with the reason; the rest opens with
// "Change". One press saves the ticked rows (core/receipt-save.ts), and one takes them back.
import { BusyButton, Button, Checkbox, DateField, Field, Icon, LinkButton, Select } from "@mini/kit";
import { localDay } from "@mini/sdk/days";
import { useEffect, useRef, useState } from "preact/hooks";
import { mineKey } from "@mini/sdk/linked";
import { RECEIPT_APPS, type FieldValue, type ReceiptApp, type ReceiptReview, type ReceiptRow, type SavedEntry } from "../core/receipt";
import { rowProblems } from "../core/receipt-save";
import { openView, useCtl } from "./common";
import type { Controller } from "./controller";

type Kind = "text" | "money" | "day" | "count" | "rhythm" | "category";
interface FieldDef { key: string; label: string; kind: Kind; /** Shown under "Change" even when the receipt did not say it. */ always?: boolean }
const FIELDS: Record<ReceiptApp, readonly FieldDef[]> = {
  spending: [{ key: "what", label: "What it was", kind: "text", always: true }, { key: "amount", label: "Amount", kind: "money", always: true }, { key: "date", label: "Day", kind: "day", always: true }, { key: "category", label: "Category", kind: "category", always: true }],
  belongings: [
    { key: "name", label: "Name", kind: "text", always: true }, { key: "price", label: "Price", kind: "money", always: true }, { key: "bought", label: "Bought on", kind: "day", always: true },
    { key: "warrantyMonths", label: "Warranty, in months", kind: "count", always: true }, { key: "returnDays", label: "Days to return it", kind: "count" },
    { key: "from", label: "Shop", kind: "text" }, { key: "maker", label: "Maker", kind: "text" }, { key: "model", label: "Model", kind: "text" }, { key: "serial", label: "Serial number", kind: "text" },
  ],
  bills: [{ key: "name", label: "Name", kind: "text", always: true }, { key: "amount", label: "Amount", kind: "money", always: true }, { key: "howOften", label: "How often", kind: "rhythm", always: true }, { key: "next", label: "Next payment", kind: "day", always: true }],
};
const NUMBERS = new Set<Kind>(["money", "count"]);
const RHYTHMS: Record<string, string> = { "1 week": "Every week", "2 weeks": "Every 2 weeks", "1 month": "Every month", "3 months": "Every 3 months", "6 months": "Every 6 months", "1 year": "Every year" };
const rhythmWords = (v: string) => RHYTHMS[v] ?? `Every ${v}`;

const dayWords = (day: string): string => { const d = new Date(`${day}T12:00:00`); return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }); };
function moneyWords(n: number, code: string | undefined): string {
  try { return new Intl.NumberFormat(undefined, code ? { style: "currency", currency: code } : { minimumFractionDigits: 2 }).format(n); } catch { return `${n}${code ? ` ${code}` : ""}`; }
}
/** What a person typed as an amount: "1 299,50" and "1,299.50" are the same. Undefined when it is no number. */
export function readNumber(text: string): number | undefined {
  const t = text.replace(/[\s'’]/g, "").replace(/^[^\d.,-]+|[^\d.,]+$/g, "");
  const cut = Math.max(t.lastIndexOf(","), t.lastIndexOf("."));
  const plain = cut < 0 ? t : /^[\d.,]+$/.test(t) && t.length - cut - 1 === 3 && !/^0/.test(t) ? t.replace(/[.,]/g, "") : `${t.slice(0, cut).replace(/[.,]/g, "")}.${t.slice(cut + 1)}`;
  const n = plain === "" ? NaN : Number(plain);
  return Number.isFinite(n) ? n : undefined;
}

type Draft = Record<string, string>;
const draftOf = (row: ReceiptRow): Draft => Object.fromEntries(FIELDS[row.app].map((d) => [d.key, row.fields[d.key] === undefined ? "" : String(row.fields[d.key])]));
/** The row as it stands on the card. An emptied field is left out; a number that cannot be read stops the save. */
function fieldsOf(row: ReceiptRow, draft: Draft): Record<string, FieldValue> {
  const out: Record<string, FieldValue> = row.fields.moneyBack === true ? { moneyBack: true } : {};
  for (const d of FIELDS[row.app]) {
    const t = (draft[d.key] ?? "").trim();
    if (t) out[d.key] = NUMBERS.has(d.kind) ? readNumber(t) ?? NaN : t;
  }
  return out;
}

/** What a row holds, in a line under its name: "Spending · €249.00 · Home · 12 Dec 2026". */
export function rowLine(row: Pick<ReceiptRow, "app" | "fields">, review: Pick<ReceiptReview, "currency">): string {
  const f = row.fields, code = review.currency[row.app], money = (v: FieldValue | undefined) => (typeof v === "number" && Number.isFinite(v) ? moneyWords(v, code) : "");
  const months = Number(f.warrantyMonths);
  const warranty = months > 0 ? `${months % 12 ? `${months}-month` : `${months / 12}-year`} warranty` : "";
  const parts = row.app === "spending" ? [money(f.amount) && `${money(f.amount)}${f.moneyBack ? " back" : ""}`, String(f.category ?? ""), dayWords(String(f.date ?? ""))]
    : row.app === "belongings" ? [money(f.price), warranty]
    : [money(f.amount), rhythmWords(String(f.howOften ?? "")).toLowerCase(), f.next ? `next ${dayWords(String(f.next))}` : ""];
  return [RECEIPT_APPS[row.app].name, ...parts].filter(Boolean).join(" · ");
}
/** The field a row keeps the receipt's day in. A bill has its next payment instead. */
const DAY_IN: Partial<Record<ReceiptApp, string>> = { spending: "date", belongings: "bought" };
const entriesWord = (n: number) => (n === 1 ? "1 entry" : `${n} entries`);

function Input({ def, review, row, value, note, problem, set }: { def: FieldDef; review: ReceiptReview; row: ReceiptRow; value: string; note?: string; problem?: string; set: (v: string) => void }) {
  const code = review.currency[row.app], hint = note ? <span class="receipt-doubt"><Icon name="warn" size={12} />{note}</span> : undefined;
  if (def.kind === "category" || def.kind === "rhythm") {
    const list = def.kind === "rhythm" ? [...new Set([...Object.keys(RHYTHMS), ...(value ? [value] : [])])].map((v) => ({ value: v, label: rhythmWords(v) })) : [{ value: "", label: "Let Spending choose" }, ...(review.categories ?? []).map((v) => ({ value: v, label: v }))];
    return <Select label={def.label} value={value} options={list} onChange={set} hint={hint} />;
  }
  const own = { label: def.kind === "money" && code ? `${def.label} (${code})` : def.label, value, onInput: set, ...(problem ? { error: problem } : {}), ...(hint ? { hint } : {}) };
  return def.kind === "day" ? <DateField {...own} /> : <Field {...own} />;
}

/** The one thing that was saved in the app, or the app when there are several. */
function openSaved(c: Controller, app: ReceiptApp, saved: readonly SavedEntry[]): void {
  const mine = saved.filter((s) => s.app === app), id = mine.length === 1 ? mine[0]?.id : undefined;
  if (!id || !c.mini.shared?.openItem({ app: RECEIPT_APPS[app].app, key: mineKey(id) })) openView(c, { app: RECEIPT_APPS[app].app, view: "main" });
}

function Row({ row, review, draft, on, saved, why, busy, tried, setDraft, setOn }: { row: ReceiptRow; review: ReceiptReview; draft: Draft; on: boolean; saved?: SavedEntry; why?: string; busy: boolean; tried: boolean; setDraft: (d: Draft) => void; setOn: (v: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const fields = fieldsOf(row, draft), problems = tried && on ? rowProblems({ app: row.app, fields }) : {};
  const name = String(fields.what ?? fields.name ?? "").trim() || "No name";
  if (saved) return <li class="receipt-row"><div class="receipt-saved"><Icon name="check" size={14} /><span>{name}<span class="sub">{rowLine({ app: row.app, fields }, review)}</span></span></div></li>;
  const doubts = row.doubts ?? {}, defs = FIELDS[row.app].filter((d) => (open ? d.always || d.key in doubts || row.fields[d.key] !== undefined : on && (d.key in doubts || d.key in problems)));
  return (
    <li class="receipt-row">
      <div class="receipt-head">
        <Checkbox checked={on} disabled={busy} onChange={setOn} label={name} sub={rowLine({ app: row.app, fields }, review)} />
        <LinkButton size="sm" expanded={open} disabled={busy} label={open ? `Close ${name}` : `Change ${name}`} onClick={() => setOpen(!open)}>{open ? "Close" : "Change"}</LinkButton>
      </div>
      {row.there && <p class="receipt-doubt"><Icon name="warn" size={12} />{`Already in ${RECEIPT_APPS[row.app].name}: ${row.there.replace(/\d{4}-\d\d-\d\d/g, dayWords)}. Tick it to add it again.`}</p>}
      {defs.length > 0 && (
        <fieldset class="receipt-fields" disabled={busy} aria-label={name}>
          {defs.map((d) => <Input key={d.key} def={d} review={review} row={row} value={draft[d.key] ?? ""} note={doubts[d.key]} problem={problems[d.key]} set={(v) => setDraft({ ...draft, [d.key]: v })} />)}
        </fieldset>
      )}
      {why && <div class="ask-error" role="alert">{why}</div>}
    </li>
  );
}

/** What is on a card and not saved, kept while the chat redraws or another chat is open. */
const drafts = new Map<string, { rows: Record<string, Draft>; on: Record<string, boolean> }>();

export function ReceiptCard({ review, c }: { review: ReceiptReview; c: Controller }) {
  useCtl(c);
  const start = () => drafts.get(review.id) ?? { rows: Object.fromEntries(review.rows.map((r) => [r.id, draftOf(r)])), on: Object.fromEntries(review.rows.map((r) => [r.id, r.on])) };
  const [state, setState] = useState(start);
  const [saved, setSaved] = useState<SavedEntry[]>();
  const [why, setWhy] = useState<Record<string, string>>({});
  const [elsewhere, setElsewhere] = useState<number>();
  const [busy, setBusy] = useState<"save" | "undo">();
  const [tried, setTried] = useState(false);
  const [said, setSaid] = useState("");
  const working = useRef(false), root = useRef<HTMLElement>(null);
  // The card is drawn once it is known what was saved from it: a button that is wrong for a moment could be pressed.
  useEffect(() => {
    let live = true;
    c.receipts.state(review).then((s) => { if (live) setSaved(s.saved); }, () => { if (live) setSaved([]); });
    return () => { live = false; };
  }, [c, review.id]);
  const put = (next: typeof state) => { drafts.set(review.id, next); setState(next); };
  if (!saved) return null;

  const left = review.rows.filter((r) => !saved.some((s) => s.row === r.id)), picked = left.filter((r) => state.on[r.id]);
  const act = async (kind: "save" | "undo", work: () => Promise<{ saved: SavedEntry[]; failed: { row: string; why: string }[]; elsewhere?: number }>, done: (n: number) => string) => {
    if (working.current) return;
    working.current = true;
    setBusy(kind);
    try {
      const r = await work();
      setSaved(r.saved);
      setWhy(Object.fromEntries(r.failed.map((f) => [f.row, f.why])));
      setElsewhere(r.elsewhere);
      setSaid(r.elsewhere !== undefined ? "Nothing was saved. This receipt is in already." : r.failed.length ? `${entriesWord(r.failed.length)} did not go through.` : done(r.saved.length));
    } catch {
      setSaid("That did not work. Try again.");
    } finally {
      working.current = false;
      setBusy(undefined);
    }
  };
  const save = (again = false) => {
    const rows = picked.map((r) => ({ id: r.id, app: r.app, fields: fieldsOf(r, state.rows[r.id] ?? {}) }));
    setTried(true);
    if (rows.some((r) => Object.keys(rowProblems(r)).length)) {
      requestAnimationFrame(() => root.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    void act("save", () => c.receipts.save(review, rows, again || review.savedBefore !== undefined), (n) => `Saved ${entriesWord(n)}.`);
  };
  const undo = () => void act("undo", () => c.receipts.undo(review), () => "Taken back.");
  const dated = left.filter((r) => DAY_IN[r.app]), day = dated[0] && state.rows[dated[0].id]?.[DAY_IN[dated[0].app]!];
  const setDay = (v: string) => put({ ...state, rows: { ...state.rows, ...Object.fromEntries(dated.map((r) => [r.id, { ...(state.rows[r.id] ?? draftOf(r)), [DAY_IN[r.app]!]: v }])) } });
  const title = review.shop ? `Receipt from ${review.shop}` : "Receipt";
  const apps = [...new Set(saved.map((s) => s.app))];
  const known = review.savedBefore ?? elsewhere;
  return (
    <section ref={root} class="req ask-card receipt-card" aria-label={title} {...(saved.length && !left.length ? { "data-closed": "" } : {})}>
      <div class="receipt-body">
        <div>
          <h3 class="q">{title}</h3>
          <div class="sub">{saved.length ? `Saved ${entriesWord(saved.length)}.` : known !== undefined ? `You saved this receipt on ${dayWords(localDay(known))}. Tick what you want to add again.` : "Check it, then save. Nothing is saved yet."}</div>
        </div>
        {review.dateDoubt && dated.some((r) => !saved.length || state.on[r.id]) && <div class="receipt-fields receipt-day"><DateField label="Day on the receipt" value={day ?? ""} onInput={setDay} disabled={!!busy} hint={<span class="receipt-doubt"><Icon name="warn" size={12} />{review.dateDoubt}</span>} /></div>}
        {review.rows.length > 0 && <ul class="receipt-rows">
          {review.rows.map((r) => <Row key={r.id} row={r} review={review} draft={state.rows[r.id] ?? draftOf(r)} on={!!state.on[r.id]} saved={saved.find((s) => s.row === r.id)} why={why[r.id]} busy={!!busy} tried={tried}
            setDraft={(d) => put({ ...state, rows: { ...state.rows, [r.id]: d } })} setOn={(v) => put({ ...state, on: { ...state.on, [r.id]: v } })} />)}
        </ul>}
        {!!review.missing?.length && <div class="sub">{`Get ${review.missing.map((a) => RECEIPT_APPS[a].name).join(" and ")} from the Library to keep the rest of it.`}</div>}
        <div class="ask-acts">
          {left.length > 0 && (picked.length > 0 || !saved.length) && <BusyButton size="sm" kind="primary" busy={busy === "save"} disabled={!picked.length || !!busy} onClick={() => save(elsewhere !== undefined)}>{picked.length ? `Save ${entriesWord(picked.length)}` : "Save"}</BusyButton>}
          {saved.length > 0 && <Button size="sm" kind="ghost" icon="undo" disabled={!!busy} onClick={undo}>Undo</Button>}
          {apps.map((a) => <Button key={a} size="sm" kind="ghost" onClick={() => openSaved(c, a, saved)}>{`Open ${RECEIPT_APPS[a].name}`}</Button>)}
        </div>
        <div class="sr-only" role="status" aria-live="polite">{said}</div>
      </div>
    </section>
  );
}
