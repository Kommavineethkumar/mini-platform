// One value of a saved record (ui/DataView.tsx): as it looks in the table, and the box to change it with. Used by the table for a
// change in place and by the page of one record.
import { Icon, Select, TextArea, Field, Checkbox } from "@mini/kit";
import { useMemo, useState } from "preact/hooks";
import type { AppRecord, TableField, TableSpec } from "../core/app/records";
import { type Bulk, label, tools } from "../core/savedData";

const HUES = 8;
/** What a box holds while it is typed in: words, as a page's form has them. */
export type Typed = string | boolean;

export function Value({ t, f, r, bulk, whole = false }: { t: TableSpec; f: TableField; r: AppRecord; bulk: Bulk; whole?: boolean }) {
  const v = r[f.name];
  if (f.type === "yesno") return <span class="bd-dv-tick" data-on={v === true ? "" : undefined}>{v === true && <Icon name="check" size={11} />}<span class={whole ? undefined : "sr-only"}>{v === true ? "Yes" : "No"}</span></span>;
  const why = f.works && tools.blank(v) ? tools.unworked(t, r, f.name) : "";
  if (why) return <span class="muted ell" title={why}>{why}</span>;
  if (tools.blank(v)) return <span class="bd-dv-none" aria-hidden="true">–</span>;
  if (f.type === "choice") {
    const at = f.options?.indexOf(String(v)) ?? -1;
    return <span class="bd-dv-chip" data-hue={at < 0 ? undefined : at % HUES}><span>{String(v)}</span></span>;
  }
  if (f.type === "list") return <span class="bd-dv-many">{(v as unknown[]).slice(0, whole ? 100 : 4).map((x, i) => <span key={i} class="bd-dv-chip"><span>{String(x)}</span></span>)}{!whole && (v as unknown[]).length > 4 && <span class="muted num">+{(v as unknown[]).length - 4}</span>}</span>;
  if (f.type === "link") {
    const name = bulk.show(f, v);
    return name ? <span class="bd-dv-link"><Icon name="link" size={11} /><span>{name}</span></span> : <span class="muted">Deleted {f.name ? tools.say(f) : ""}</span>;
  }
  if (f.type === "record") return <span class="bd-dv-link"><Icon name={(v as { ref?: string }).ref ? "link" : "edit"} size={11} /><span>{bulk.show(f, v)}</span></span>;
  if (f.type === "file") return <span class="bd-dv-link"><Icon name="file" size={11} /><span>{bulk.show(f, v)}</span></span>;
  return <span class={f.type === "number" ? "num" : f.type === "date" || f.type === "datetime" ? "num" : f.works ? "muted" : undefined}>{f.type === "long" ? tools.plain(v) : bulk.show(f, v)}</span>;
}

export const typedOf = (f: TableField, v: unknown): Typed =>
  f.type === "yesno" ? v === true : Array.isArray(v) ? v.join(v.some((x) => String(x).includes(",")) ? "\n" : ", ") : v === null || v === undefined ? "" : typeof v === "object" ? (f.type === "record" ? String((v as { name?: unknown }).name ?? "") : "") : String(v);
/** What was typed, as the app's own check takes it: a list with commas in its words is one to a line. */
export const givenOf = (f: TableField, v: Typed): unknown =>
  (f.type === "list" && typeof v === "string" ? v.split(v.includes("\n") ? /\n/ : /,/).map((s) => s.trim()).filter(Boolean) : v);

/** Links to choose from: up to this many are a menu, more are searched. */
export const MENU_MOST = 200;
export type Named = (table: string) => { id: string; name: string }[];

const TYPES: Partial<Record<TableField["type"], string>> = { date: "date", datetime: "datetime-local", email: "email", url: "url" };

/** The box for one field. `bare`: in the table, without its name over it. */
export function FieldBox({ f, value, onChange, named, error, disabled, autoFocus }: {
  f: TableField; value: Typed; onChange: (v: Typed) => void; named: Named; error?: string; disabled?: boolean; autoFocus?: boolean;
}) {
  const name = `${label(f)}${f.required && f.type !== "choice" ? " (needed)" : ""}`;
  const about = error ? <span class="bd-dv-wrong" role="alert">{error}</span> : undefined;
  if (f.type === "yesno") return <div><Checkbox checked={value === true} onChange={onChange} label={label(f)} disabled={disabled} />{about}</div>;
  const words = String(value);
  if (f.type === "choice") {
    const options = f.options ?? [];
    return <Select label={label(f)} value={words} disabled={disabled} onChange={onChange} hint={about} invalid={!!error}
      options={[...(words && options.includes(words) ? [] : [{ value: words, label: words || "Nothing chosen" }]), ...options.map((o) => ({ value: o, label: o }))]} />;
  }
  if (f.type === "link") return <LinkBox f={f} name={name} value={words} onChange={onChange} named={named} disabled={disabled} {...(error ? { error } : {})} />;
  if (f.type === "long" || f.type === "list")
    return <TextArea label={name} value={words} rows={f.type === "long" ? 4 : 2} disabled={disabled} onInput={onChange} {...(error ? { error } : {})} {...(f.type === "list" ? { hint: "Put a comma between them." } : {})} />;
  return <Field label={name} value={words} type={TYPES[f.type] ?? "text"} disabled={disabled} autoFocus={autoFocus} onInput={onChange} {...(error ? { error } : {})} />;
}

