/** biome-ignore-all lint/a11y/useFocusableInteractive: the combobox pattern with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the field, which has the focus */
// The list under a part of the path: what is in a folder, or the functions and headings of the file. Typing filters, the arrows
// move, Left and Right go to the list of the part beside it, and a section is shown in the text while it is walked over.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { EmptyPanel, Icon, Kbd, Popover } from "@mini/kit";
import type { FsEntry } from "@mini/sdk";
import { explain, sortEntries } from "../files";
import { fileIcon } from "../fileIcon";
import { FileName } from "../fileName";
import { fuzzy } from "../fuzzy";
import { basename, dirname } from "../paths";
import { KindSign } from "./PathBar";
import { besideOf, KIND_NAME, type Section } from "./sections";
import type { Wayfinding } from "./useWayfinding";

/** `next`: what of the folder the path goes on with. `up`: only what sits in that section (-1: the outermost); null: everything. */
export type JumpTo = { what: "folder"; dir: string; next: string } | { what: "sections"; up: number | null; at?: number };
const MAX_ROWS = 400;

type Row = { key: string; name: string; hits: number[]; here: boolean } & ({ entry: FsEntry } | { section: Section; at: number });

function Marked({ text, hits }: { text: string; hits: number[] }) {
  if (!hits.length) return <>{text}</>;
  const on = new Set(hits), out: preact.ComponentChild[] = [];
  let from = 0;
  for (let i = 1; i <= text.length; i++) if (i === text.length || on.has(i) !== on.has(from)) { const run = text.slice(from, i); out.push(on.has(from) ? <b key={from}>{run}</b> : run); from = i; }
  return <>{out}</>;
}

