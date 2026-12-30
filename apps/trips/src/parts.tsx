// Small parts used on several tabs: the glyph of a booking's kind, a copy button, and the line to type into under a day or a group.
import { Avatar, Button, ErrorNote, Field, Icon, TextArea, useFieldId } from "@mini/kit";
import { type ComponentChildren, Fragment, type JSX } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import type { BookingType } from "./core";
import { useLineOpens } from "./motion";
import { copyText } from "@mini/kit/src/copyText";
import { attempt, explain, type Desk } from "./shared";

const GLYPHS: Partial<Record<BookingType, JSX.Element>> = {
  flight: <path d="M12 2.5c-1 0-1.6 1-1.6 2.6v4L3 13.7v2l7.4-2.3v4.3l-2.2 1.7v1.6L12 20l3.8 1v-1.6l-2.2-1.7v-4.3L21 15.7v-2l-7.4-4.6v-4c0-1.6-.6-2.6-1.6-2.6z" />,
  train: <><rect x="6" y="3" width="12" height="14" rx="3" /><path d="M6 11h12M9.5 14h.01M14.5 14h.01M8.5 17 6.5 21M15.5 17l2 4" /></>,
  bus: <><rect x="4" y="4" width="16" height="14" rx="2.5" /><path d="M4 12h16M8 15h.01M16 15h.01M7 18v2.5M17 18v2.5" /></>,
  car: <><path d="M4 17v-4.5l2-5.5a1.5 1.5 0 0 1 1.4-1h9.2A1.5 1.5 0 0 1 18 7l2 5.5V17zM4 12.5h16" /><path d="M6.5 17v2M17.5 17v2M7.5 14.8h.01M16.5 14.8h.01" /></>,
  stay: <><path d="M3 5v14M3 16h18v3M21 16v-2.5a3.5 3.5 0 0 0-3.5-3.5H11v6" /><circle cx="7" cy="12.2" r="1.8" /></>,
  ticket: <path d="M3 8a1.5 1.5 0 0 1 1.5-1.5h15A1.5 1.5 0 0 1 21 8v2a2 2 0 0 0 0 4v2a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 16v-2a2 2 0 0 0 0-4zM14.5 6.5v2M14.5 11v2M14.5 15.5v2" />,
};
export function TypeIcon({ type = "other", size = 16 }: { type?: BookingType; size?: number }) {
  const glyph = GLYPHS[type];
  return glyph ? <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{glyph}</svg> : <Icon name="bookmark" size={size} />;
}

/** Facts on one muted line. When it wraps, the dot stays behind at the end of the line. It is only drawn: a screen reader hears a comma. */
export const dots = (...facts: (string | false | undefined)[]): JSX.Element => <>{facts.filter(Boolean).map((fact, i) => <Fragment key={i}>{i > 0 && <><span aria-hidden="true">{"\u00a0· "}</span><span class="sr-only">, </span></>}{fact}</Fragment>)}</>;

/** On a shared trip, the teammate who added something, as a small face with their name. */
export const AddedBy = ({ name }: { name: string }) => <span class="tr-by" title={`Added by ${name}`}><Avatar name={name} size={18} /><span class="sr-only">Added by {name}</span></span>;

/** A press that is seen at once. `on`: how it stands, with the presses that are still on their way. */
export interface Ticks<T> { on: (x: T) => boolean; tick: (x: T, on: boolean) => void }
/** A read made after a press was kept takes over; one made while it is on its way must not turn it back. */
export function useTicks<T extends { id: string }>(data: unknown, desk: Desk, was: (x: T) => boolean, send: (x: T, on: boolean) => Promise<unknown>): Ticks<T> {
  const [ticks, setTicks] = useState<ReadonlyMap<string, boolean>>(new Map()), going = useRef(new Set<string>());
  useEffect(() => setTicks((t) => new Map([...t].filter(([id]) => going.current.has(id)))), [data]);
  return {
    on: (x) => ticks.get(x.id) ?? was(x),
    tick: (x, on) => {
      if (going.current.has(x.id)) return;
      going.current.add(x.id);
      setTicks((t) => new Map(t).set(x.id, on));
      void attempt(desk, async () => { try { await send(x, on); } finally { going.current.delete(x.id); await desk.reload(); } });
    },
  };
}

const COPIED_MS = 2000;
export function CopyButton({ text, what, onFail }: { text: string; what: string; onFail: (e: unknown) => void }) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), COPIED_MS);
    return () => clearTimeout(t);
  }, [done]);
  const copy = async () => { if (await copyText(text)) setDone(true); else onFail(new Error("This window cannot copy. Select the text and copy it yourself.")); };
  return <>
    <Button size="sm" icon={done ? "check" : "copy"} label={`Copy ${what}`} onClick={() => void copy()}>{done ? "Copied" : "Copy"}</Button>
    <span class="sr-only" role="status">{done ? "Copied" : ""}</span>
  </>;
}

