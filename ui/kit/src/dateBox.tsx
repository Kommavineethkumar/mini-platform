// The box a day is typed in. Where Mini knows the country ("Where you are"), it is a text box that reads and writes the day in that
// country's order (dateBoxModel.ts says why), with the browser's calendar behind the button at its end. Where it does not, and under a
// finger, where the browser writes the month by its name, it is the browser's own date box. Either way the value is `YYYY-MM-DD`, or "".
import "./dateBox.css";
import type { JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { afterTyping, dateHold, dateShape, type DateShape, partAt, readDate, stepDate, writeDate } from "./dateBoxModel";
import { useFieldId } from "./components";

type Native = Omit<JSX.IntrinsicElements["input"], "value" | "onInput" | "type" | "ref" | "min" | "max">;
export interface DateInputProps extends Native {
  value: string;
  onInput?: (day: string) => void;
  /** Once the day is there: on leaving the box, with Return and from the calendar. For a day that is kept at once, where half a day must not empty it. */
  onSettle?: (day: string) => void;
  min?: string;
  max?: string;
  inputRef?: (el: HTMLInputElement | null) => void;
  /** For the room the box takes, where the box is not the browser's own. */
  boxClass?: string;
  boxStyle?: JSX.CSSProperties;
}

const finger = (): boolean => { try { return globalThis.matchMedia?.("(hover: none) and (pointer: coarse)").matches ?? false; } catch { return false; } };
/** How the box writes a day here, or null where the browser's own box is drawn. */
export const ownDateShape = (): DateShape | null => (finger() ? null : dateShape());
/** Whether a date box in `within` holds words that are not a day yet, or never will be: nothing was sent for them. */
export function halfDate(within: ParentNode | null | undefined): boolean {
  return !!within?.querySelector('.mini-datebox[data-half]') || [...within?.querySelectorAll<HTMLInputElement>('input[type="date"]') ?? []].some((i) => i.validity?.badInput);
}

export function DateInput(props: DateInputProps) {
  const shape = ownDateShape();
  if (shape) return <OwnBox {...props} shape={shape} />;
  const { value, onInput, onSettle, inputRef, boxClass: _class, boxStyle: _style, ...rest } = props;
  return <input {...rest} ref={inputRef} type="date" value={value} onInput={(e) => onInput?.(e.currentTarget.value)} {...(onSettle ? { onChange: (e: JSX.TargetedEvent<HTMLInputElement>) => onSettle(e.currentTarget.value) } : {})} />;
}

const today = (): string => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

function OwnBox({ shape, value, onInput, onSettle, min, max, inputRef, boxClass, boxStyle, class: cls, className, onKeyDown, onClick, ...rest }: DateInputProps & { shape: DateShape }) {
  const says = useFieldId("ds");
  const box = useRef<HTMLInputElement | null>(null), calendar = useRef<HTMLInputElement>(null);
  const pressed = useRef(false);
  const [, draw] = useState(0);
  /** The words in the box while they are not the value as Mini writes it; what was sent last; the value seen last. */
  const typed = useRef<string | null>(null), sent = useRef(value), seen = useRef(value), select = useRef<[number, number] | null>(null);
  const bad = useRef(false);
  if (value !== seen.current) {
    // Changed from outside, and not because of what was typed here: the words in the box are about a day that is gone.
    if (value !== sent.current) { typed.current = null; bad.current = false; }
    seen.current = value;
  }
  const text = typed.current ?? writeDate(value, shape);
  const read = typed.current === null ? null : readDate(typed.current, shape);
  const half = !!read && read.is !== "empty" && read.is !== "ok";
  const wrong = half && (bad.current || read.is === "none");
  const note = `${read?.is === "none" ? "There is no such day. " : ""}Write it like ${writeDate(today(), shape)}.`;

  useLayoutEffect(() => {
    box.current?.setCustomValidity?.(half ? note : "");
    if (!select.current || !box.current) return;
    box.current.setSelectionRange(...select.current);
    select.current = null;
  });
  const send = (day: string) => { if (day !== sent.current || day !== value) { sent.current = day; onInput?.(day); } };
  const put = (next: string | null, day: string) => { typed.current = next; bad.current = false; send(day); draw((n) => n + 1); };
  const settle = (day: string) => { put(null, day); if (day !== value) onSettle?.(day); };
  /** Leaves the box as Mini writes the day, or says how to write it. Whether something was still to be done. */
  const finish = (): boolean => {
    if (typed.current === null) return false;
    const r = readDate(typed.current, shape);
    if (r.is === "ok" || r.is === "empty" || (r.is === "short" && r.day)) { settle(r.day ?? ""); return r.is === "short"; }
    bad.current = true; draw((n) => n + 1);
    return true;
  };
  const onText = (e: JSX.TargetedInputEvent<HTMLInputElement>) => {
    const el = e.currentTarget, one = e.inputType === "insertText" && (e.data ?? "").length === 1;
    let next = el.value;
    if (one) {
      const t = afterTyping(next, el.selectionStart ?? next.length, shape);
      if (t.text !== next) el.value = t.text;
      next = t.text;
      el.setSelectionRange(t.from, t.to);
      select.current = [t.from, t.to];
    }
    const r = readDate(next, shape);
    put(next, r.is === "ok" && r.day ? r.day : "");
  };
  const step = (by: 1 | -1) => {
    const el = box.current, r = readDate(text, shape);
    if (!el || (text && !r.day)) return;
    const at = partAt(text, el.selectionStart ?? 0), kind = shape.order[Math.min(at.index, 2)] ?? "day";
    const day = r.day ? stepDate(r.day, kind, by) : today(), said = writeDate(day, shape);
    const now = r.day ? at.index : shape.order.indexOf("day");
    let from = 0;
    for (let i = 0; i < now; i++) from = partAt(said, from).to + 1;
    select.current = [from, partAt(said, from).to];
    put(said, day);
  };
  const keys = (e: JSX.TargetedKeyboardEvent<HTMLInputElement>) => {
    if (e.isComposing || rest.disabled || rest.readOnly) { onKeyDown?.(e); return; }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
      e.preventDefault(); e.stopPropagation();
      // The browser opens a calendar for a key only where the page stands by itself; in an app's frame the button does it.
      if (e.altKey) { try { calendar.current?.showPicker(); } catch { /* the button still opens it */ } } else step(e.key === "ArrowUp" ? 1 : -1);
      return;
    }
    // Return finishes a day that is not all there before it sends the form: sent at once, the form would go without the day.
    if (e.key === "Enter" && finish()) { e.preventDefault(); e.stopPropagation(); return; }
    onKeyDown?.(e);
  };
  const named = typeof cls === "string" ? cls : typeof className === "string" ? className : "inp";
  return (
    <span class={boxClass ? `mini-datebox ${boxClass}` : "mini-datebox"} style={boxStyle} data-half={half ? "" : undefined} data-empty={text ? undefined : ""} data-disabled={rest.disabled || rest.readOnly ? "" : undefined}>
      <span class="mini-datebox-row">
        <input autocomplete="off" spellcheck={false} inputMode="numeric" {...rest} ref={(el) => { box.current = el; inputRef?.(el); }} type="text" dir="ltr" class={`${named} mini-datebox-in`} placeholder={dateHold(shape)} value={text}
          aria-invalid={wrong ? true : rest["aria-invalid"]} aria-describedby={[rest["aria-describedby"], wrong ? says : ""].filter(Boolean).join(" ") || undefined}
          onInput={onText} onKeyDown={keys} onFocusOut={() => finish()}
          onClick={(e) => {
            const el = e.currentTarget;
            // A press takes the whole part, so that the next figure replaces it, as in the browser's own box.
            if (!half && text && el.selectionStart === el.selectionEnd) { const at = partAt(text, el.selectionStart ?? 0); el.setSelectionRange(at.from, at.to); }
            onClick?.(e);
          }} />
        {/* The browser's calendar. It keeps no words of its own: the keyboard always goes to the box beside it, whose order is the person's. */}
        <input ref={calendar} class="mini-datebox-cal" type="date" tabIndex={-1} aria-hidden="true" value={value} min={min} max={max} disabled={rest.disabled || !!rest.readOnly}
          onPointerDown={() => { pressed.current = true; }} onFocusOut={() => { pressed.current = false; }}
          onFocusIn={() => { if (!pressed.current) box.current?.focus(); }}
          onKeyDown={(e) => { if (e.key !== "Escape" && e.key !== "Tab" && !e.ctrlKey && !e.metaKey) box.current?.focus(); }}
          onInput={(e) => { e.stopPropagation(); settle(e.currentTarget.value); }} />
      </span>
      {wrong && <span class="hint mini-field-error mini-datebox-says" id={says} role="alert" style={{ color: "var(--danger-ink)" }}>{note}</span>}
    </span>
  );
}

