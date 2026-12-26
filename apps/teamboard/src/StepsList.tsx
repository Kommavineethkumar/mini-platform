// Steps in a task, in its sheet: the "- [ ]" lines of its notes as a list to tick, add to, rename, reorder and delete. Each
// change is saved by itself at once (stepSave.ts) and leaves unsaved typing in the sheet as it is. steps.ts reads and writes
// the notes; the notes box below shows the same lines.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { formatShortcut, Button, Checkbox, Icon, IconButton, MenuItem, MenuSep, Popover, modPressed, useFocusScope } from "@mini/kit";
import type { Task } from "./core";
import type { BoardApi } from "./portal";
import { saveStep, tooLong } from "./stepSave";
import { PASTE_MAX, beside, changeSteps, countWords, keyOf, listLines, pastedSteps, quoteStep, rowKey, stepsOf } from "./steps";
import type { NewStep, Step, StepChange } from "./steps";
import { UNDO_MS } from "./undo";
import "./steps.css";

const CHANGED = "Someone changed this step in the meantime, so nothing was saved.";
const FULL = "These notes are full. Shorten them to make room for more steps.";
const STILL_HERE = "Your change is still here: press Save to try again.";

export interface StepsInput {
  api: Pick<BoardApi, "updateTask" | "task">;
  task: Task;
  canEdit: boolean;
  /** The notes as the sheet has them, with unsaved typing, and as they were before that typing. */
  notes: () => string;
  base: () => string;
  put: (notes: string, base: string) => void;
  /** False while the sheet is being saved, closed or asked about. */
  ready: () => boolean;
  /** Why a change is not saved by itself but waits for Save, or null. */
  hold: string | null;
  onSaved: (t: Task) => void;
}
interface Past { change: StepChange; was: string; made: string }
interface Note { text: string; undo: boolean }
export interface Steps {
  run: (change: StepChange, say: string, show?: boolean) => boolean;
  undo: () => boolean;
  canUndo: boolean;
  note: Note | null;
  problem: string | null;
  said: string;
  adding: boolean;
  setAdding: (on: boolean) => void;
  /** Takes up the words in an open field, before the sheet closes or saves. */
  finishField: () => void;
  field: { current: (() => void) | null };
  busy: () => boolean;
  /** Runs once nothing is being saved. */
  whenIdle: (then: () => void) => void;
  /** Whether the sheet's task is older than what was just saved here. */
  ahead: (t: Task) => boolean;
}

