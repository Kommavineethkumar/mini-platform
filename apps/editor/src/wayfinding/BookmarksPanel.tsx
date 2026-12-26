/** biome-ignore-all lint/a11y/useFocusableInteractive: the combobox pattern with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the dialog, from the field that has the focus */
/** biome-ignore-all lint/a11y/noStaticElementInteractions: a press beside the list puts it away; Escape does it from the keyboard */
// Every bookmark, by file: the line as it reads now, what it is inside of, and the name the person gave it. Files that are not
// open are read when the list opens, since only a line's number and a hash of it are kept (./bookmarks).
import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import { EmptyPanel, formatShortcut, Icon, IconButton, Kbd, useExit, useFocusScope } from "@mini/kit";
import { fsx } from "../files";
import { fileIcon } from "../fileIcon";
import { FileName } from "../fileName";
import { useGiveBack } from "../keyboard";
import { partRule } from "../parts/parts";
import { langOf, looksBinary } from "../paths";
import { spotNow } from "../sameLine";
import { type Bookmark, MAX_NAME } from "./bookmarks";
import { byIndent, chainAt, type Section, sectionsOf } from "./sections";
import { BOOKMARK_KEY, NEXT_BOOKMARK_KEY, type Wayfinding } from "./useWayfinding";

/** Files that are not open are read this many at a time, and no more than this many. */
const AT_ONCE = 6, READ_MAX = 60;

interface Known { lines: string[]; sections: Section[]; starts: number[] }
/** A file as the list needs it: its lines, and what can be named in it. */
function know(text: string, name: string): Known {
  const lines = text.split(/\r\n?|\n/), starts: number[] = [];
  let at = 0;
  for (const l of lines) { starts.push(at); at += l.length + 1; }
  const joined = lines.join("\n");
  return { lines, starts, sections: partRule(name)?.tree ? byIndent(joined, 2) : sectionsOf(joined, name, null, { indent: { tabs: false, size: 2 }, lang: langOf(name) }) };
}
interface Row { path: string; mark: Bookmark; line: number; text: string | null; inside: string; missing: boolean }

