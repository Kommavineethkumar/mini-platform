/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the list keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the list, which has the focus */
/** biome-ignore-all lint/a11y/useSemanticElements: a group of options inside a listbox, not a set of form fields */
/** biome-ignore-all lint/a11y/noStaticElementInteractions: a press outside closes the list, as in Quick open; Escape is its key */
// Every use of a name, or the places it may be defined: where it is defined first, then each file, with the chosen place shown
// beside the list. The file being edited is not moved until one is gone to, so Escape has nothing to undo.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Checkbox, EmptyPanel, Icon, IconButton, Kbd, Spinner, formatShortcut, useFocusScope, useExit } from "@mini/kit";
import { FileName } from "../fileName";
import { Marked } from "../FindInFiles";
import { fileIcon } from "../fileIcon";
import { useGiveBack } from "../keyboard";
import { basename, dirname } from "../paths";
import { matchInSight } from "../search";
import { askUses } from "./askPlaces";
import { byWords, progressWords } from "./cards";
import { KIND_WORD, type Place, isTestPath } from "./model";
import { Preview } from "./Preview";
import type { Panel, Names } from "./useNames";
import { arrange } from "./uses";

/** Rows drawn at once; the arrow keys draw more as they near the end. */
const STEP = 300;
/** What was ticked last, kept while the Editor is open. */
const memory = { quiet: false };
interface Row { path: string; line: number; col: number; text: string; ranges: [number, number][]; def?: Place; set?: boolean }