function LinkBox({ f, name, value, onChange, named, disabled, error }: { f: TableField; name: string; value: string; onChange: (v: string) => void; named: Named; disabled?: boolean; error?: string }) {
  const all = useMemo(() => named(f.table ?? ""), [f.table, named]);
  const [find, setFind] = useState("");
  const now = all.find((o) => o.id === value);
  if (all.length <= MENU_MOST)
    return <Select label={name} value={now ? value : ""} disabled={disabled} onChange={onChange} invalid={!!error} hint={error && <span class="bd-dv-wrong" role="alert">{error}</span>}
      options={[{ value: "", label: all.length ? "None" : "Nothing to link to yet" }, ...all.map((o) => ({ value: o.id, label: o.name }))]} />;
  const want = find.trim().toLowerCase();
  const hits = want ? all.filter((o) => o.name.toLowerCase().includes(want)).slice(0, 8) : [];
  return (
    <div class="bd-dv-linkbox">
      <Field label={name} value={find} icon="search" type="search" placeholder={now ? now.name : "Search by name"} disabled={disabled} onInput={setFind} {...(error ? { error } : {})}
        onEnter={() => { if (hits[0]) { onChange(hits[0].id); setFind(""); } }} />
      {want ? (
        <div class="bd-dv-hits">
          {hits.map((o) => <button key={o.id} type="button" class="bd-dv-hit" onClick={() => { onChange(o.id); setFind(""); }}>{o.name}</button>)}
          {hits.length === 0 && <span class="muted small">Nothing has that name.</span>}
        </div>
      ) : now && <button type="button" class="bd-dv-hit" disabled={disabled} onClick={() => onChange("")}>Take {now.name} off</button>}
    </div>
  );
}

/** Where the keyboard goes once a value is kept: `away`, the person pressed something else. */
export type Then = "stay" | "next" | "down" | "away";

/** The box in the table itself: Enter keeps it, Escape leaves it as it was. */
export function CellBox({ t, f, r, named, onKeep, onLeave }: { t: TableSpec; f: TableField; r: AppRecord; named: Named; onKeep: (v: Typed, then: Then) => Promise<string>; onLeave: (away?: boolean) => void }) {
  const was = typedOf(f, r[f.name]);
  const [value, setValue] = useState<Typed>(was);
  const [wrong, setWrong] = useState("");
  const [busy, setBusy] = useState(false);
  const keep = async (v: Typed, then: Then) => {
    if (busy) return;
    if (v === was) { onLeave(then === "away"); return; }
    setBusy(true);
    const said = await onKeep(v, then);
    setBusy(false);
    setWrong(said);
  };
  const keys = (e: KeyboardEvent) => {
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); onLeave(); }
    else if (e.key === "Enter") { e.preventDefault(); void keep(value, "down"); }
    else if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); void keep(value, "next"); }
  };
  const name = `${label(f)} of ${tools.title(t, r) || t.one}`;
  const focus = (el: HTMLInputElement | HTMLSelectElement | null) => {
    if (!el || el.dataset.on) return;
    el.dataset.on = "1";
    el.focus({ preventScroll: true });
    if (el instanceof HTMLInputElement && el.type === "text") el.select();
  };
  const options = f.type === "choice" ? (f.options ?? []).map((o) => ({ id: o, name: o })) : f.type === "link" ? named(f.table ?? "") : null;
  return (
    <span class="bd-dv-box" data-wrong={wrong ? "" : undefined}>
      {options ? (
        <select ref={focus} class="inp" aria-label={name} disabled={busy} onKeyDown={keys} onBlur={() => { if (!busy) onLeave(true); }}
          onChange={(e) => { const v = (e.target as HTMLSelectElement).value; setValue(v); void keep(v, "stay"); }}>
          {(f.type === "link" || !options.some((o) => o.id === was)) && <option value={f.type === "link" ? "" : String(was)} selected={!options.some((o) => o.id === was)}>{f.type === "link" ? "None" : String(was) || "Nothing chosen"}</option>}
          {options.map((o) => <option key={o.id} value={o.id} selected={o.id === was}>{o.name}</option>)}
        </select>
      ) : (
        <input ref={focus} class="inp" type={TYPES[f.type] ?? "text"} inputMode={f.type === "number" ? "decimal" : undefined} value={String(value)} aria-label={name} aria-invalid={wrong ? true : undefined} disabled={busy}
          onInput={(e) => { setValue((e.target as HTMLInputElement).value); setWrong(""); }} onKeyDown={keys} onBlur={() => { if (!wrong) void keep(value, "away"); else onLeave(true); }} />
      )}
      {wrong && <span class="bd-dv-said" role="alert">{wrong}</span>}
    </span>
  );
}
