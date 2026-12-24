/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the field keeps the focus, the rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the field, which has the focus */
/** biome-ignore-all lint/a11y/useSemanticElements: a group of options inside a listbox, which no element stands for */
// Labs: Run a script. The one list of what this project can run, for Run a project's scripts (the plain list) and Your project's
// commands (`full`: keep some in the bar, run beside, run again when a file changes). What ran lately comes first, with how it went;
// then file by file. Every row shows the exact line, and the foot says what Enter does. Text after a script's name goes with it
// ("test price"). Opening the list reads a few files and runs nothing; useProject.tsx acts on what is picked.
import { Button, Checkbox, EmptyPanel, formatShortcut, Icon, Kbd, LinkButton, Spinner, useFocusScope } from "@mini/kit";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { OsKind } from "../settings";
import { type Closed, closedWords, lastName, type Project } from "./look";
import { type Group, groups, idOf, inOrder, lastWords, type Memory, type ProjectCommand, type Row, rowsFor } from "./model";

export type Loaded = { closed: Closed } | { project: Project | null; list: ProjectCommand[]; /** The ids of those that run now. */ running: ReadonlySet<string> };
export interface PickerProps {
  os: OsKind;
  /** Your project's commands is on: the bar, beside and "when a file changes" are there too. */
  full: boolean;
  /** Why nothing can be typed in this session now: then it runs in a new tab. */
  busy: string | null;
  /** Running one again when a file changes is offered. */
  watches: boolean;
  load(): Promise<Loaded>;
  memory: Memory;
  /** The line for the session in front; null when it can only run in a tab of its own, in its folder. */
  lineOf(row: Row, project: Project, list: readonly ProjectCommand[]): string | null;
  /** The line for that tab. */
  tabLine(row: Row): string;
  whyNotWatch(row: Row, list: readonly ProjectCommand[]): string | null;
  /** Each says why when it did nothing. */
  onRun(line: string, watch: boolean): string | null;
  onPut(line: string): string | null;
  /** In a new tab in its folder; without `enter` it waits at the prompt there. */
  onTab(row: Row, project: Project, enter: boolean): void;
  onBeside(line: string): void;
  onPin(c: ProjectCommand, project: Project): void;
  onLibrary(): void;
  onClose(): void;
}
type Way = "run" | "put" | "beside";

/** A folder of the project by its name in it: "packages/ui", or the project's own name for its top. */
export function folderWords(folder: string, p: Project | null): string {
  if (!p) return folder;
  if (p.outside) return folder || "the workspace folder";
  const top = p.root === p.top ? "" : p.root.slice(p.top.endsWith("/") ? p.top.length : p.top.length + 1);
  return folder === top ? p.name : top && folder.startsWith(`${top}/`) ? folder.slice(top.length + 1) : folder || lastName(p.top);
}

/** More rows than this are not drawn: past it, typing is quicker than looking. */
const ROWS_MAX = 120;

