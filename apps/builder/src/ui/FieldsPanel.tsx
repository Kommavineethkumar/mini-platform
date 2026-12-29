// Fields (docs/design/builder-fields.md): the panel beside the live app that says what the app keeps and changes it by hand. Every
// change shows on the app at once; Keep makes all of them one step in the chat, Cancel puts the app back. Where the app draws its
// fields in a way of its own, the same change is written in the chat box for the model instead.
import { Button, IconButton, Segmented, Toggle, useListMotion, useMakesRoom } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { lossesBetween } from "../core/app/keeps";
import { applyFields, fieldsAsk, fieldsChanged, fieldsModelAsk, onlyDeclared, readFields, type TableRows, takenIn } from "../core/fieldsEdit";
import { type FieldRow, rowProblem } from "../core/fieldRows";
import { examplesIn, examplesOf, workExample } from "../core/workExample";
import { FieldRows } from "./FieldRows";
import { LossNote } from "./LossNote";
import { usePanelLeaves } from "./motion";
import "./FieldsPanel.css";

/** What the stage needs for the panel: absent for an app it can do nothing for. */
export interface StageFields {
  /** The app's page as it is kept. */
  html: string;
  /** The pages of its earlier versions, so a new field never takes the name of one that held something else. */
  pages: () => readonly string[];
  /** The page of the version people have, when it is published. */
  live?: string;
  /** Opens the panel, at a list when one is named. A new `key` asks again. */
  open?: { key: number; table?: string };
  onKeep: (html: string, ask: string) => Promise<void>;
  /** Writes the change in the chat box. */
  onAsk: (ask: string) => void;
  busy?: boolean;
}