export function JumpMenu({ x, y, to, path, sections, way, list, onStep, onOpen, onGo, onClose, onHere, join }: {
  x: number; y: number; to: JumpTo; path: string; sections: readonly Section[]; way: Wayfinding;
  list(dir: string): Promise<FsEntry[]>;
  onStep(dir: 1 | -1): void; onOpen(path: string): void; onGo(s: Section): void; onClose(): void; onHere(): void;
  join(dir: string, name: string): string;
}) {
  const [dir, setDir] = useState(to.what === "folder" ? to.dir : ""), [q, setQ] = useState(""), [moved, setMoved] = useState<number | null>(null);
  const [read, setRead] = useState<{ dir: string; entries?: FsEntry[]; error?: string } | null>(null);
  const field = useRef<HTMLInputElement>(null), rows = useRef<HTMLDivElement>(null), id = useId();
  useEffect(() => {
    if (to.what !== "folder") return;
    let live = true;
    list(dir).then((entries) => { if (live) setRead({ dir, entries: sortEntries(entries) }); }, (e) => { if (live) setRead({ dir, error: explain(e) }); });
    return () => { live = false; };
  }, [dir]);

  const next = to.what === "folder" ? (dir === to.dir ? to.next : to.dir.startsWith(dir ? `${dir}/` : "") ? to.dir.slice(dir ? dir.length + 1 : 0).split("/")[0] : undefined) : undefined;
  // The marks of the file in front, so the list says where they are.
  const doc = to.what === "sections" ? way.docOf(path) : undefined, marked = useMemo(() => new Set(doc ? way.store.of(path).map((m) => m.line) : []), [doc, path]);
  const flagged = (s: Section): boolean => { if (!doc || !marked.size) return false; const last = doc.lineAt(Math.min(s.end, doc.length)).number; for (const n of marked) if (n >= s.line && n <= last) return true; return false; };
  const all = useMemo((): Row[] => {
    if (to.what === "folder") return (read?.dir === dir ? read.entries ?? [] : []).map((entry) => ({ key: entry.name, name: entry.name, hits: [], here: entry.name === next, entry }));
    const only = to.up === null ? sections.map((_, i) => i) : besideOf(sections, to.at ?? -1), chain = new Set(way.place.now().chain), inner = way.place.now().chain.at(-1);
    return only.flatMap((at) => { const section = sections[at]; return section ? [{ key: String(at), name: section.name, hits: [], here: to.up === null ? at === inner : chain.has(at), section, at }] : []; });
  }, [to, sections, read, dir]);
  const shown = useMemo(() => {
    const query = q.trim();
    if (!query) return all.slice(0, MAX_ROWS);
    return all.flatMap((r, i) => { const m = fuzzy(query, r.name); return m ? [{ r: { ...r, hits: m.positions }, i, score: m.score }] : []; }).sort((a, b) => b.score - a.score || a.i - b.i).slice(0, MAX_ROWS).map(({ r }) => r);
  }, [all, q]);
  const rest = Math.max(0, shown.findIndex((r) => r.here)), i = Math.min(moved ?? (q.trim() ? 0 : rest), shown.length - 1);
  useLayoutEffect(() => { rows.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: moved === null ? "center" : "nearest" }); }, [i, shown]);
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); }, []);

  const into = (name: string) => { setDir(join(dir, name)); setQ(""); setMoved(null); };
  const out = (): boolean => { if (to.what !== "folder" || !dir) return false; setDir(dirname(dir)); setQ(""); setMoved(null); return true; };
  const pick = (r: Row | undefined) => {
    if (!r) return;
    if ("section" in r) onGo(r.section);
    else if (r.entry.kind === "dir") into(r.name);
    else { const p = join(dir, r.name); if (p === path) onHere(); else onOpen(p); }
  };
  const move = (n: number) => { const at = Math.max(0, Math.min(shown.length - 1, n)), r = shown[at]; setMoved(at); if (r && "section" in r) way.peek(r.section.from); };
  const key = (e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented) return;
    const page = 9, at = shown[i], empty = !q;
    const n = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "PageDown" ? i + page : e.key === "PageUp" ? i - page : null;
    if (n !== null) { e.preventDefault(); e.stopPropagation(); move(n); }
    else if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) pick(at); }
    else if (empty && e.key === "ArrowRight") { e.preventDefault(); if (at && "entry" in at && at.entry.kind === "dir" && moved !== null) into(at.name); else { way.peekBack(); onStep(1); } }
    else if (empty && e.key === "ArrowLeft") { e.preventDefault(); way.peekBack(); onStep(-1); }
    else if (empty && e.key === "Backspace" && out()) e.preventDefault();
  };
  const where = to.what === "folder" ? basename(dir) || "this workspace" : to.up === null ? basename(path) : to.up < 0 ? basename(path) : sections[to.up]?.name ?? "";
  const walking = to.what === "sections";

  return (
    <Popover x={x} y={y} width={Math.min(340, window.innerWidth - 16)} label={`Go to a place in ${where}`} role="dialog" ownPlace onClose={onClose}>
      <div class="way-menu">
        <div class="way-field">
          {to.what === "folder" && dir ? <button type="button" class="way-up" title="Up one folder" aria-label="Up one folder" onMouseDown={(e) => e.preventDefault()} onClick={out}><Icon name="left" size={13} /></button> : <Icon name="search" size={13} />}
          <input ref={field} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={i >= 0 ? `${id}-${i}` : undefined} aria-label={`Find in ${where}`} placeholder={`Find in ${where}`} value={q} spellcheck={false}
            onInput={(e) => { setQ(e.currentTarget.value); setMoved(null); }} onKeyDown={key} />
          {all.length > 0 && <span class="way-count">{shown.length === all.length ? all.length.toLocaleString() : `${shown.length} of ${all.length.toLocaleString()}`}</span>}
        </div>
        <div ref={rows} class="way-list" role="listbox" id={id} aria-label={where}>
          {shown.map((r, n) => (
            <div key={r.key} id={`${id}-${n}`} class="way-row" role="option" aria-selected={n === i} aria-current={r.here ? "true" : undefined} onMouseMove={() => { if (moved !== n) setMoved(n); }} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(r)}
              style={"section" in r && !q.trim() && to.what === "sections" && to.up === null ? { "--in": String(Math.min(6, r.section.depth)) } : undefined}>
              {"section" in r ? <KindSign kind={r.section.kind} /> : <Icon name={r.entry.kind === "dir" ? "folder" : fileIcon(r.name)} size={14} />}
              <span class="n" title={r.name.length > 34 ? r.name : undefined}>{"section" in r || r.hits.length ? <Marked text={r.name} hits={r.hits} /> : <FileName name={r.name} />}</span>
              {"section" in r && q.trim() && r.section.parent >= 0 && <span class="d">{sections[r.section.parent]?.name}</span>}
              {"section" in r && flagged(r.section) && <span class="way-flag" role="img" aria-label="Has a bookmark" title="Has a bookmark" />}
              {"section" in r ? <span class="ln"><span class="sr-only">{KIND_NAME[r.section.kind]}, line </span>{r.section.line.toLocaleString()}</span> : r.entry.kind === "dir" ? <span class="go"><Icon name="right" size={12} /></span> : null}
            </div>
          ))}
          {!shown.length && <EmptyPanel size="inline" icon={null} title={to.what === "folder" && read?.dir !== dir ? "Reading the folder…" : read?.error ?? (q.trim() ? `Nothing here matches “${q.trim()}”.` : to.what === "folder" ? "This folder is empty." : "Nothing to go to in here.")} announce />}
          {!q.trim() && all.length > MAX_ROWS && <EmptyPanel size="inline" icon={null} title={`The first ${MAX_ROWS} of ${all.length.toLocaleString()}. Type to find the rest.`} />}
        </div>
        <div class="way-foot"><Kbd>↑↓</Kbd> {walking ? "look" : "move"} <Kbd>←→</Kbd> along the path <Kbd>esc</Kbd> {walking ? "back" : "close"}</div>
      </div>
    </Popover>
  );
}