export function ProjectPicker(p: PickerProps) {
  const [q, setQ] = useState(""), [i, setI] = useState(0), [got, setGot] = useState<Loaded | null>(null), [watch, setWatch] = useState(false), [note, setNote] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  const composing = useRef(false), done = useRef(false), early = useRef<Way | null>(null);
  const id = useId();
  useFocusScope(root, { trap: true, restore: false, autofocus: false });
  // While committing, not after paint: what is typed right after the key goes to the field.
  useLayoutEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    let here = true;
    void p.load().catch((): Loaded => ({ closed: "unread" })).then((x) => { if (here) setGot(x); });
    return () => { here = false; };
  }, []);

  const [opened] = useState(() => Date.now());
  const project = got && "project" in got ? got.project : null, all = got && "list" in got ? got.list : [];
  const kept = new Map(p.memory.runs.map((r) => [idOf(r), r])), going = got && "running" in got ? got.running : new Set<string>();
  // The order stays while the list is open, so a pin or a run elsewhere does not move the rows under the hand.
  const ordered = useMemo(() => { const list = inOrder(all, p.memory, opened); return [...list.filter((c) => going.has(c.id)), ...list.filter((c) => !going.has(c.id))]; }, [got]);
  const parts = useMemo((): Group[] => {
    const found = rowsFor(ordered, q).slice(0, ROWS_MAX);
    // While something is searched for the files no longer matter, so there are no groups.
    return q.trim() ? [{ title: "", rows: found }] : groups(found, (c) => going.has(c.id) || kept.has(c.id), (folder) => folderWords(folder, project));
  }, [ordered, q]);
  const rows = useMemo(() => parts.flatMap((g) => g.rows), [parts]);
  const at = Math.min(i, rows.length - 1), row = rows[at];
  const lines = useMemo(() => new Map(project ? rows.map((r) => [r, p.lineOf(r, project, all)] as const) : []), [rows, project]);
  /** It can't be typed in the session in front: that does something else, or the script's folder can't be reached from there. */
  const inTab = (r: Row) => !!p.busy || (lines.get(r) ?? null) === null;
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at, rows]);

  const no = row && watch ? p.whyNotWatch(row, all) : null;
  const go = (r: Row | undefined, asked: Way) => {
    if (done.current || composing.current || !r || !project || input.current?.value !== q) return;
    const line = lines.get(r) ?? null, waits = !!r.c.needs && !r.args, way = waits ? "put" : asked; // it can't run without something the person has to say
    if (way === "beside" && line !== null) { done.current = true; p.onBeside(line); return; }
    if (inTab(r) || line === null || (waits && line !== r.c.command)) { done.current = true; p.onTab(r, project, way !== "put"); return; }
    const why = way === "put" ? p.onPut(waits ? `${line} ` : line) : p.onRun(line, p.watches && watch && !p.whyNotWatch(r, all));
    if (why) setNote(`${why.replace(/\.$/, "")}. Nothing was run.`); else done.current = true;
  };
  // Typed faster than the list was there: Enter counts once it is, and then only for a command of exactly that name.
  useEffect(() => {
    const way = early.current;
    if (!way || !got || input.current?.value !== q) return;
    early.current = null;
    const first = rows[0];
    if (first && (first.args || first.c.name.toLowerCase() === q.trim().toLowerCase())) go(first, way);
  }, [rows, got]);

  const wayOf = (e: KeyboardEvent): Way | null => (e.shiftKey ? null : e.altKey && !e.ctrlKey && !e.metaKey ? "put" : (p.os === "mac" ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey ? (p.full ? "beside" : null) : e.altKey || e.ctrlKey || e.metaKey ? null : "run");
  const key = (e: KeyboardEvent) => {
    if (done.current || composing.current || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { done.current = true; p.onClose(); } return; }
    if (e.target !== input.current) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setI(Math.min(rows.length - 1, at + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setI(Math.max(0, at - 1)); }
    else if (e.key === "Enter") {
      const way = wayOf(e);
      e.preventDefault();
      if (e.repeat || !way) return;
      if (got && input.current?.value === q) go(row, way); else early.current = way;
    }
  };

  const closed = got && "closed" in got ? closedWords(got.closed) : null, outside = !!project?.outside;
  const status = closed ? "" : !got ? "Looking for scripts…" : note ?? (q.trim() && !rows.length ? `No scripts match “${q.trim()}”.`
    : outside && all.length ? "This terminal is outside your workspace folder, so these are the scripts of that folder. They run there, in a new tab."
    : p.busy && all.length ? `${p.busy} The script runs in a new tab.` : all.length ? `${rows.length === ROWS_MAX ? `The first ${ROWS_MAX} scripts. Type to find the others` : `${rows.length} script${rows.length === 1 ? "" : "s"}`}${project && !outside ? ` in ${project.name}` : ""}` : "");
  const folders = new Set(all.map((c) => c.folder)).size;
  let n = -1;
  const drawn = (r: Row, named: boolean) => {
    const k = ++n, was = kept.get(r.c.id), now = going.has(r.c.id), last = !now && was ? lastWords(was, opened) : null, tab = inTab(r), line = tab ? p.tabLine(r) : lines.get(r) ?? r.c.command, pinned = p.memory.pins.includes(r.c.id), on = k === at;
    return (
      <div key={r.c.id} id={`${id}-${k}`} class="hrow prow" role="option" aria-selected={on} title={r.c.does && r.c.does !== r.c.about ? `${line}\nruns: ${r.c.does}` : line}
        onMouseMove={() => { if (k !== at && input.current?.value === q) setI(k); }} onClick={(e) => go(r, e.altKey ? "put" : p.full && (e.ctrlKey || e.metaKey) ? "beside" : "run")}>
        <span class="pname"><b class="n">{r.c.name}</b>{r.args && <span class="a">{r.args}</span>}{r.c.needs && !r.args && <span class="w">{`needs ${r.c.needs}`}</span>}{named && folders > 1 && <span class="w">{`in ${folderWords(r.c.folder, project)}`}</span>}</span>
        {now ? <span class="plast" data-kind="now"><Icon name="play" size={11} />Running now</span>
          : last && <span class="plast" data-kind={last.how} title={was?.exit ? `Exit code ${was.exit}` : undefined}><Icon name={last.how === "ok" ? "check" : last.how === "danger" ? "danger" : "stop"} size={11} />{last.text}</span>}
        <span class="pcmd"><code class="cmd">{line}</code>{r.c.about && <span>{r.c.about}</span>}</span>
        <span class="pacts">
          {/* The arrows pick a row; Tab then reaches that row's own buttons, not every row's. */}
          <LinkButton tabIndex={on ? 0 : -1} title="Put it at the prompt, without running it" onClick={(e) => { e.stopPropagation(); go(r, "put"); }}>Edit first</LinkButton>
          {p.full && <button type="button" class={`ib mini-ib ppin${pinned ? " on" : ""}`} aria-pressed={pinned} aria-label={`Keep ${r.c.name} in the bar`} title={pinned ? "In the bar. Press to take it out" : "Keep it in the bar"} tabIndex={on ? 0 : -1} onClick={(e) => { e.stopPropagation(); if (project) p.onPin(r.c, project); }}><Icon name="pin" size={13} /></button>}
        </span>
      </div>
    );
  };
  return (
    <div ref={root} class="histpick projpick" role="dialog" aria-label="Run a script" onKeyDown={key} onClick={(e) => e.stopPropagation()}>
      <input ref={input} class="inp histq" type="text" role="combobox" aria-expanded={rows.length > 0} aria-controls={id} aria-autocomplete="list" aria-describedby={`${id}-note`}
        aria-activedescendant={row ? `${id}-${at}` : undefined} aria-label="Run a script" placeholder="Run a script. Words after its name go with it"
        spellcheck={false} autocomplete="off" autocapitalize="off" value={q} onInput={(e) => { setI(0); setNote(null); early.current = null; setQ(e.currentTarget.value); }}
        onCompositionStart={() => { composing.current = true; }} onCompositionEnd={(e) => { composing.current = false; setI(0); setQ(e.currentTarget.value); }} />
      {closed
        ? <EmptyPanel size="compact" icon="folder" title={closed.title} body={closed.body} actions={closed.library ? <Button size="sm" onClick={p.onLibrary}>Open in Library</Button> : undefined} />
        : <>
          <div class="histn" role="status" hidden={!status}>{!got && <Spinner />}{status}</div>
          {got && !all.length && <EmptyPanel size="compact" icon="play" title="No scripts here yet" body={outside ? "This terminal is outside your workspace folder, the only place Terminal can look, and there is nothing to run in that folder." : "Terminal looks for package.json, a Makefile, a justfile, Cargo.toml and files like them, in this folder and the ones above it."} />}
          <div class="histlist" id={id} ref={list} role="listbox" aria-label="Scripts" hidden={!rows.length}>
            {parts.map((g) => (
              <div key={g.title} role="group" aria-label={g.title || "Scripts"}>
                {g.title && <div class="pgroup" aria-hidden="true">{g.title}</div>}
                {g.rows.map((r) => drawn(r, !g.files))}
              </div>
            ))}
          </div>
          {p.watches && rows.length > 0 && !p.busy && !outside && (
            <div class="pwatch"><Checkbox checked={watch} onChange={setWatch} label="Run it again when a file changes" />{no && <span class="histn" role="status">{no}</span>}</div>
          )}
        </>}
      <div class="histfoot" id={`${id}-note`}>
        {row && <>
          <span><Kbd>{formatShortcut("Enter")}</Kbd> {row.c.needs && !row.args ? "put it at the prompt" : "run"}{inTab(row) ? " in a new tab" : ""}</span>
          {!(row.c.needs && !row.args) && <span><Kbd>{formatShortcut("Alt+Enter")}</Kbd> edit first</span>}
          {p.full && !outside && <span><Kbd>{formatShortcut("Mod+Enter")}</Kbd> run beside</span>}
        </>}
        <span><Kbd>esc</Kbd> close</span>
      </div>
    </div>
  );
}