export function useSteps(input: StepsInput): Steps {
  const p = useRef(input);
  p.current = input;
  const [note, setNote] = useState<Note | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const [adding, setAdding] = useState(false);
  const past = useRef<Past[]>([]);
  const newest = useRef(input.task);
  if (input.task.updatedAt >= newest.current.updatedAt && input.task.notes !== newest.current.notes) newest.current = input.task;
  const saved = useRef<Task | null>(null);
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  /** Grows when a save fails: what was waiting behind it stays in the sheet, unsaved. */
  const round = useRef(0);
  /** The sheet's base with only the confirmed changes in it. */
  const trusted = useRef(input.base());
  const waiting = useRef<(() => void)[]>([]);
  const field = useRef<(() => void) | null>(null);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    if (!note?.undo) return;
    const t = window.setTimeout(() => setNote((n) => (n === note ? null : n)), UNDO_MS);
    return () => window.clearTimeout(t);
  }, [note]);
  const say = (words: string) => setSaid((s) => (s === words ? `${words}\u00a0` : words));
  const refuse = (words: string) => { setNote(null); setProblem(words); };

  const save = async (change: StepChange, was: string, made: string, at: number) => {
    if (at !== round.current) return;
    const r = await saveStep(p.current.api, newest.current, change);
    const { notes, base, put, onSaved, task } = p.current;
    if (r.ok) {
      newest.current = saved.current = r.task;
      trusted.current = changeSteps(trusted.current, change) ?? trusted.current;
      onSaved(r.task);
      // Nothing else is unsaved: the sheet shows the notes as they are now, with what others wrote in them.
      if (live.current && pending.current === 1 && notes() === base()) { trusted.current = r.task.notes; put(r.task.notes, r.task.notes); }
      return;
    }
    round.current++;
    const why = r.why === "changed" ? CHANGED : r.why === "full" ? FULL : `${r.maybe ? "This may not have been saved." : "This was not saved."} ${r.text}`;
    if (!live.current) { mini.ui.toastError?.(`${quoteStep(task.title)}: ${why}`); return; }
    if (r.why !== "changed") { put(notes(), trusted.current); refuse(`${why} ${STILL_HERE}`); return; }
    newest.current = saved.current = r.task;
    onSaved(r.task);
    past.current = [];
    if (notes() === base()) { trusted.current = r.task.notes; put(r.task.notes, r.task.notes); refuse(`${CHANGED} The steps are up to date now.`); }
    else { put(changeSteps(notes(), { kind: "undo", was, made }) ?? notes(), trusted.current); refuse(CHANGED); }
  };
  const make = (change: StepChange): Past | null => {
    const { ready, notes, base, put, hold, canEdit } = p.current;
    if (!canEdit || !ready()) return null;
    const was = notes(), before = base(), made = changeSteps(was, change);
    if (made === null) { refuse(change.kind === "undo" ? "The steps have changed since, so this was not undone." : CHANGED); return null; }
    setProblem(null);
    if (made === was) return { change, was, made };
    if (tooLong(was, made)) { refuse(FULL); return null; }
    const next = hold ? null : was === before ? made : changeSteps(before, change);
    // A step that was only typed so far, or a task where a change waits for Save: it is part of the unsaved notes.
    if (next === null || next === before) { put(made, before); return { change, was, made }; }
    if (!pending.current) trusted.current = before;
    put(made, next);
    pending.current++;
    const at = round.current;
    queue.current = queue.current.then(() => save(change, was, made, at)).catch(() => {}).then(() => {
      if (--pending.current) return;
      for (const then of waiting.current.splice(0)) window.setTimeout(then, 0);
    });
    return { change, was, made };
  };
  const run = (change: StepChange, words: string, show = false): boolean => {
    const done = make(change);
    if (!done) return false;
    if (done.made === done.was) return true;
    past.current = [...past.current.slice(-49), done];
    setNote(show ? { text: words, undo: true } : null);
    say(p.current.hold ? `${words} It is saved when you press Save.` : words);
    return true;
  };
  const undo = (): boolean => {
    const last = past.current.at(-1);
    if (!last || !p.current.ready()) return false;
    past.current = past.current.slice(0, -1);
    const back: StepChange = last.change.kind === "tick" ? { ...last.change, done: !last.change.done } : { kind: "undo", was: last.was, made: last.made };
    if (!make(back)) return true;
    setNote({ text: "Undone.", undo: false });
    say("Undone.");
    return true;
  };
  return {
    run, undo, canUndo: past.current.length > 0, note, problem, said, adding, setAdding, field,
    finishField: () => field.current?.(),
    busy: () => pending.current > 0,
    whenIdle: (then) => { if (pending.current) waiting.current.push(then); else then(); },
    ahead: (t) => pending.current > 0 || (!!saved.current && t.updatedAt < saved.current.updatedAt),
  };
}

type Part = "check" | "text" | "more";
const PARTS: Record<Part, string> = { check: "input", text: "button.step-text", more: ".step-more button" };
const count = (s: readonly Step[]) => ({ done: s.filter((x) => x.done).length, total: s.length });

/** The buttons under the notes: the way to a first step, and a plain list made into steps. */
export function StepsStart({ steps, notes, disabled, decision }: { steps: Steps; notes: string; disabled: boolean; decision: boolean }) {
  const none = useMemo(() => stepsOf(notes).length === 0, [notes]);
  const list = useMemo(() => (decision ? 0 : listLines(notes)), [notes, decision]);
  if (!none || steps.adding) return null;
  return <>
    <Button size="sm" kind="ghost" icon="plus" disabled={disabled} onClick={() => steps.setAdding(true)}>Add steps</Button>
    {list > 0 && <Button size="sm" kind="ghost" icon="list" disabled={disabled} onClick={() => {
      if (steps.run({ kind: "turn" }, `${list} lines are steps now.`, true)) window.setTimeout(() => document.querySelector<HTMLElement>(".steps input")?.focus(), 0);
    }}>Turn the list into steps</Button>}
  </>;
}