export function BookmarksPanel({ way, front, nameOf, held }: { way: Wayfinding; front: string | null; nameOf(path: string): string; /** The folder is taken back: only open files can be read. */ held: boolean }) {
  const [, draw] = useReducer((n: number) => n + 1, 0), [q, setQ] = useState(""), [i, setI] = useState(-1);
  const [texts, setTexts] = useState<ReadonlyMap<string, Known | null>>(new Map()), [naming, setNaming] = useState<string | null>(null), [gone, setGone] = useState<{ path: string; marks: Bookmark[] } | null>(null);
  const root = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), id = useId();
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useExit(root);
  useEffect(() => way.store.subscribe(() => draw(0)), [way.store]);
  useLayoutEffect(() => { field.current?.focus({ preventScroll: true }); }, []);
  const files = way.store.all();

  useEffect(() => {
    let live = true;
    const wait = way.store.all().map((f) => f.path).filter((p) => !way.docOf(p) && !p.startsWith("draft:")).slice(0, READ_MAX);
    void (async () => {
      while (wait.length && live) {
        const some = wait.splice(0, AT_ONCE), got = await Promise.all(some.map((p) => (held ? Promise.resolve(null) : fsx.read(p).then((t) => (looksBinary(t) ? null : know(t, nameOf(p))), () => null))));
        if (live) setTexts((was) => new Map([...was, ...some.map((p, n) => [p, got[n] ?? null] as const)]));
      }
    })();
    return () => { live = false; };
  }, [held]);

  const groups = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return files.flatMap((f) => {
      const doc = way.docOf(f.path), known = doc ? know(doc.toString(), nameOf(f.path)) : texts.get(f.path);
      const rows = f.marks.flatMap((mark): Row[] => {
        const src = known && { lines: known.lines.length, line: (n: number) => ({ text: known.lines[n - 1] ?? "" }) };
        const line = src ? spotNow({ line: mark.line, column: 1, hash: mark.hash }, src).line : mark.line, text = known ? known.lines[line - 1]?.trim() ?? "" : null;
        const chain = known ? chainAt(known.sections, (known.starts[line - 1] ?? 0) + (/^\s*/.exec(known.lines[line - 1] ?? "")?.[0].length ?? 0)) : [];
        const inside = chain.flatMap((n) => { const s = known?.sections[n]; return s && s.line !== line ? [s.name] : []; }).slice(-2).join(" › ");
        const all = `${mark.name ?? ""} ${text ?? ""} ${inside} ${f.path}`.toLowerCase();
        return words.every((w) => all.includes(w)) ? [{ path: f.path, mark, line, text, inside, missing: known === null }] : [];
      });
      return rows.length ? [{ path: f.path, rows }] : [];
    }).sort((a, b) => (a.path === front ? -1 : b.path === front ? 1 : 0));
  }, [q, texts, files.map((f) => `${f.path}:${f.marks.map((m) => `${m.id}${m.line}${m.name}`).join()}`).join("|")]);
  const rows = groups.flatMap((g) => g.rows), at = Math.min(Math.max(0, i), rows.length - 1);
  useLayoutEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at, rows.length]);

  const remove = (path: string, marks: Bookmark[]) => { for (const m of marks) way.remove(path, m.id); setGone({ path, marks }); field.current?.focus(); };
  const undo = () => { if (!gone) return; way.restore(gone.path, gone.marks); setGone(null); field.current?.focus(); };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (naming) { setNaming(null); field.current?.focus(); } else way.closeList(); return; }
    if (e.target !== field.current) return;
    const row = rows[at], to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : e.key === "PageDown" ? at + 8 : e.key === "PageUp" ? at - 8 : null;
    if (to !== null) { e.preventDefault(); setI(Math.max(0, Math.min(rows.length - 1, to))); }
    else if (e.key === "Enter" && !e.repeat) { e.preventDefault(); if (row) way.go(row.path, row.mark); }
    else if (e.key === "F2" && !e.altKey && row) { e.preventDefault(); e.stopPropagation(); setNaming(row.mark.id); }
    else if ((e.key === "Delete" || (e.key === "Backspace" && (e.metaKey || e.ctrlKey))) && !q && row) { e.preventDefault(); remove(row.path, [row.mark]); }
    else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === "z" && !q && gone) { e.preventDefault(); undo(); }
  };
  const total = way.store.count();
  let n = -1;

  return <>
    <div class="qo-scrim" onClick={way.closeList} />
    <div ref={root} class="qo bm" role="dialog" aria-label="Bookmarks" onKeyDown={key}>
      <div class="qo-in"><Icon name="bookmark" size={14} />
        <input ref={field} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={rows.length ? `${id}-${at}` : undefined} aria-label="Find a bookmark" placeholder="Find a bookmark" value={q} spellcheck={false} onInput={(e) => { setQ(e.currentTarget.value); setI(0); }} />
        {total > 0 && <span class="bm-count">{total === 1 ? "1 bookmark" : `${total.toLocaleString()} bookmarks`}</span>}
      </div>
      <div ref={list} class="qo-list" id={id} role="listbox" aria-label="Bookmarks">
        {groups.map((g) => {
          const name = nameOf(g.path), dir = g.path.startsWith("draft:") ? "Not saved to a file yet" : g.path.split("/").slice(0, -1).join("/");
          return (
            // biome-ignore lint/a11y/useSemanticElements: a group of options inside a listbox
            <div key={g.path} role="group" aria-label={name} class="bm-file">
              <div class="bm-head"><Icon name={fileIcon(name)} size={13} /><span class="n"><FileName name={name} /></span>{dir && <span class="d"><bdi>{dir}</bdi></span>}
                {g.rows.length > 1 && !q.trim() && <button type="button" class="bm-all" onClick={() => remove(g.path, g.rows.map((r) => r.mark))}>Remove all</button>}
              </div>
              {g.rows.map((r) => {
                n++;
                const own = n;
                return naming === r.mark.id ? <NameField key={r.mark.id} was={r.mark.name ?? ""} line={r.line} onDone={(name) => { setNaming(null); if (name !== null) way.rename(r.path, r.mark.id, name); field.current?.focus(); }} /> : (
                  <div key={r.mark.id} id={`${id}-${own}`} class="bm-row" role="option" aria-selected={own === at} onMouseMove={() => { if (i !== own) setI(own); }} onClick={() => way.go(r.path, r.mark)}>
                    <span class="way-flag" aria-hidden="true" />
                    <span class="bm-words">
                      {r.mark.name && <span class="bm-name">{r.mark.name}</span>}
                      <span class={`bm-code${r.mark.name ? " small" : ""}`}>{r.missing ? "This file can't be read now" : r.text === null ? "Reading…" : r.text || "Empty line"}</span>
                    </span>
                    {r.inside && <span class="bm-in" title={r.inside}>{r.inside}</span>}
                    <span class="bm-acts">
                      <IconButton icon="edit" size={14} label={r.mark.name ? "Change its name" : "Give it a name"} onClick={(e) => { e.stopPropagation(); setNaming(r.mark.id); }} />
                      <IconButton icon="x" size={14} label="Remove this bookmark" onClick={(e) => { e.stopPropagation(); remove(r.path, [r.mark]); }} />
                    </span>
                    <span class="ln"><span class="sr-only">line </span>{r.line.toLocaleString()}</span>
                  </div>
                );
              })}
            </div>
          );
        })}
        {!rows.length && (total ? <EmptyPanel size="inline" icon={null} title={`No bookmark matches “${q.trim()}”.`} announce /> : <EmptyPanel size="compact" icon="bookmark" title="No bookmarks yet" body={`Press ${formatShortcut(BOOKMARK_KEY)} on a line you want to come back to, or press beside its number.`} />)}
      </div>
      <div class="qo-foot">
        {gone ? <><span role="status">{gone.marks.length === 1 ? "Bookmark removed" : `${gone.marks.length} bookmarks removed`}</span><button type="button" class="bm-undo" onClick={undo}>Undo</button></>
          : rows.length ? <><Kbd>{formatShortcut("Enter")}</Kbd> go there <Kbd>F2</Kbd> name <Kbd>{formatShortcut("Delete")}</Kbd> remove <span class="grow" /><Kbd>{formatShortcut(NEXT_BOOKMARK_KEY)}</Kbd> next one</> : <><Kbd>esc</Kbd> close</>}
      </div>
    </div>
  </>;
}

function NameField({ was, line, onDone }: { was: string; line: number; onDone(name: string | null): void }) {
  const field = useRef<HTMLInputElement>(null), done = useRef(false);
  useLayoutEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  const end = (name: string | null) => { if (done.current) return; done.current = true; onDone(name); };
  return (
    <div class="bm-row naming"><span class="way-flag" aria-hidden="true" />
      <input ref={field} class="bm-field" maxLength={MAX_NAME} defaultValue={was} placeholder="What is it for?" aria-label={`Name of the bookmark on line ${line}`}
        onKeyDown={(e) => { if (e.isComposing) return; if (e.key === "Enter") { e.preventDefault(); e.stopPropagation(); end(e.currentTarget.value.trim()); } else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); end(null); } }}
        onBlur={(e) => end(e.currentTarget.value.trim())} />
      <span class="ln">{line.toLocaleString()}</span>
    </div>
  );
}
