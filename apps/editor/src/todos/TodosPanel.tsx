/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the field over it keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the panel, from the field that has the focus */
// To-dos in your code (Labs, `labsCodeTodos`): every one of the folder in one list, in the look of Find in files. When each was written
// is asked of git for the rows on screen only.
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, EmptyPanel, formatShortcut, Icon, Kbd, Segmented, Spinner, useExit, useFocusScope } from "@mini/kit";
import { mini } from "@mini/sdk";
import { fileIcon } from "../fileIcon";
import { useGiveBack } from "../keyboard";
import { ago } from "../linestory/words";
import { basename, dirname } from "../paths";
import { isShared } from "../tasks/done";
import { Dot } from "../tasks/TaskChip";
import type { Snap, TodoDesk } from "./desk";
import { countWords, isOld, MOST_AGES, type Order, type Row, sorted } from "./model";

/** Rows drawn at once; typing finds the rest. */
const MAX_ROWS = 300;

export function TodosPanel({ desk, snap }: { desk: TodoDesk; snap: Snap }) {
  const { rows, scanned, reading, failed, ages, noAges, making } = snap;
  const [q, setQ] = useState(""), [order, setOrder] = useState<Order>("file"), [at, setAt] = useState<string | null>(null), [ticks, setTicks] = useState<ReadonlySet<string>>(new Set()), id = useId();
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  useExit(root);
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useLayoutEffect(() => { input.current?.focus(); }, []);

  const found = useMemo(() => sorted(rows, q, order, ages), [rows, q, order, order === "old" ? ages : null]), shown = found.slice(0, MAX_ROWS);
  const i = Math.max(0, shown.findIndex((r) => r.id === at)), on = shown[i], picked = rows.filter((r) => ticks.has(r.id) && !r.held);
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [on?.id, order]);
  // When they were written: the rows on screen, or, to find the oldest, as many as git is asked for.
  const byId = useRef(new Map<string, Row>()); byId.current = new Map(shown.map((r) => [r.id, r]));
  const stamp = shown.map((r) => r.id).join();
  useEffect(() => {
    if (order === "old" && !reading) void desk.date(rows.slice(0, MOST_AGES));
    const box = list.current;
    if (!box || typeof IntersectionObserver === "undefined") { void desk.date(shown.slice(0, 40)); return; }
    const seen = new IntersectionObserver((all) => { void desk.date(all.flatMap((e) => (e.isIntersecting && e.target instanceof HTMLElement ? byId.current.get(e.target.dataset.row ?? "") ?? [] : []))); }, { root: box });
    for (const el of box.querySelectorAll("[data-row]")) seen.observe(el);
    return () => seen.disconnect();
  }, [stamp, order, reading, desk]);

  const tick = (r = on) => { if (!r || r.held || making) return; setTicks((t) => { const next = new Set(t); if (!next.delete(r.id)) next.add(r.id); return next; }); };
  const make = (all: readonly Row[]) => { input.current?.focus(); void desk.makeRows(all).then(() => setTicks(new Set())); };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); desk.closeList(); return; }
    if (e.target !== input.current || !shown.length) return;
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : e.key === "PageDown" ? i + 10 : e.key === "PageUp" ? i - 10 : null;
    if (to !== null) { e.preventDefault(); setAt(shown[Math.max(0, Math.min(shown.length - 1, to))]?.id ?? null); }
    else if (e.key === "Enter") { e.preventDefault(); if (e.repeat) return; if (e.metaKey || e.ctrlKey) tick(); else if (on) desk.go(on); }
  };
  const stands = on?.held && desk.stands(on.held.id), where = desk.where(), now = Date.now();
  const when = (r: Row): string => { const a = ages.get(r.id); return a === undefined ? "" : a === null ? "not committed yet" : isOld(a, now) ? ago(a, now) : "in the last hour"; };
  let file = "";
  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={desk.closeList} />
      <div ref={root} class="qo fif td" role="dialog" aria-label="To-dos in the code" aria-busy={reading || making > 0} onKeyDown={key}>
        <div class="qo-in">{reading ? <Spinner size={14} color="var(--muted)" /> : <Icon name="list" size={14} />}
          <input ref={input} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={on ? `${id}-${i}` : undefined} aria-label="Find a to-do in the code" placeholder="To-dos in the code" value={q} spellcheck={false} autocomplete="off"
            onInput={(e) => { setQ(e.currentTarget.value); setAt(null); }} />
          {!noAges && rows.length > 1 && <Segmented kind="choice" label="Order" items={[{ value: "file", label: "By file" }, { value: "old", label: "Oldest first" }]} value={order} onChange={(o) => { setOrder(o); setAt(null); }} />}</div>
        <div class="fif-status" role="status">{scanned && !reading && rows.length > 0 && <>{countWords(rows)}{picked.length > 0 && <>. {picked.length} ticked</>}{order === "old" && rows.length > MOST_AGES && <>. git was asked about the first {MOST_AGES}</>}{scanned.note && <>. {scanned.note}</>}</>}
          {reading && <>Reading the folder{scanned && scanned.total > 0 ? `, ${scanned.read.toLocaleString("en-US")} of ${scanned.total.toLocaleString("en-US")} files` : ""}…</>}</div>
        <span class="sr-only" role="status">{!q.trim() || !rows.length ? "" : found.length ? `${found.length.toLocaleString("en-US")} found` : `No to-do matches “${q.trim()}”.`}</span>
        <div ref={list} class="qo-list" id={id} role="listbox" aria-label="To-dos" aria-multiselectable="true">
          {shown.map((r, n) => {
            const name = basename(r.path), head = order === "file" && r.path !== file, s = r.held && desk.stands(r.held.id), line = `line ${r.todo.line.toLocaleString("en-US")}`, said = when(r);
            file = r.path;
            return [
              head && <div key={r.path} class="fif-file head" role="presentation" title={r.path}><Icon name={fileIcon(name)} size={14} /><span class="n">{name}</span><span class="d">{dirname(r.path)}</span></div>,
              <div key={r.id} id={`${id}-${n}`} data-row={r.id} class="td-row" role="option" aria-selected={n === i} aria-checked={r.held ? undefined : ticks.has(r.id)} title={r.path}
                aria-label={[r.words, `${name}, ${line}`, said, s && (s.done || s.words === "On your board" ? s.words : `on your board: ${s.words}`)].filter(Boolean).join(", ")} onMouseMove={() => { if (n !== i) setAt(r.id); }} onClick={() => desk.go(r)}>
                {r.held ? <span class={`td-held${snap.fresh.has(r.held.id) ? " fresh" : ""}`}><Dot id={r.held.id} /></span>
                  : <span class="td-tick" aria-hidden="true" onClick={(e) => { e.stopPropagation(); setAt(r.id); tick(r); input.current?.focus(); }}><span class="mini-check rep-tick"><span class="box" data-checked={ticks.has(r.id) ? "" : undefined}>{ticks.has(r.id) && <Icon name="check" size={11} />}</span></span></span>}
                <span class="td-w">{r.words}</span>
                {s && <span class="td-s">{s.words}</span>}
                <span class="td-l">{order === "file" ? line : `${name}, ${line}`}</span>
                {!noAges && <span class="td-when" data-in={said ? "" : undefined}>{said}</span>}
              </div>,
            ];
          })}
          {failed && <EmptyPanel size="compact" kind="error" title="Could not read the folder" body={failed} />}
          {!failed && !reading && scanned && !rows.length && <EmptyPanel size="compact" icon="check" title="No to-dos in the code" body={`Comments that begin with TODO, FIXME, HACK or XXX are listed here.${scanned.note ? ` ${scanned.note}` : ""}`} />}
          {rows.length > 0 && !found.length && <EmptyPanel size="inline" icon={null} title={`No to-do matches “${q.trim()}”.`} />}
          {found.length > shown.length && <EmptyPanel size="inline" icon={null} title={`The first ${MAX_ROWS} of ${found.length.toLocaleString("en-US")}. Type to find the rest.`} />}
        </div>
        <div class="qo-foot">
          {on && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> go there {!on.held && <><Kbd>{formatShortcut("Mod+Enter")}</Kbd> tick </>}</>}<Kbd>esc</Kbd> close
          <span class="td-acts">
            {making > 0 ? <Button size="sm" disabled>{making > 1 ? `Making ${making} tasks…` : "Making the task…"}</Button>
              : picked.length ? <Button size="sm" kind="primary" title={picked.length > 1 ? `${where} Mini asks about each one, unless you chose an app for new tasks.` : where} onClick={() => make(picked)}>{picked.length === 1 ? "Make 1 task" : `Make ${picked.length} tasks`}</Button>
              : stands?.done && on?.held ? <Button size="sm" title={`Takes “${on.words}” out of ${basename(on.path)}`} onClick={() => { if (on.held) void desk.takeOut(on.held.id); }}>Take the comment out</Button>
              : on && !on.held && <Button size="sm" title={where} onClick={() => make([on])}>Make a task</Button>}
          </span>
          {isShared(mini.context) && (picked.length > 0 || (on && !on.held)) && <span class="td-where">{where}</span>}
        </div>
      </div>
    </>
  );
}
