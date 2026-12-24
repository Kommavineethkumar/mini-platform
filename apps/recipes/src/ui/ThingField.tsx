// The inputs that hold something of the person's: a note (kept as its id, shown by its title) and a folder (kept as its path in
// the workspace). Each is one field that opens a small list to choose from. Where Notes or Files is missing or refuses, the
// field is a plain text one with a hint, so the recipe can still be run.
import { Field, Icon, IconButton, Popover, Spinner } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import { formatWhen, deviceTzOffset } from "../core";
import { useRowKeys } from "./focus";

export interface ThingFieldProps {
  label: string;
  value: string;
  required?: boolean;
  onChange: (v: string) => void;
  /** What another app called the thing it handed over, by its value (../forThing.ts). */
  names?: Readonly<Record<string, string>>;
  /** Why a run can't start with what is here (../missingAnswer.ts). */
  error?: string;
}

interface NoteRow { id: string; title: string; at?: number }
const FIRST = 40;
const GAP = 4;
const MIN_WIDTH = 260;

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {});
const noteRow = (v: unknown): NoteRow | null => {
  const n = obj(v);
  if (typeof n.id !== "string" || !n.id) return null;
  return { id: n.id, title: (typeof n.title === "string" && n.title.trim()) || "Untitled note", ...(typeof n.updatedAt === "number" ? { at: n.updatedAt } : {}) };
};
async function notesFor(q: string): Promise<NoteRow[]> {
  const r = await mini.call<{ notes?: unknown[] }>(q ? "notes.search.v1" : "notes.list.v1", q ? { query: q, limit: FIRST } : { limit: FIRST });
  if (!Array.isArray(r?.notes)) throw new Error("Notes gave no list.");
  return r.notes.flatMap((n) => noteRow(n) ?? []);
}
async function foldersIn(path: string): Promise<string[]> {
  const r = await mini.call<{ entries?: unknown[] }>("files.list.v1", path === "." ? {} : { path });
  if (!Array.isArray(r?.entries)) throw new Error("Files gave no list.");
  return r.entries.flatMap((e) => { const x = obj(e); return x.kind === "dir" && x.blocked !== true && typeof x.path === "string" ? [x.path] : []; }).sort((a, b) => a.localeCompare(b));
}

/** The field at rest, and the panel under it while it is open. */
export function Closed({ label, shown, empty, icon, error, onClear, children }: { label: string; shown: string; empty: string; icon: string; error?: string; onClear?: () => void; children: (close: () => void) => ComponentChildren }) {
  const id = useId();
  const ref = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ x: number; y: number; width: number } | null>(null);
  const open = () => { const b = ref.current?.getBoundingClientRect(); if (b) setAt({ x: b.left, y: b.bottom + GAP, width: Math.max(b.width, MIN_WIDTH) }); };
  return (
    <div>
      <label class="lbl" id={`${id}-l`} for={id}>{label}</label>
      <div class="tf">
        <button ref={ref} id={id} type="button" class="inp mini-listbox" aria-haspopup="dialog" aria-expanded={at !== null} aria-labelledby={`${id}-l ${id}-v`} aria-invalid={error ? true : undefined} aria-describedby={error ? `${id}-e` : undefined} onClick={() => (at ? setAt(null) : open())}>
          <span class="tf-ic" aria-hidden="true"><Icon name={icon} size={14} /></span>
          <span id={`${id}-v`} class={shown ? "t" : "t tf-none"}>{shown || empty}</span>
          <span class="mini-listbox-caret" aria-hidden="true"><Icon name="down" size={14} /></span>
        </button>
        {onClear && <IconButton icon="x" size={14} label={`Clear ${label}`} onClick={() => { onClear(); ref.current?.focus(); }} />}
      </div>
      {error && <div id={`${id}-e`} class="hint rc-wrong" role="alert">{error}</div>}
      {at && <Popover role="dialog" modal x={at.x} y={at.y} width={at.width} label={empty} onClose={() => setAt(null)}><Panel>{children(() => { setAt(null); ref.current?.focus({ preventScroll: true }); })}</Panel></Popover>}
    </div>
  );
}

/** The open list: its rows are one Tab stop. */
function Panel({ children }: { children: ComponentChildren }) {
  const box = useRef<HTMLDivElement>(null);
  const keys = useRowKeys(box, ".tf-row");
  return <div ref={box} class="tf-pop" {...keys}>{children}</div>;
}

/** `on`: whether it is the one chosen; absent on a row that only moves to another folder. */
export const Row = ({ icon, title, sub, on, mark = on ? "check" : undefined, onClick }: { icon: string; title: string; sub?: string; on?: boolean; mark?: string; onClick: () => void }) => (
  <button type="button" class="tf-row" aria-pressed={on} onClick={onClick}>
    <Icon name={icon} size={14} /><span class="tf-t">{title}</span>{sub && <span class="rc-sub">{sub}</span>}{mark && <Icon name={mark} size={14} />}
  </button>
);