/** More at once is a slip of the clipboard, not a list for a trip. */
const LINES_MAX = 60;
const MARK = /^\s*(?:[-*+•‣◦▪●·–—]\s+|\d{1,3}[.)]\s+)?(?:\[[ xX✓✔]?\]\s*|[☐☑☒✓✔✅]\s*)?/u;
/** The things in a copied list, one from each line, without their bullets, numbers and boxes. */
export const linesOf = (text: string): string[] => text.split(/\r\n?|\n/).map((l) => l.replace(MARK, "").trim()).filter(Boolean);

/** Lines that were typed and not added when their tab or their trip was left, by trip and part: they are there again on the way back. */
const unsent = new Map<string, string>();

/** One line to type into. Enter adds and stays for the next one; Escape, or leaving it empty, puts it away.
 *  A list pasted into it keeps its lines, in a box that shows them, and each line is added as a thing of its own. */
function AddLine({ label, placeholder, reads, splits, keep, quiet, onAdd, onClose }: { /** The things in one line, where several can be written with commas. */ splits?: (text: string) => string[]; /** Where what is typed waits while the line is out of sight. */ keep?: string; /** There again by itself: the keyboard stays where it is. */ quiet?: boolean; label: string; placeholder: string; reads?: (text: string) => string; onAdd: (text: string) => Promise<unknown>; onClose: (back: boolean) => void }) {
  const [text, show] = useState(() => (keep && unsent.get(keep)) || "");
  /** What stands in the line now, also while the last thing is being added. */
  const typed = useRef(text);
  const setText = (v: string) => { typed.current = v; if (keep) { if (v.trim()) unsent.set(keep, v); else unsent.delete(keep); } show(v); };
  const [error, setError] = useState(""), errorId = useFieldId("tr-error");
  /** For a screen reader only: the line below shows it, and the focus stays here. */
  const [said, setSaid] = useState("");
  const busy = useRef(false), box = useRef<HTMLFieldSetElement>(null), read = text.includes("\n") ? "" : reads?.(text) ?? "";
  const several = text.includes("\n"), entry = () => box.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
  const still = useRef(quiet);
  useLayoutEffect(() => { if (still.current) { still.current = false; return; } const el = entry(); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, [several]);
  async function add() {
    if (busy.current) return;
    const things = several ? linesOf(text) : splits ? splits(text) : [text];
    if (!text.trim() || !things.length) { setText(""); onClose(true); return; }
    busy.current = true;
    // One after the other, so they stand in the order of the list. What did not go stays in the box, with why.
    const left: string[] = [];
    let wrong = "";
    for (const thing of things) try { await onAdd(thing); } catch (e) { left.push(thing); wrong ||= explain(e); }
    const added = things.length - left.length;
    if (added) setSaid(things.length === 1 ? `Added: ${text.trim()}` : `Added ${added} of ${things.length}`);
    // What was typed after it meanwhile is the next thing, and stays.
    const then = typed.current, more = then.startsWith(text) ? then.slice(text.length).trimStart() : then;
    if (added) setText([...left, ...(more ? [more] : [])].join(several || !splits ? "\n" : ", "));
    setError(wrong);
    entry()?.focus();
    busy.current = false;
  }
  function paste(e: ClipboardEvent) {
    const el = e.target, lines = (e.clipboardData?.getData("text/plain") ?? "").split(/\r\n?|\n/).filter((l) => l.trim());
    if (!(el instanceof HTMLInputElement) || lines.length < 2) return;
    e.preventDefault();
    if (lines.length > LINES_MAX) { setError(`That is ${lines.length} lines. Paste at most ${LINES_MAX} at a time.`); return; }
    setError("");
    setText(`${text.slice(0, el.selectionStart ?? text.length)}${lines.join("\n")}${text.slice(el.selectionEnd ?? text.length)}`);
  }
  return (
    <fieldset ref={box} class="tr-add" aria-label={label}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setText(""); onClose(true); } else if (several && e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.repeat) { e.preventDefault(); void add(); } }}
      onPaste={paste}
      onFocusOut={(e) => { if (!text.trim() && e.relatedTarget && !box.current?.contains(e.relatedTarget as Node)) onClose(false); }}>
      <div class="tr-grow">{several ? <TextArea ariaLabel={`${label}, one on each line`} invalid={!!error} describedBy={errorId} rows={Math.min(text.split("\n").length, 8)} value={text} onInput={setText} />
        : <Field ariaLabel={label} invalid={!!error} describedBy={errorId} placeholder={placeholder} value={text} onInput={setText} onEnter={() => void add()} />}</div>
      <Button onClick={() => void add()}>{several ? `Add ${linesOf(text).length}` : splits && splits(text).length > 1 ? `Add ${splits(text).length}` : "Add"}</Button>
      {read && <span class="tr-read muted tr-small num" aria-hidden="true">{read}</span>}
      <ErrorNote id={errorId} error={error} />
      <span class="sr-only" role="status">{read || said}</span>
    </fieldset>
  );
}