export function UsesPanel({ panel, names, front }: { panel: Extract<Panel, { kind: "uses" | "places" }>; names: Names; /** The file being edited: its name needs no folder. */ front: string | null }) {
  const [u, setU] = useState(panel.live.now), places = panel.kind === "places";
  useEffect(() => { setU(panel.live.now()); return panel.live.subscribe(setU); }, [panel]);
  const [quiet, paintQuiet] = useState(memory.quiet), setQuiet = (on: boolean) => { memory.quiet = on; paintQuiet(on); };
  const got = useMemo(() => { const a = arrange(u.files, u.defs, quiet); return u.beside ? { ...a, files: [...a.files, ...u.beside] } : a; }, [u, quiet]);
  const rows = useMemo((): Row[] => [...got.defs.map((d) => ({ ...d, def: d })), ...got.files.flatMap((f) => f.lines.map((l) => ({ path: f.path, ...l })))], [got]);
  // The row that is chosen stays chosen as more are found around it.
  const [at, setAt] = useState<string | null>(null), keyOf = (r: Row) => `${r.path}:${r.line}${r.def ? ":d" : ""}`;
  const found = at === null ? -1 : rows.findIndex((r) => keyOf(r) === at), i = found >= 0 ? found : Math.min(0, rows.length - 1), here = rows[i];
  const [room, setRoom] = useState(STEP);
  const list = useRef<HTMLDivElement>(null), root = useRef<HTMLDivElement>(null), id = useId();
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useExit(root);
  useLayoutEffect(() => { list.current?.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => { if (i + 40 > room) setRoom(i + STEP); list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [i, room]);

  // How many letters of a line fit in the list, so the name is in sight on every row.
  const [letters, setLetters] = useState(Infinity), any = rows.length > 0;
  useLayoutEffect(() => {
    const el = list.current;
    if (!el || !any || typeof ResizeObserver === "undefined") return;
    const fit = () => { const row = el.querySelector<HTMLElement>(".fif-hit .tx"), size = row && parseFloat(getComputedStyle(row).fontSize) * 0.61; if (row && size) setLetters(Math.max(12, Math.floor((el.getBoundingClientRect().right - row.getBoundingClientRect().left) / size) - 3)); };
    const seen = new ResizeObserver(fit);
    seen.observe(el);
    return () => seen.disconnect();
  }, [any]);

  const move = (n: number) => { const r = rows[Math.max(0, Math.min(rows.length - 1, n))]; if (r) setAt(keyOf(r)); };
  const go = (r: Row | undefined) => { if (r) names.goTo({ path: r.path, line: r.line, col: r.col, text: r.text }); };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented) return;
    if (e.key === "Escape") { e.preventDefault(); names.close(); return; }
    if (e.target !== list.current) return;
    const page = Math.max(1, Math.floor((list.current?.clientHeight ?? 280) / 26) - 1);
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "PageDown" ? i + page : e.key === "PageUp" ? i - page : e.key === "Home" ? 0 : e.key === "End" ? rows.length - 1 : null;
    if (to !== null) { e.preventDefault(); move(to); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat) go(here); }
  };

  const n = got.files.reduce((sum, f) => sum + f.lines.length, 0), busy = u.progress, some = n.toLocaleString();
  const status = places ? `${rows.length} places it may be defined`
    : busy && !n ? "" : `${some} ${n === 1 ? "line uses" : "lines use"} it${got.files.length > 1 ? ` in ${got.files.length.toLocaleString()} files` : ""}`;
  let row = 0;
  const line = (r: Row) => {
    const at = row++;
    if (at >= room) return null;
    return (
      <div key={keyOf(r)} id={`${id}-${at}`} class="fif-hit" role="option" aria-selected={at === i} aria-label={`${basename(r.path)} line ${r.line}: ${r.text}${r.set ? ", given a value here" : ""}`} onMouseMove={() => { if (at !== i) move(at); }} onClick={() => go(r)}>
        <span class="ln">{r.line}</span><span class="tx">{r.ranges.length ? <Marked {...matchInSight(r.text, r.ranges, letters)} /> : r.text}</span>{r.set && <span class="set">given a value</span>}
      </div>
    );
  };
  // Tests stand after the rest, under a heading of their own once there is a rest.
  const firstTest = got.files.findIndex((f) => f.path !== front && isTestPath(f.path)), testsAt = firstTest > 0 ? firstTest : -1, besideAt = u.beside ? got.files.length - u.beside.length : -1;
  const head = (path: string, extra?: string) => <div class="fif-file head" aria-hidden="true" title={path}><Icon name={fileIcon(basename(path))} size={14} /><span class="n"><FileName name={basename(path)} /></span><span class="d">{path === front ? "this file" : dirname(path)}</span>{extra && <span class="c">{extra}</span>}</div>;
  return (
    <>
      <div class="qo-scrim" onClick={() => names.close()} />
      <div ref={root} class="qo fif names" role="dialog" aria-label={places ? `Where ${panel.name} is defined` : `Uses of ${u.name}`} onKeyDown={key}>
        <div class="qo-in">
          {busy ? <Spinner size={14} color="var(--muted)" /> : <Icon name={places ? "code" : "list"} size={14} />}
          <h2 class="names-title">{places ? <><b>{panel.name}</b> is defined in more than one place</> : <>Uses of <b>{u.name}</b></>}</h2>
          <span class="names-count" role="status">{!busy && !places ? status : ""}</span>
          <IconButton icon="x" size={14} label="Close" onClick={() => names.close()} />
        </div>
        {!u.asking && <div class="names-by" role="status"><span>{byWords(u.by)}{/\.$/.test(byWords(u.by)) ? "" : "."}</span>{u.late && <Button size="sm" onClick={() => { u.late?.show(); list.current?.focus({ preventScroll: true }); }}>{`Show the exact ${u.late.places.toLocaleString()} from ${u.late.program}`}</Button>}</div>}
        <div class="names-both">
          <div ref={list} class="qo-list" id={id} role="listbox" tabIndex={0} aria-label={places ? "Places" : "Uses"} aria-activedescendant={i >= 0 ? `${id}-${i}` : undefined}>
            {got.defs.length > 0 && got.defs.map((d, k) => {
              const r = rows[k], sub = d.kind ? (d.owner ? `${KIND_WORD[d.kind]} of ${d.owner}` : KIND_WORD[d.kind]) : "";
              const same = got.defs[k - 1]?.path === d.path;
              return r && k < room && <div key={keyOf(r)} role="group" aria-label={`${basename(d.path)}, ${sub}`}>{!same && head(d.path, places ? sub : `defined here${sub ? `, ${sub}` : ""}`)}{line(r)}</div>;
            })}
            {got.files.map((f, k) => row < room && <div key={f.path} role="group" aria-label={f.path}>{k === besideAt ? <p class="names-tests">{`Found by its import, in ${u.beside?.length === 1 ? "a file" : "files"} that ${u.by && "program" in u.by ? u.by.program : "Code help"} does not read`}</p> : k === testsAt && <p class="names-tests">In tests</p>}{head(f.path, `${f.lines.length}${f.more ? "+" : ""}`)}{f.lines.map((l) => line({ path: f.path, ...l }))}</div>)}
            {busy && <EmptyPanel size="inline" icon={null} title={u.asking ? `Asking ${u.asking}…` : progressWords(busy)} />}
            {!busy && u.left && u.more && <div class="names-more"><Button size="sm" onClick={() => { u.more?.(); list.current?.focus({ preventScroll: true }); }}>{`Show ${Math.min(200, u.left).toLocaleString()} more`}</Button><span>{`${u.left.toLocaleString()} not listed yet`}</span></div>}
            {!busy && !places && !n && <EmptyPanel size="inline" icon={null} title={got.hidden ? "Only used in comments and strings." : got.defs.length ? "Nothing else uses it." : `No uses of “${u.name}” in this folder.`} />}
            {!busy && u.scope === "file" && n > 0 && <EmptyPanel size="inline" icon={null} title="Only this file can use this name." />}
            {!busy && u.note && <EmptyPanel size="inline" icon={null} title={u.note} />}
          </div>
          <Preview at={here ? { path: here.path, line: here.line, col: here.col, length: panel.name.replace(/^[.#]/, "").length } : null} read={async (p) => (await names.engine()).folder.read(p)} />
        </div>
        <div class="qo-foot"><span class="keys"><Kbd>↑↓</Kbd> look <Kbd>{formatShortcut("Enter")}</Kbd> go there <Kbd>esc</Kbd> back</span>
          {(got.hidden > 0 || quiet) && !places && <span class="names-quiet"><Checkbox checked={quiet} onChange={(on) => { setQuiet(on); list.current?.focus({ preventScroll: true }); }} label={quiet ? "Comments and strings" : `Comments and strings (${got.hidden.toLocaleString()})`} /></span>}
          {!busy && !places && n > 0 && <Button size="sm" icon="agent" title="Hand the Agent this exact list, with a request you finish. Nothing is sent until you do." onClick={() => names.ask(askUses({ ...u, files: got.files }))}>Ask the Agent</Button>}
        </div>
      </div>
    </>
  );
}
