// Labs: Run a script. What the project can run, from its own files: search, arrows and Enter, like the snippets and the history.
// Every row shows the exact command, and the foot says what Enter will do with the one that is picked. scriptsLab.tsx acts on it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Kbd, LinkButton, Spinner, ago, formatShortcut, useFocusScope } from "@mini/kit";
import type { Ran, ScriptRow, Scripts } from "./projectRead";
import "./scripts.css";

/** What the last run came to, in words: never a colour alone. */
export function ranWords(r: Ran, now = Date.now()): string {
  if (r.state === "running") return "Running now";
  const when = ago(r.at, now), then = when === "Just now" ? "just now" : when === "Yesterday" ? "yesterday" : when;
  if (r.state === "started") return `Started ${then}`;
  return r.exit === null ? `Stopped ${then}` : r.exit === 0 ? `Passed ${then}` : `Failed ${then}`;
}

const MAX_LATELY = 5;
/** `files`: the title names the file, and its folder when there are several. */
export interface ScriptGroup { title: string; files?: boolean; rows: ScriptRow[] }

/** Where a folder is, for the eye: "packages/web", or the workspace folder. */
const folderWords = (dir: string): string => dir || "the workspace folder";

/** What ran lately first, the newest on top; then file by file, named only when there is more than one. */
export function groupScripts(rows: readonly ScriptRow[], ran: (r: ScriptRow) => Ran | undefined): ScriptGroup[] {
  const lately = rows.filter((r) => ran(r)).sort((a, b) => (ran(b)?.at ?? 0) - (ran(a)?.at ?? 0)).slice(0, MAX_LATELY);
  const files = new Map<string, ScriptGroup>(), folders = new Set(rows.map((r) => r.dir));
  for (const r of rows) {
    if (lately.includes(r)) continue;
    const key = `${r.dir}\n${r.file}`, title = folders.size > 1 ? `${r.file} in ${folderWords(r.dir)}` : r.file;
    const group = files.get(key) ?? { title, files: true, rows: [] };
    group.rows.push(r);
    files.set(key, group);
  }
  const out = [...(lately.length ? [{ title: "Run lately", rows: lately }] : []), ...files.values()];
  const only = new Set(rows.map((r) => `${r.dir}\n${r.file}`)).size < 2 && !lately.length;
  return only ? out.map((g) => ({ ...g, title: "" })) : out;
}

/** "test", or "cart: test" when the list has several projects' scripts. */
export const scriptName = (r: ScriptRow): string => (r.project ? `${r.project}: ${r.name}` : r.name);

/** The rows that hold every word, those named so first. Then the files no longer matter, so there are no groups. */
export function searchScripts(rows: readonly ScriptRow[], query: string): ScriptRow[] {
  const q = query.trim().toLowerCase(), words = q.split(/\s+/);
  const rank = (r: ScriptRow) => { const name = r.name.toLowerCase(); return name === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : 3; };
  return rows.filter((r) => { const all = `${scriptName(r)} ${r.command} ${r.about ?? ""}`.toLowerCase(); return words.every((w) => all.includes(w)); }).sort((a, b) => rank(a) - rank(b));
}

const NOT_READ = {
  blocked: "Terminal is not allowed to look in your workspace folder, so it can't list the scripts there. You can allow it on Terminal's page in the Library.",
  nofolder: "This workspace has no folder, so there are no scripts to list.",
  failed: "Could not read your workspace folder.",
} as const;

