/** biome-ignore-all lint/a11y/useFocusableInteractive: a listbox with aria-activedescendant: the field over it keeps the focus, its rows never take it */
/** biome-ignore-all lint/a11y/useKeyWithClickEvents: every key is handled on the panel, from the field that has the focus */
// The code of a task (Labs, `labsTask`): the open tasks of the board in front, to take one in hand or to put lines in one. In the look
// of Quick open.
import { useEffect, useId, useMemo, useRef, useState } from "preact/hooks";
import { EmptyPanel, formatShortcut, Icon, Kbd, useExit, useFocusScope } from "@mini/kit";
import { useGiveBack } from "../keyboard";
import { type BoardTask, dueWords } from "./board";
import type { TaskDesk } from "./desk";
import { linesWords } from "./model";
import { Dot, useSnap } from "./TaskChip";

/** Rows drawn at once; typing finds the rest. */
const MAX_ROWS = 100, MAX_TITLE = 200;

export function TaskPicker({ desk }: { desk: TaskDesk }) {
  const { board, panel, now, busy } = useSnap(desk), add = panel?.kind === "pick" ? panel.add : undefined;
  const [q, setQ] = useState(""), [at, setAt] = useState(0), id = useId();
  const root = useRef<HTMLDivElement>(null), input = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  useExit(root);
  useFocusScope(root, { trap: true, autofocus: false, restore: false });
  useGiveBack(root);
  useEffect(() => { input.current?.focus(); }, []);
  const typed = q.replace(/\s+/g, " ").trim(), words = typed.toLowerCase().split(" ").filter(Boolean);
  const open = useMemo(() => (board?.kind === "tasks" ? board.tasks.filter((t) => !t.done) : []), [board]);
  const found = open.filter((t) => { const all = `${t.title} ${t.column}`.toLowerCase(); return words.every((w) => all.includes(w)); }), rows = found.slice(0, MAX_ROWS);
  // The last row makes one, unless there is one of that name.
  const make = board?.kind === "tasks" && !!typed && typed.length <= MAX_TITLE && !open.some((t) => t.title.toLowerCase() === typed.toLowerCase());
  const total = rows.length + (make ? 1 : 0), i = Math.min(at, total - 1), active = i >= 0 ? `${id}-${i}` : undefined;
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView?.({ block: "nearest" }); }, [active, rows[i]?.id]);

  const pick = (n: number) => { if (busy) return; const t = rows[n]; if (t) desk.pick(t); else if (make) void desk.makeTask(typed); };
  const key = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); desk.closePanel(); return; }
    if (e.target !== input.current) return;
    const to = e.key === "ArrowDown" ? i + 1 : e.key === "ArrowUp" ? i - 1 : null;
    if (to !== null) { e.preventDefault(); setAt(Math.max(0, Math.min(total - 1, to))); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat && i >= 0) pick(i); }
  };
  const sub = (t: BoardTask) => [t.column, t.due && dueWords(t.due, Date.now())].filter(Boolean).join(", ");
  const title = add ? `Add ${linesWords(add.lines)} to a task` : "Work on a task";
  return (
    <>
      <div class="qo-scrim" aria-hidden="true" onClick={desk.closePanel} />
      <div ref={root} class="qo tk-pick" role="dialog" aria-label={title} aria-busy={busy} onKeyDown={key}>
        <div class="qo-in"><Icon name="kanban" size={14} /><input ref={input} role="combobox" aria-expanded="true" aria-controls={id} aria-activedescendant={active} aria-label={title} placeholder={title} value={q} spellcheck={false} autocomplete="off"
          onInput={(e) => { setQ(e.currentTarget.value); setAt(0); }} /></div>
        {board?.kind === "none" && <EmptyPanel size="compact" icon="info" title={board.why} body={board.todo} action={{ label: "Try again", icon: "refresh", onClick: () => { input.current?.focus(); void desk.look(true); } }} />}
        <div ref={list} class="qo-list" id={id} role="listbox" aria-label="Open tasks">
          {rows.map((t, n) => (
            <div key={t.id} id={`${id}-${n}`} class="res" role="option" aria-selected={n === i} title={t.title} onMouseMove={() => { if (n !== i) setAt(n); }} onClick={() => pick(n)}>
              <Dot id={t.id} /><span class="n">{t.title}</span><span class="tk-d">{sub(t)}</span>{t.id === now?.id && <span class="at">In hand</span>}
            </div>
          ))}
          {make && (
            <div id={`${id}-${rows.length}`} class="res" role="option" aria-selected={i === rows.length} onMouseMove={() => { if (i !== rows.length) setAt(rows.length); }} onClick={() => pick(rows.length)}>
              <Icon name="plus" size={14} /><span class="n">Make a new task: {typed}</span>
            </div>
          )}
        </div>
        {(!board || board.kind === "asking") && <EmptyPanel size="inline" icon={null} title="Asking Board for its tasks…" />}
        {board?.kind === "tasks" && !rows.length && <EmptyPanel size="inline" icon={null} title={open.length ? `No open task matches “${typed}”.` : "There are no open tasks on this board. Type a title to make one."} announce />}
        {found.length > rows.length && <EmptyPanel size="inline" icon={null} title={`The first ${MAX_ROWS} of ${found.length}. Type to find the rest.`} />}
        <div class="qo-foot">{total > 0 && <><Kbd>↑↓</Kbd> move <Kbd>{formatShortcut("Enter")}</Kbd> pick </>}<Kbd>esc</Kbd> close</div>
      </div>
    </>
  );
}