export interface DateTimeInputProps { id?: string; value: string; onInput?: (at: string) => void; min?: string; max?: string; disabled?: boolean; required?: boolean; /** Names both boxes: "Another time" gives "Another time, day" and "Another time, time". */ name: string; labelled?: boolean; invalid?: boolean; describedBy?: string }
/** A day and a time (`2026-12-09T09:30`), as two boxes where the day is Mini's own. */
export function DateTimeInput({ id, value, onInput, min, max, disabled, required, name, labelled, invalid, describedBy }: DateTimeInputProps) {
  const [day = "", time = ""] = value.split("T");
  const had = useRef({ day, time });
  const [, draw] = useState(0);
  if (value) had.current = { day, time: time.slice(0, 5) };
  else if (had.current.day && had.current.time) had.current = { day: "", time: "" };
  const now = had.current;
  const put = (part: Partial<typeof now>) => {
    const next = { ...now, ...part };
    // Empty again from here, and not from outside: the part that is still there stays.
    had.current = next;
    onInput?.(next.day && next.time ? `${next.day}T${next.time}` : "");
    draw((n) => n + 1);
  };
  return (
    <span class="mini-daytime">
      <DateInput id={id} class="inp mini-datetime" value={now.day} min={min?.slice(0, 10)} max={max?.slice(0, 10)} disabled={disabled} required={required} aria-label={labelled ? undefined : `${name}, day`} aria-invalid={invalid} aria-describedby={describedBy} onInput={(d) => put({ day: d })} />
      <input class="inp mini-datetime" data-empty={now.time ? undefined : ""} type="time" value={now.time} disabled={disabled} required={required} aria-label={`${name}, time`} aria-invalid={invalid} aria-describedby={describedBy} onInput={(e) => put({ time: e.currentTarget.value })} />
    </span>
  );
}