export function StepsList({ steps, notes, canEdit, disabled, hold, moveOn }: {
  steps: Steps; notes: string; canEdit: boolean; disabled: boolean; hold: string | null;
  /** The next column, offered once every step is done. */
  moveOn: { name: string; go: () => void } | null;
}) {
  const list = useMemo(() => stepsOf(notes), [notes]);
  const root = useRef<HTMLElement>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const dragged = useRef<string | null>(null);
  const [drop, setDrop] = useState<{ row: number; after: boolean; to: number } | null>(null);
  const keys = useMemo(() => list.map((_, i) => rowKey(list, i)), [list]);
  const c = count(list), all = c.total > 0 && c.done === c.total;
  const writable = canEdit && !disabled;
  /** The keyboard stays with a row after it changed: its name may be new, so it is found when it is drawn. */
  const focus = (part: Part, find: (rows: HTMLElement[]) => HTMLElement | undefined) => window.setTimeout(() => {
    const rows = [...(root.current?.querySelectorAll<HTMLElement>(".step") ?? [])], row = find(rows);
    (row?.querySelector<HTMLElement>(PARTS[part]) ?? root.current?.querySelector<HTMLElement>(".step-add"))?.focus();
  }, 0);
  const focusAt = (i: number, part: Part) => focus(part, (rows) => rows[Math.min(i, rows.length - 1)]);
  const focusKey = (key: string, part: Part) => focus(part, (rows) => rows.find((r) => r.dataset.step === key));
  if (!list.length && !steps.adding) return null;

  const tick = (i: number, done: boolean) => {
    const s = list[i];
    if (!s) return;
    const n = c.done + (done ? 1 : -1);
    steps.run({ kind: "tick", step: keyOf(notes, list, i), done }, `${quoteStep(s.text)} ${done ? "is done" : "is not done"}. ${countWords({ done: n, total: c.total })} steps done.`);
  };
  const move = (i: number, to: number, part: Part) => {
    const s = list[i], key = keys[i];
    if (!s || !key || !list[to]) return;
    const row = list.flatMap((x, k) => (x.parent === s.parent ? [k] : []));
    if (steps.run({ kind: "move", step: keyOf(notes, list, i), to: keyOf(notes, list, to) }, `${quoteStep(s.text)} moved to place ${row.indexOf(to) + 1} of ${row.length}.`, true)) focusKey(key, part);
  };
  const remove = (i: number) => {
    const s = list[i];
    if (!s) return;
    const under = list.filter((x) => x.start > s.start && x.start < s.blockEnd).length;
    if (steps.run({ kind: "remove", step: keyOf(notes, list, i) }, `${quoteStep(s.text)} deleted${under ? `, with the ${under} under it` : ""}.`, true)) focusAt(i, "check");
  };
  const rename = (i: number, text: string | null, byKey: boolean) => {
    const s = list[i];
    setRenaming(null);
    if (s && text !== null) steps.run({ kind: "rename", step: keyOf(notes, list, i), text }, `Renamed to ${quoteStep(text.trim())}.`, true);
    if (byKey) focusAt(i, "text");
  };
  const add = (items: NewStep[], over: boolean): boolean => {
    if (!items.length) return true;
    const many = items.length > 1;
    return steps.run({ kind: "add", items }, `${many ? `${items.length} steps` : quoteStep(items[0]?.text ?? "")} added.${over ? ` Only the first ${PASTE_MAX} lines were taken.` : ""}`, many);
  };
  const onKeys = (e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented) return;
    const el = e.target as HTMLElement, typing = el instanceof HTMLTextAreaElement;
    if (e.key.toLowerCase() === "z" && modPressed(e) && !e.shiftKey && !e.altKey) {
      if (typing && el.value !== el.dataset.start) return; // the field's own undo
      if (writable && steps.canUndo) { e.preventDefault(); e.stopPropagation(); steps.undo(); }
      return;
    }
    const row = el.closest<HTMLElement>(".step");
    if (!row || typing || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const i = keys.indexOf(row.dataset.step ?? ""), part = (Object.keys(PARTS) as Part[]).find((x) => el.matches(PARTS[x])) ?? "check";
    const up = e.key === "ArrowUp";
    if (up || e.key === "ArrowDown") {
      e.preventDefault(); e.stopPropagation();
      if (!e.altKey) { if (up ? i > 0 : i < list.length - 1) focusAt(i + (up ? -1 : 1), part); }
      else if (writable) move(i, up ? beside(list, i).up : beside(list, i).down, part);
    } else if (writable && !e.altKey && part === "check" && (e.key === "Delete" || e.key === "Backspace")) { e.preventDefault(); remove(i); }
    else if (writable && !e.altKey && (e.key === "F2" || (e.key === "Enter" && part === "check"))) { e.preventDefault(); setRenaming(keys[i] ?? null); }
  };
  /** Where a step held over a row would land: only among those that stand under the same one. */
  const over = (e: DragEvent, i: number) => {
    const from = keys.indexOf(dragged.current ?? ""), parent = list[from]?.parent;
    if (from < 0 || !(e.currentTarget instanceof HTMLElement)) return;
    let at = i;
    while (at >= 0 && list[at]?.parent !== parent) at = list[at]?.parent ?? -1;
    const target = list[at];
    if (at < 0 || !target) { setDrop(null); return; }
    e.preventDefault(); e.stopPropagation();
    const box = e.currentTarget.getBoundingClientRect(), after = at !== i || e.clientY > box.top + box.height / 2;
    const row = list.flatMap((x, k) => (x.parent === parent ? [k] : []));
    const place = row.indexOf(at) + (after ? 1 : 0), to = row[place > row.indexOf(from) ? place - 1 : place] ?? from;
    const last = after ? list.reduce((n, x, k) => (x.start >= target.start && x.start < target.blockEnd ? k : n), at) : at;
    if (drop?.row !== last || drop.after !== after || drop.to !== to) setDrop({ row: last, after, to });
  };
  const openRow = menu ? keys.indexOf(menu.key) : -1, near = beside(list, openRow);
  const closeMenu = () => setMenu(null);

  return (
    <section ref={root} class="steps" aria-labelledby="ts-steps" onKeyDown={onKeys}>
      <div class="steps-head">
        <h3 id="ts-steps" class="lbl">Steps</h3>
        {c.total > 0 && <span class="steps-count num" data-done={all ? "" : undefined}>{all && <Icon name="check" size={12} />}{countWords(c)} done</span>}
      </div>
      {hold && canEdit && <p class="steps-why muted">{hold}</p>}
      {!canEdit && <p class="steps-why muted">You can view this board but not change it, so its steps cannot be ticked here.</p>}
      {list.length > 0 && (
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the list role of a list drawn without markers, so it is given back.
        <ul class="steps-list" role="list" aria-labelledby="ts-steps">{list.map((s, i) => {
          const key = keys[i] ?? "", name = s.text || "Empty step", editing = renaming === key && writable;
          return (
            <li key={key} class="step" data-step={key} data-done={s.done ? "" : undefined} data-drop={drop?.row === i && drop.to !== keys.indexOf(dragged.current ?? "") ? (drop.after ? "after" : "before") : undefined}
              style={s.depth ? { "--in": Math.min(s.depth, 4) } : undefined} draggable={writable && !editing && list.length > 1}
              onDragStart={(e) => { e.stopPropagation(); dragged.current = key; if (e.dataTransfer) { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("application/x-mini-step", ""); } }}
              onDragEnter={(e) => over(e, i)} onDragOver={(e) => over(e, i)} onDragEnd={() => { dragged.current = null; setDrop(null); }}
              onDrop={(e) => { const from = keys.indexOf(dragged.current ?? ""); if (from < 0 || !drop) return; e.preventDefault(); e.stopPropagation(); dragged.current = null; setDrop(null); if (drop.to !== from) move(from, drop.to, "check"); }}>
              <Checkbox checked={s.done} disabled={!writable} label={<span class="sr-only">{name}</span>} onChange={(done) => tick(i, done)} />
              {editing
                ? <StepField label={`Rename ${quoteStep(s.text)}`} start={s.text} field={steps.field} onEnd={(text, byKey) => rename(i, text, byKey)} />
                : writable ? <button type="button" class="step-text" data-empty={s.text ? undefined : ""} aria-label={`Rename ${quoteStep(s.text)}`} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown" onClick={() => { if (!window.getSelection()?.toString()) setRenaming(key); }}>{name}</button>
                : <span class="step-text" data-empty={s.text ? undefined : ""}>{name}</span>}
              {writable && !editing && <span class="step-more"><StepMore name={s.text} open={menu?.key === key} onOpen={(x, y) => setMenu(menu ? null : { key, x, y })} /></span>}
            </li>
          );
        })}</ul>
      )}
      {canEdit && (steps.adding
        ? <StepField add label="Add a step" start="" field={steps.field} onLines={(items, more) => add(items, more)} onEnd={(text, byKey) => {
            if (text !== null) add([{ text, done: false }], false);
            steps.setAdding(false);
            if (byKey) window.setTimeout(() => (root.current?.querySelector<HTMLElement>(".step-add") ?? document.querySelector<HTMLElement>("#ts-notes"))?.focus(), 0);
          }} />
        : <button type="button" class="step-add" disabled={disabled} onClick={() => steps.setAdding(true)}><Icon name="plus" size={14} />Add a step</button>)}
      {steps.problem ? <p class="steps-note err" role="alert">{steps.problem}</p>
        : steps.note && <p class="steps-note"><span>{steps.note.text}</span>{steps.note.undo && <Button size="sm" kind="ghost" disabled={!writable} onClick={() => { steps.undo(); focusAt(0, "check"); }}>Undo</Button>}</p>}
      {all && moveOn && <p class="steps-on"><span>Every step is done.</span><Button size="sm" disabled={disabled} onClick={moveOn.go}>Move to {moveOn.name}</Button></p>}
      <span class="sr-only" role="status">{steps.said}</span>
      {menu && openRow >= 0 && writable && <Popover x={menu.x} y={menu.y} width={200} label={`${quoteStep(list[openRow]?.text ?? "")}`} onClose={closeMenu}>
        <MenuItem icon="edit" shortcut="F2" onClick={() => { closeMenu(); setRenaming(menu.key); }}>Rename</MenuItem>
        {near.up >= 0 && <MenuItem icon="up" shortcut={formatShortcut("Alt+ArrowUp")} onClick={() => { closeMenu(); move(openRow, near.up, "more"); }}>Move up</MenuItem>}
        {near.down >= 0 && <MenuItem icon="down" shortcut={formatShortcut("Alt+ArrowDown")} onClick={() => { closeMenu(); move(openRow, near.down, "more"); }}>Move down</MenuItem>}
        <MenuSep />
        <MenuItem icon="trash" danger onClick={() => { closeMenu(); remove(openRow); }}>Delete</MenuItem>
      </Popover>}
    </section>
  );
}