export function NoteField({ label, value, required, onChange, names, error }: ThingFieldProps) {
  /** Null while the first list is on its way; "gone": Notes is missing or refused. */
  const [recent, setRecent] = useState<NoteRow[] | null | "gone">(null);
  const [title, setTitle] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => {
    let live = true;
    notesFor("").then((r) => { if (live) setRecent(r); }, () => { if (live) setRecent("gone"); });
    return () => { live = false; };
  }, []);
  const known = names?.[value] ?? (title?.id === value ? title.title : undefined) ?? (Array.isArray(recent) ? recent.find((n) => n.id === value)?.title : undefined);
  // A note further back than the list (a saved default, a routine's input): ask Notes what it is called.
  const ask = value && known === undefined && Array.isArray(recent) ? value : "";
  useEffect(() => {
    if (!ask) return;
    let live = true;
    mini.call<{ note?: unknown }>("notes.get.v1", { id: ask }).then((r) => noteRow(r?.note)?.title, () => undefined)
      .then((t) => { if (live) setTitle({ id: ask, title: t ?? "A note that is not here any more" }); });
    return () => { live = false; };
  }, [ask]);
  if (recent === "gone") return <Field label={label} value={value} onInput={onChange} icon="note" error={error} hint="Your notes can’t be listed here. Paste the note’s id, or open Recipes from the note." />;
  return (
    <Closed label={label} icon="note" error={error} empty="Choose a note" shown={value ? known ?? "Finding the note…" : ""} onClear={!required && value ? () => onChange("") : undefined}>
      {(close) => <NoteList recent={recent} value={value} onPick={(n) => { setTitle({ id: n.id, title: n.title }); onChange(n.id); close(); }} />}
    </Closed>
  );
}

function NoteList({ recent, value, onPick }: { recent: NoteRow[] | null; value: string; onPick: (n: NoteRow) => void }) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<{ q: string; rows: NoteRow[] | null } | null>(null);
  const typed = q.trim();
  useEffect(() => {
    if (!typed) return;
    let live = true;
    const t = setTimeout(() => { notesFor(typed).then((rows) => { if (live) setFound({ q: typed, rows }); }, () => { if (live) setFound({ q: typed, rows: null }); }); }, 200);
    return () => { live = false; clearTimeout(t); };
  }, [typed]);
  // The last answer stays while the next one is on its way, so the list does not blink at each letter.
  const rows = typed ? (found ? found.rows : recent) : recent;
  const now = Date.now(), tz = deviceTzOffset();
  return (
    <>
      <Field ariaLabel="Search notes" value={q} onInput={setQ} placeholder="Search notes" icon="search" onEnter={() => { const one = rows?.length === 1 ? rows[0] : undefined; if (one && found?.q === typed) onPick(one); }} />
      <div class="tf-list">
        {rows?.map((n) => <Row key={n.id} icon="note" title={n.title} sub={n.at ? formatWhen(n.at, tz, now) : undefined} on={n.id === value} onClick={() => onPick(n)} />)}
      </div>
      <div class="rc-sub" role="status">{rows === null ? (typed && found ? "Notes could not be searched. Try again." : <Spinner size={12} />) : rows.length ? "" : typed ? `No note mentions “${typed}”.` : "No notes yet."}</div>
    </>
  );
}

const ROOT = "The whole workspace";
const nameOf = (path: string) => (path === "." ? ROOT : path.split("/").pop() ?? path);
const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : ".");

export function FolderField({ label, value, required, onChange, error }: ThingFieldProps) {
  const [top, setTop] = useState<string[] | null | "gone">(null);
  useEffect(() => {
    let live = true;
    foldersIn(".").then((r) => { if (live) setTop(r); }, () => { if (live) setTop("gone"); });
    return () => { live = false; };
  }, []);
  // The whole workspace is kept as ".", which says nothing to a person: it reads as an empty field that says so.
  const whole = value === ".";
  if (top === "gone") return <Field label={label} value={whole ? "" : value} onInput={(v) => onChange(whole && !v.trim() ? value : v)} icon="folder" error={error} placeholder={whole ? ROOT : "docs/plans"} hint="Your folders can’t be listed here. Type where the folder is, such as docs/plans." />;
  return (
    <Closed label={label} icon="folder" error={error} empty="Choose a folder" shown={value === "." ? ROOT : value} onClear={!required && value ? () => onChange("") : undefined}>
      {(close) => <FolderList top={top} start={value} onPick={(p) => { onChange(p); close(); }} />}
    </Closed>
  );
}

/** One folder at a time: use the one shown, or go into one of its folders. */
function FolderList({ top, start, onPick }: { top: string[] | null; start: string; onPick: (path: string) => void }) {
  const [at, setAt] = useState(start || ".");
  const [inside, setInside] = useState<{ at: string; rows: string[] | null } | null>(null);
  const use = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) use.current?.querySelector<HTMLElement>(".tf-row")?.focus(); // the row pressed has gone
    if (at === ".") return;
    let live = true;
    foldersIn(at).then((rows) => { if (live) setInside({ at, rows }); }, () => { if (live) setInside({ at, rows: null }); });
    return () => { live = false; };
  }, [at]);
  const go = (path: string) => { moved.current = true; setAt(path); };
  const here = at === "." ? { rows: top, bad: false } : inside?.at === at ? { rows: inside.rows, bad: inside.rows === null } : { rows: null, bad: false };
  return (
    <>
      <div ref={use} class="tf-list tf-here">
        <Row icon="folder" title={at === "." ? "Use the whole workspace" : `Use “${nameOf(at)}”`} on={start === at} onClick={() => onPick(at)} />
        {at !== "." && <Row icon="left" title={`Back to ${parentOf(at) === "." ? "the workspace" : `“${nameOf(parentOf(at))}”`}`} onClick={() => go(parentOf(at))} />}
      </div>
      <div class="tf-list">{here.rows?.map((p) => <Row key={p} icon="folder" title={nameOf(p)} mark="right" onClick={() => go(p)} />)}</div>
      <div class="rc-sub" role="status">{here.bad ? "This folder could not be opened. Go back and choose another." : here.rows === null ? <Spinner size={12} /> : here.rows.length ? "" : "No folders in here."}</div>
    </>
  );
}