const WAIT_MS = 250;
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function FieldsPanel({ fields, table, nudge, show, dirty, onKeep, onClose, sample }: {
  fields: StageFields;
  /** The list to start with. */
  table?: string;
  /** Counts the times the person tried to go on with changes that are not kept. */
  nudge: number;
  /** Shows a page on the live app; null shows the kept one. */
  show: (html: string | null) => void;
  /** Told whether there is something to keep. */
  dirty: (is: boolean) => void;
  onKeep: (html: string, ask: string) => void;
  onClose: () => void;
  /** The records in the preview, as its storage has them: a worked-out field is tried on one. */
  sample?: Record<string, unknown>;
}) {
  const { html } = fields;
  const was = useMemo(() => readFields(html), [html]);
  const [tables, setTables] = useState<readonly TableRows[]>(was?.tables ?? []);
  const [at, setAt] = useState(table && was?.tables.some((t) => t.name === table) ? table : was?.tables[0]?.name ?? "");
  const [tried, setTried] = useState(false);
  const taken = useMemo(() => takenIn(fields.pages()), [html]);
  // A step kept elsewhere, or undone, is what the panel starts from again.
  const first = useRef(html);
  useEffect(() => { if (first.current === html) return; first.current = html; setTables(was?.tables ?? []); setTried(false); }, [html]);
  const from = was?.tables ?? [];
  // What other apps can use, and what happens by itself, is changed here in any app, whoever drew its fields.
  const byHand = was?.byHand === true || onlyDeclared(from, tables);
  const changed = useMemo(() => fieldsChanged(from, tables), [from, tables]);
  const got = useMemo(() => (byHand && changed ? applyFields(html, tables, taken) : null), [byHand, changed, html, tables, taken]);
  const page = got && "html" in got ? got.html : null;
  const bad = tables.find((t) => t.rows.some((r) => rowProblem(r, t.rows)));
  useEffect(() => { dirty(changed); }, [changed]);
  // The last state that works stays on the app while a name is half typed.
  useEffect(() => {
    if (!changed) { show(null); return; }
    if (page === null) return;
    const t = setTimeout(() => show(page), WAIT_MS);
    return () => clearTimeout(t);
  }, [page, changed]);
  const root = useRef<HTMLElement>(null), leaves = usePanelLeaves(root);
  useEffect(() => { root.current?.focus({ preventScroll: true }); }, []);

  const now = tables.find((t) => t.name === at) ?? tables[0];
  const records = useMemo(() => (now ? [...examplesOf(sample, now.name), ...examplesIn(html, now.name)] : []), [sample, html, now?.name]);
  if (!was || !now) return null;
  const old = from.find((t) => t.name === now.name);
  const put = (rows: readonly FieldRow[]) => setTables(tables.map((t) => {
    if (t !== now) return t;
    // What was there before is only put aside; a line added a moment ago is gone.
    const gone = t.rows.filter((r) => !rows.some((x) => x.id === r.id) && [...(old?.rows ?? []), ...(old?.hidden ?? [])].some((x) => x.id === r.id));
    return { ...t, rows, hidden: [...t.hidden, ...gone] };
  }));
  const again = (r: FieldRow) => setTables(tables.map((t) => (t === now ? { ...t, rows: [...t.rows, old?.rows.find((x) => x.id === r.id) ?? r], hidden: t.hidden.filter((x) => x !== r) } : t)));
  const keep = () => {
    if (bad || (got && "problem" in got)) { setTried(true); if (bad) setAt(bad.name); return; }
    if (!byHand) fields.onAsk(fieldsModelAsk(from, tables));
    else if (page !== null) onKeep(page, fieldsAsk(from, tables));
    onClose();
  };
  const cancel = () => { show(null); onClose(); };
  const shown = (page !== null ? readFields(page) : was)?.tables.find((t) => t.name === now.name);
  const offer = now.offer, says = shown?.offer?.says ?? offer?.says ?? "";
  const losses = fields.live && page !== null ? lossesBetween(fields.live, page) : [];
  const note = (r: FieldRow): string | undefined => {
    const b = old?.rows.find((x) => x.id === r.id) ?? old?.hidden.find((x) => x.id === r.id);
    if (!b) return undefined;
    if (b.label.trim() !== r.label.trim()) return `Was ${b.label}. What people put in stays.`;
    const word = r.options?.map((o) => [b.options?.find((x) => x.id === o.id)?.word, o.word.trim()] as const).find(([a, c]) => a && c && a !== c);
    return word ? `${word[0]} becomes ${word[1]}, also in what people put in.` : undefined;
  };
  return (
    <aside ref={leaves} class="bd-fields" aria-labelledby="bd-fields-h" tabIndex={-1}
      onKeyDown={(e) => { if (e.key === "Escape" && !changed && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div class="bd-fields-head">
        <h2 id="bd-fields-h">Fields</h2>
        {!changed && <IconButton icon="x" size={14} label="Close" onClick={onClose} />}
      </div>
      <div class="bd-fields-body">
        {tables.length > 1 && (tables.length <= 3
          ? <Segmented label="List" value={now.name} onChange={setAt} items={tables.map((t) => ({ value: t.name, label: capital(t.many) }))} />
          : <select class="inp" aria-label="List" value={now.name} onChange={(e) => setAt(e.currentTarget.value)}>{tables.map((t) => <option key={t.name} value={t.name} selected={t === now}>{capital(t.many)}</option>)}</select>)}
        <FieldRows key={now.name} rows={now.rows} onChange={put} label={`What is kept of each ${now.one}`} strict={tried} note={note} records worked={(r) => workExample(r, now.rows, records)}
          removeWord={(r) => (old?.rows.some((x) => x.id === r.id) ? "Hide" : "Remove")} max={30 - now.hidden.length} />
        <Hidden key={`${now.name}-hidden`} rows={now.hidden} onAgain={again} />
        <Acts key={`${now.name}-acts`} acts={(now.acts ?? []).map((a) => shown?.acts?.find((x) => x.id === a.id) ?? a)}
          onRemove={(id) => setTables(tables.map((t) => (t === now ? { ...t, acts: t.acts?.filter((a) => a.id !== id) } : t)))} />
        {offer && (
          <div class="bd-fields-offer">
            <span><span aria-hidden="true">Your other apps can use these</span><span class="muted">{offer.on ? `${says} Mini asks you about each app first.` : `Only this app has its ${now.many}.`}</span></span>
            <Toggle on={offer.on} label={`Your other apps can use its ${now.many}`} onChange={(on) => setTables(tables.map((t) => (t === now ? { ...t, offer: { ...offer, on } } : t)))} />
          </div>
        )}
        {losses.length > 0 && <LossNote losses={losses} />}
        {got && "problem" in got && !bad && <p class="bd-row-wrong" role="alert">{got.problem}</p>}
      </div>
      <div class="bd-fields-foot">
        <p class="muted" role="status">
          {fields.busy ? "Keep waits until the change that is running is done."
            : nudge > 0 && changed ? "Keep your changes, or cancel them, first."
              : byHand ? "" : "Builder writes this in the chat. You read it and send it."}
        </p>
        <Button size="sm" onClick={cancel}>Cancel</Button>
        <Button size="sm" kind="primary" disabled={!changed || fields.busy} onClick={keep}>{byHand ? "Keep" : "Write it"}</Button>
      </div>
    </aside>
  );
}

/** The fields put aside: a field that is hidden goes there and one shown again comes back, and what stands around makes room. */
function Hidden({ rows, onAgain }: { rows: readonly FieldRow[]; onAgain: (r: FieldRow) => void }) {
  const box = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  useMakesRoom(box, rows.length ? "hidden" : "");
  useListMotion(list, rows.map((r) => r.id));
  return (
    <div ref={box} class="bd-fields-aside">
      {rows.length > 0 && (
        <div class="bd-fields-hidden">
          <h3>Hidden</h3>
          <p class="muted">What people put in is kept.</p>
          <ul ref={list}>{rows.map((r) => <li key={r.id} data-flip-key={r.id}><span class="ell">{r.label}</span><Button size="sm" kind="ghost" label={`Show ${r.label} again`} onClick={() => onAgain(r)}>Show again</Button></li>)}</ul>
        </div>
      )}
    </div>
  );
}

/** What a record of the list does by itself when it reaches a stage, each with what takes it away. Another one is asked for in the chat. */
function Acts({ acts, onRemove }: { acts: NonNullable<TableRows["acts"]>; onRemove: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null), next = useRef<number | null>(null);
  useMakesRoom(box, acts.length ? "acts" : "");
  useListMotion(list, acts.map((a) => a.id));
  useEffect(() => {
    if (next.current === null) return;
    const left = [...(list.current?.querySelectorAll<HTMLElement>("button") ?? [])];
    // The last one took the list with it: the keyboard stays in the panel.
    (left[Math.min(next.current, left.length - 1)] ?? box.current?.closest<HTMLElement>(".bd-fields"))?.focus();
    next.current = null;
  }, [acts.length]);
  return (
    <div ref={box} class="bd-fields-aside">
      {acts.length > 0 && (
        <div class="bd-fields-hidden bd-fields-acts">
          <h3>What happens by itself</h3>
          <p class="muted">For another one, ask in the chat.</p>
          <ul ref={list}>{acts.map((a, i) => (
            <li key={a.id} data-flip-key={a.id}>
              <span><span>{a.when}</span>{a.sets.map((s) => <span key={s} class="muted">{s}</span>)}</span>
              <Button size="sm" kind="ghost" label={`Remove: ${a.when}`} onClick={() => { next.current = i; onRemove(a.id); }}>Remove</Button>
            </li>
          ))}</ul>
        </div>
      )}
    </div>
  );
}