function StepMore({ name, open, onOpen }: { name: string; open: boolean; onOpen: (x: number, y: number) => void }) {
  return <IconButton icon="more" size={14} label={`More for ${quoteStep(name)}`} haspopup="menu" expanded={open}
    onClick={(e) => { if (e.currentTarget instanceof HTMLElement) { const r = e.currentTarget.getBoundingClientRect(); onOpen(Math.max(8, r.right - 200), r.bottom + 4); } }} />;
}

/** One line of words that grows as it wraps. Enter takes them, Escape does not, and leaving the field takes them too. */
function StepField({ add = false, label, start, field, onLines, onEnd }: {
  add?: boolean; label: string; start: string; field: { current: (() => void) | null };
  /** Adding: Enter, or a paste of several lines. False when they could not be taken, so the words stay. */
  onLines?: (items: NewStep[], more: boolean) => boolean;
  /** `text` is null when nothing is to be taken; `byKey` says the keyboard is still here. */
  onEnd: (text: string | null, byKey: boolean) => void;
}) {
  const [text, setText] = useState(start);
  const box = useRef<HTMLSpanElement>(null), input = useRef<HTMLTextAreaElement>(null);
  const words = useRef(start), over = useRef(false);
  const type = (v: string) => { words.current = v; setText(v); };
  const end = (take: boolean, byKey: boolean) => {
    if (over.current) return;
    over.current = true;
    onEnd(take && words.current.trim() && words.current !== start ? words.current : null, byKey);
  };
  const latest = useRef(end);
  latest.current = end;
  // Escape is the field's own while it is open: the sheet stays.
  useFocusScope(box, { onEscape: () => latest.current(false, true), autofocus: false, restore: false });
  // Before the next key can land: a person who types at once writes over the words, not after them.
  useLayoutEffect(() => {
    const el = input.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
    const take = () => latest.current(true, false);
    field.current = take;
    return () => { if (field.current === take) field.current = null; };
  }, []);
  return (
    <span ref={box} class={`step-field${add ? " adding" : ""}`} data-text={text}>
      <textarea ref={input} rows={1} aria-label={label} placeholder={add ? "What needs doing?" : undefined} value={text} data-start={start} maxLength={2000} enterkeyhint="done"
        onInput={(e) => type(e.currentTarget.value.replace(/\s*[\r\n]+\s*/g, " "))}
        onPaste={(e) => {
          const pasted = e.clipboardData?.getData("text/plain") ?? "";
          if (!onLines || !/\S[^\r\n]*[\r\n]+[^\r\n]*\S/.test(pasted)) return;
          e.preventDefault();
          const el = e.currentTarget, items = pastedSteps(`${el.value.slice(0, el.selectionStart)}${pasted}${el.value.slice(el.selectionEnd)}`);
          if (onLines(items, pasted.split(/[\r\n]+/).filter((l) => l.trim()).length > PASTE_MAX)) type("");
        }}
        onBlur={(e) => { if (document.activeElement !== e.currentTarget) end(true, false); }}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.isComposing || e.keyCode === 229) return;
          if (!modPressed(e)) e.preventDefault();
          if (e.repeat) return;
          if (!onLines) { end(true, true); return; }
          if (words.current.trim() && onLines([{ text: words.current, done: false }], false)) { type(""); window.setTimeout(() => input.current?.scrollIntoView?.({ block: "nearest" }), 0); }
        }} />
    </span>
  );
}