/** A heading with "Add" beside it, what is under it, and the line that Add opens there. */
export function AddSection({ title, spoken = title, aside, add, placeholder, reads, splits, keep, onAdd, open = false, fresh, drop, over, children }: { /** The day that something dragged here goes to, "" for none. */ drop?: string; /** It is held over this part now. */ over?: boolean; title: string; /** The title in full, for a screen reader. */ spoken?: string; aside?: ComponentChildren; add: string; placeholder: string; /** What is read in the line while it is typed, to show under it. */ reads?: (text: string) => string; /** Left out where nothing can be added. */ onAdd?: (text: string) => Promise<unknown>; splits?: (text: string) => string[]; keep?: string; open?: boolean; /** Made just now, by a press. */ fresh?: boolean; children?: ComponentChildren }) {
  const waits = useRef(!open && !!keep && unsent.has(keep)), [adding, setAdding] = useState(open || waits.current);
  const button = useRef<HTMLSpanElement>(null), part = useRef<HTMLElement>(null);
  useLineOpens(part, adding);
  const close = (back: boolean) => { setAdding(false); if (back) button.current?.querySelector("button")?.focus(); };
  return (
    <section ref={part} class={fresh ? "tr-part mini-settle-sm" : "tr-part"} aria-label={spoken} data-drop={drop} data-over={over ? "" : undefined}>
      <header class="tr-part-head">
        <h2 aria-label={spoken === title ? undefined : spoken}>{title}</h2>{aside}<span class="tr-grow" />
        {onAdd && <span ref={button}><Button size="sm" kind="ghost" icon="plus" label={add} expanded={adding} onClick={() => { waits.current = false; setAdding(!adding); }}>Add</Button></span>}
      </header>
      {children}
      {adding && onAdd && <AddLine label={add} placeholder={placeholder} reads={reads} splits={splits} keep={keep} quiet={waits.current} onAdd={onAdd} onClose={close} />}
    </section>
  );
}

/** Enter in a number, date or time box saves, as it does in a text box. */
export const enterSaves = (save: () => void) => (e: KeyboardEvent): void => {
  if (e.key !== "Enter" || e.repeat || !(e.target instanceof HTMLInputElement) || !/^(number|date|time)$/.test(e.target.type)) return;
  e.preventDefault();
  save();
};

/**
 * False while a dialog opens and true once it is there. The kit's Dialog compares what a form holds with what it held as it opened,
 * so what should count as typed from the start is given to it only then. `on`: whether the dialog is the one on screen.
 */
export function useOpened(on = true): boolean {
  const [opened, setOpened] = useState(false);
  useLayoutEffect(() => setOpened(on), [on]);
  return opened;
}

/** Saving from a form: one at a time, and a problem stays in the form, beside what was typed. `wrong` is for the field that the
 *  problem is about, when that field is empty: it takes the focus, so the next key fills it in. The note takes `errorId`. */
export function useSaving(work: () => Promise<void>): { busy: boolean; error: string; errorId: string; wrong: (value: string) => { invalid: boolean; describedBy: string }; save: () => void } {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const going = useRef(false), errorId = useFieldId("tr-error");
  /** How often it could not be saved: the same problem twice brings the focus back twice. */
  const [failed, setFailed] = useState(0);
  useEffect(() => {
    if (!failed) return;
    const field = document.querySelector<HTMLElement>(`[aria-invalid="true"][aria-describedby~="${errorId}"]`);
    (field?.matches("input, textarea, select, [tabindex]") ? field : field?.querySelector<HTMLElement>("input, [tabindex]"))?.focus();
  }, [failed]);
  const save = async () => {
    if (going.current) return;
    going.current = true; setBusy(true); setError("");
    try { await work(); } catch (e) { setError(explain(e)); setBusy(false); setFailed((n) => n + 1); }
    going.current = false;
  };
  return { busy, error, errorId, wrong: (value) => ({ invalid: !!error && !value.trim(), describedBy: errorId }), save: () => void save() };
}
