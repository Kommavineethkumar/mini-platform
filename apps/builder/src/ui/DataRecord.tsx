// The page of one record in Saved data, beside the table (ui/DataView.tsx): every field in a form, what links here, and Delete.
// A form keeps the record as it was when it opened: only what the person changed is written (core/savedData.ts `fitMoves`).
import { Button, Icon, IconButton } from "@mini/kit";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { AppRecord, TableField, TableSpec } from "../core/app/records";
import { type Bulk, count, label, linkedTo, nameOf, type Rows, titled, tools } from "../core/savedData";
import { FieldBox, givenOf, type Named, type Typed, typedOf, Value } from "./DataCell";
import { fieldsOf } from "./DataGrid";

const WHEN = { dateStyle: "medium", timeStyle: "short" } as const;

export function DataRecord({ t, tables, rows, bulk, named, record, onSave, onDelete, onOpen, onClose, step, locked, why }: {
  t: TableSpec; tables: readonly TableSpec[]; rows: Rows; bulk: Bulk; named: Named;
  /** Null: a new one. */
  record: AppRecord | null;
  /** Saves the fields given over `from`. Answers with what is wrong, or "". */
  onSave: (from: AppRecord | null, given: Record<string, unknown>) => Promise<string>;
  onDelete: (id: string) => void;
  onOpen: (table: string, id: string) => void;
  onClose: () => void;
  /** To the one before or after it in the table. */
  step?: { back?: () => void; on?: () => void };
  locked?: boolean;
  why?: string;
}) {
  const [opened, setOpened] = useState(record);
  const start = (r: AppRecord | null) => Object.fromEntries(t.fields.map((f) => [f.name, typedOf(f, r ? r[f.name] : tools.empty(f))] as const));
  const [typed, setTyped] = useState<Record<string, Typed>>(() => start(record));
  const [wrong, setWrong] = useState("");
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const root = useRef<HTMLElement>(null);
  const was = useMemo(() => start(opened), [opened]);
  const changed = t.fields.filter((f) => !f.works && f.type !== "file" && typed[f.name] !== was[f.name]);
  const dirty = changed.length > 0;
  // While nothing is typed, the page follows the record: the app, the Agent or Undo may change it. What is typed is never taken away.
  useEffect(() => { if (!dirty && record && record !== opened) { setOpened(record); setTyped(start(record)); } }, [record, dirty]);
  useLayoutEffect(() => { if (!record) root.current?.querySelector<HTMLElement>(".bd-dv-form input:not([type=checkbox]), .bd-dv-form textarea, .bd-dv-form select")?.focus({ preventScroll: true }); }, []);
  const away = (go: () => void) => { if (dirty) setLeaving(() => go); else go(); };
  const save = async (another = false) => {
    if (busy) return;
    setBusy(true);
    setWrong("");
    const said = await onSave(opened, Object.fromEntries((opened ? changed : t.fields.filter((f) => !f.works && f.type !== "file")).map((f) => [f.name, givenOf(f, typed[f.name] ?? "")])));
    setBusy(false);
    setWrong(said);
    if (said) return;
    if (another) { setTyped(start(null)); root.current?.querySelector<HTMLElement>(".bd-dv-form input:not([type=checkbox])")?.focus(); }
    else onClose();
  };
  const links = opened ? linkedTo(tables, t, opened.id, rows) : [];
  // The field the message is about, when it names one: the words go under it.
  const about = wrong ? [...t.fields].sort((a, b) => tools.say(b).length - tools.say(a).length).find((f) => new RegExp(`\\bthe ${tools.say(f).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(wrong)) : undefined;
  const shown = (f: TableField) => f.works || f.type === "file" || locked;
  return (
    <aside ref={root} class="bd-dv-record" aria-label={opened ? nameOf(t, opened) : `New ${t.one}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !e.defaultPrevented) { e.preventDefault(); e.stopPropagation(); away(onClose); }
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && (dirty || !opened)) { e.preventDefault(); void save(); }
      }}>
      <header class="bd-dv-record-head">
        <div><h3 class="ell">{opened ? nameOf(t, opened) : `New ${t.one}`}</h3>{opened && <span class="muted small">{titled(t.one)}</span>}</div>
        {opened && <IconButton icon="up" label={`The ${t.one} before`} size={14} disabled={!step?.back} onClick={() => step?.back && away(step.back)} />}
        {opened && <IconButton icon="down" label={`The next ${t.one}`} size={14} disabled={!step?.on} onClick={() => step?.on && away(step.on)} />}
        <IconButton icon="x" label="Close" size={14} onClick={() => away(onClose)} />
      </header>
      <div class="bd-dv-form">
        {why && <p class="bd-dv-why">{why}</p>}
        {fieldsOf(t).map((f) => (shown(f)
          ? (opened || !f.works) && !(f.type === "file" && !opened) && <div key={f.name} class="bd-dv-shown"><span class="lbl">{label(f)}</span><div>{opened && <Value t={t} f={f} r={f.works ? tools.work(t, opened) : opened} bulk={bulk} whole />}{f.works && <span class="muted small">Worked out from other fields</span>}{f.type === "file" && !locked && <span class="muted small">Change it in the app</span>}</div></div>
          : <FieldBox key={f.name} f={f} value={typed[f.name] ?? ""} named={named} disabled={busy} onChange={(v) => { setTyped((now) => ({ ...now, [f.name]: v })); setWrong(""); }} {...(about === f ? { error: wrong } : {})} />
        ))}
        {links.length > 0 && (
          <section class="bd-dv-links" aria-label="What links here">
            <h4>Links here</h4>
            {links.map(({ table: o, field, records }) => (
              <div key={`${o.name}.${field.name}`}>
                <span class="muted small">{count(records.length, o)}</span>
                <ul>{records.slice(0, 5).map((r) => <li key={r.id}><button type="button" class="bd-dv-hit" onClick={() => away(() => onOpen(o.name, r.id))}><Icon name="link" size={12} /><span class="ell">{nameOf(o, r)}</span></button></li>)}</ul>
                {records.length > 5 && <span class="muted small">And {(records.length - 5).toLocaleString()} more</span>}
              </div>
            ))}
          </section>
        )}
        {opened && opened.createdAt > 0 && <p class="muted small bd-dv-when">Added {new Date(opened.createdAt).toLocaleString(undefined, WHEN)}{opened.updatedAt > opened.createdAt ? `, changed ${new Date(opened.updatedAt).toLocaleString(undefined, WHEN)}` : ""}</p>}
      </div>
      {leaving ? (
        <footer class="bd-dv-record-foot" role="alert">
          <p>Your changes are not saved.</p>
          <Button size="sm" onClick={() => { const go = leaving; setLeaving(null); setTyped(was); go(); }}>Leave them</Button>
          <Button size="sm" kind="primary" onClick={() => setLeaving(null)}>Go on editing</Button>
        </footer>
      ) : !locked && (
        <footer class="bd-dv-record-foot">
          {wrong && !about && <p class="bd-dv-wrong" role="alert">{wrong}</p>}
          {opened && !dirty && <Button size="sm" kind="ghost" icon="trash" onClick={() => onDelete(opened.id)}>Delete {t.one}</Button>}
          <span class="grow" />
          {!opened && <Button size="sm" disabled={busy} title={`Keeps this ${t.one} and starts the next one`} onClick={() => { void save(true); }}>Add another</Button>}
          {opened && dirty && <Button size="sm" disabled={busy} onClick={() => { setTyped(was); setWrong(""); }}>Cancel</Button>}
          {(dirty || !opened) && <Button size="sm" kind="primary" busy={busy} disabled={busy} onClick={() => { void save(); }}>{opened ? "Save changes" : `Add ${t.one}`}</Button>}
        </footer>
      )}
    </aside>
  );
}