export function ScriptPicker(props: {
  /** Undefined while the files are read. */
  found: Scripts | undefined;
  ran(row: ScriptRow): Ran | undefined;
  /** It would run in the session in front; else in a new tab in its folder. */
  inPlace(row: ScriptRow): boolean;
  /** `run`: press Enter after it. Otherwise it waits at the prompt. */
  onPick(row: ScriptRow, run: boolean): void;
  onRetry(): void;
  onLibrary(): void;
  onClose(): void;
}) {
  const { found } = props;
  const [q, setQ] = useState("");
  const [i, paintPick] = useState(0);
  const picked = useRef(0);
  const setI = (n: number) => { picked.current = n; paintPick(n); };
  const settled = useRef(false), composing = useRef(false);
  const input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null);
  useFocusScope(root, { trap: true, restore: false, autofocus: false });
  useLayoutEffect(() => { input.current?.focus(); }, []);
  const all = found?.at === "list" ? found.rows : [];
  const grouped = (query: string): ScriptGroup[] => (query.trim() ? [{ title: "", rows: searchScripts(all, query) }] : groupScripts(all, props.ran));
  const groups = useMemo(() => grouped(q), [found, q]);
  const rows = groups.flatMap((g) => g.rows);
  const at = Math.max(0, Math.min(i, rows.length - 1)), active = rows[at];
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [at, groups]);

  const pick = (row: ScriptRow | undefined, run: boolean) => {
    if (!row || settled.current || composing.current) return;
    settled.current = true;
    props.onPick(row, run && !row.needs);
  };
  const key = (e: KeyboardEvent) => {
    if (settled.current || composing.current || e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) { settled.current = true; props.onClose(); } return; }
    if (e.target !== input.current || (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Enter")) return;
    e.preventDefault();
    const query = input.current?.value ?? q;
    const now = query === q ? rows : grouped(query).flatMap((g) => g.rows);
    const n = Math.max(0, Math.min(picked.current, now.length - 1));
    if (e.key === "Enter") { if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.shiftKey) pick(now[n], !e.altKey); }
    else setI(Math.max(0, Math.min(now.length - 1, n + (e.key === "ArrowDown" ? 1 : -1))));
  };

  const outside = found?.at === "list" && found.cwd === null;
  const status = !found ? "Looking for scripts…"
    : found.at !== "list" ? NOT_READ[found.at]
    : !all.length ? (outside ? "This terminal is outside your workspace folder, the only place Terminal can look for scripts, and there are none in that folder." : "No scripts here yet. Terminal looks for package.json, a Makefile, a justfile, Cargo.toml and files like them.")
    : !rows.length ? `No scripts match “${q.trim()}”.`
    : outside ? "This terminal is outside your workspace folder, so these are the scripts of that folder. They run there, in a new tab."
    : `${rows.length} script${rows.length === 1 ? "" : "s"}`;
  const folders = new Set(all.map((r) => r.dir)).size;
  let n = -1;
  return (
    <div ref={root} class="histpick scriptpick" role="dialog" aria-label="Run a script" onKeyDown={key} onClick={(e) => e.stopPropagation()}>
      <input ref={input} class="inp histq" type="text" role="combobox" aria-expanded={rows.length > 0} aria-controls="script-list" aria-autocomplete="list" aria-describedby="script-foot"
        aria-activedescendant={active ? `script-o-${at}` : undefined} aria-label="Search this project's scripts" placeholder="Search this project's scripts" spellcheck={false} autocomplete="off"
        value={q} onInput={(e) => { setI(0); setQ(e.currentTarget.value); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={(e) => { composing.current = false; setI(0); setQ(e.currentTarget.value); }} />
      <div class="histn" role="status">{!found && <Spinner />}{status}</div>
      {found?.at === "blocked" && <div><Button size="sm" onClick={props.onLibrary}>Open in Library</Button></div>}
      {found?.at === "failed" && <div><Button size="sm" icon="refresh" onClick={props.onRetry}>Try again</Button></div>}
      <div class="histlist" id="script-list" ref={list} role="listbox" aria-label="Scripts" hidden={!rows.length}>
        {groups.map((g) => (
          // biome-ignore lint/a11y/useSemanticElements: a listbox holds its options in groups, which a fieldset is not
          <div key={g.title} role="group" aria-label={g.title || "Scripts"}>
            {g.title && <div class="scripthead" aria-hidden="true">{g.title}</div>}
            {g.rows.map((r) => {
              const k = ++n, ran = props.ran(r);
              return (
                // biome-ignore lint/a11y/useKeyWithClickEvents: the arrows and Enter work from the search field, which keeps the focus
                // biome-ignore lint/a11y/useFocusableInteractive: the same; the field names this row with aria-activedescendant
                <div key={r.id} id={`script-o-${k}`} class="hrow scriptrow" role="option" aria-selected={k === at}
                  onMouseMove={() => { if (input.current?.value === q && k !== at) setI(k); }} onClick={() => { if (input.current?.value === q) pick(r, true); }}>
                  <span class="scriptname"><b>{scriptName(r)}</b>{!g.files && folders > 1 && !r.project && <span>in {folderWords(r.dir)}</span>}{r.needs && <span>needs {r.needs}</span>}{ran && <span class={ran.state === "ended" && ran.exit ? "bad" : ""} title={ran.exit ? `Exit code ${ran.exit}` : undefined}>{ranWords(ran)}</span>}</span>
                  <span class="scriptcmd"><code class="cmd" title={r.command}>{r.command}</code>{r.about && <span title={r.about}>{r.about}</span>}</span>
                  {/* The arrows pick a row; Tab then reaches that row's own button, not every row's. */}
                  <LinkButton tabIndex={k === at ? 0 : -1} onClick={(e) => { e.stopPropagation(); pick(r, false); }}>Edit first</LinkButton>
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <div class="histfoot" id="script-foot">
        {active && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> {active.needs ? "put it at the prompt" : "run"}{props.inPlace(active) ? "" : " in a new tab"} {!active.needs && <><Kbd>{formatShortcut("Alt+Enter")}</Kbd> edit first </>}</>}
        <Kbd>esc</Kbd> close
      </div>
    </div>
  );
}
