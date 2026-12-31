// Form controls the kit did not have: a slider, a number field, date and time fields, a colour well and a file picker.
// Every one keeps the browser's own input underneath (keyboard, pickers, assistive technology and form behaviour come
// for free) and themes what the browser draws through tokens (controls.css), so all ten themes and both schemes get them.
// Each is a controlled component like `Field`: `value` in, `onInput` out. Labels, hints and errors share one shell.
import type { ComponentChildren } from "preact";
import { useRef } from "preact/hooks";
import { Button, Icon, useFieldId } from "./components";
import { DateInput, DateTimeInput, ownDateShape } from "./dateBox";
import { useFileDrop } from "./fileDrop";
import { useHoldPress } from "./holdPress";

interface ShellProps {
  label?: string;
  ariaLabel?: string;
  hint?: ComponentChildren;
  error?: string;
  invalid?: boolean;
  disabled?: boolean;
  name?: string;
  width?: number | string;
  describedBy?: string;
}

/** The label above, the hint or error below. `children(id, describedby)` draws the input. */
function Shell(props: ShellProps & { id: string; children: (a: { describedby: string | undefined; invalid: boolean | undefined }) => ComponentChildren }) {
  const note = props.error ?? props.hint;
  const describedby = [note ? `${props.id}-d` : "", props.invalid ? props.describedBy ?? "" : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div style={{ width: props.width, maxWidth: "100%" }}>
      {props.label && <label class="lbl" for={props.id}>{props.label}</label>}
      {props.children({ describedby, invalid: props.error || props.invalid ? true : undefined })}
      {props.error
        ? <div key="error" id={`${props.id}-d`} class="hint mini-field-error" role="alert" style={{ color: "var(--danger-ink)" }}>{props.error}</div>
        : props.hint && <div key="hint" id={`${props.id}-d`} class="hint">{props.hint}</div>}
    </div>
  );
}

const nameOf = (p: ShellProps) => (p.label ? undefined : p.ariaLabel);

// ------------------------------------------------------------------ Range

export interface RangeProps extends ShellProps {
  value: number;
  onInput?: (v: number) => void;
  min?: number;
  max?: number;
  step?: number;
  /** Show the value to the right (default true). */
  showValue?: boolean;
  /** How the shown value is written (default: the number). */
  format?: (v: number) => string;
}

/** Percent of the way from min to max, clamped; what fills the track up to the thumb. */
export function rangePercent(value: number, min: number, max: number): number {
  if (!(max > min)) return 0;
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
}

/** A slider. Arrow keys, Home, End and PageUp/PageDown work as on the native input, which it is. */
export function Range(props: RangeProps) {
  const id = useFieldId("r");
  const min = props.min ?? 0;
  const max = props.max ?? 100;
  const text = (props.format ?? String)(props.value);
  return (
    <Shell {...props} id={id}>
      {({ describedby, invalid }) => (
        <div class="mini-range-row">
          <input id={id} class="mini-range" type="range" name={props.name} min={min} max={max} step={props.step ?? 1} value={props.value} disabled={props.disabled}
            aria-label={nameOf(props)} aria-invalid={invalid} aria-describedby={describedby} aria-valuetext={props.format ? text : undefined}
            style={{ "--p": `${rangePercent(props.value, min, max)}%` } as never}
            onInput={(e) => props.onInput?.(Number((e.target as HTMLInputElement).value))} />
          {/* The slider itself says its value as it moves; an <output> is a live status too, so it would be said twice. */}
          {props.showValue !== false && <output class="mini-range-v" for={id} aria-hidden="true">{text}</output>}
        </div>
      )}
    </Shell>
  );
}

// ------------------------------------------------------------------ NumberField

export interface NumberFieldProps extends ShellProps {
  /** `null` is an empty field. */
  value: number | null;
  onInput?: (v: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  placeholder?: string;
  /** Text after the number (a unit): `min`, `px`, `%`. */
  unit?: string;
  /** Draw themed − and + buttons. Without them the native steppers are hidden; the arrow keys still step. */
  steppers?: boolean;
  mono?: boolean;
}

const clamp = (v: number, min?: number, max?: number) => Math.min(max ?? Infinity, Math.max(min ?? -Infinity, v));
/** One step up or down from `value`, kept inside the bounds and free of float noise (0.1 + 0.2). */
export function stepNumber(value: number | null, dir: 1 | -1, step = 1, min?: number, max?: number): number {
  const decimals = (String(step).split(".")[1] ?? "").length;
  const next = (value ?? (min ?? 0) - (dir === 1 ? step : -step)) + dir * step;
  return clamp(Number(next.toFixed(decimals)), min, max);
}

/** One of the two buttons at the end of a number: a press is one step, and held down it goes on counting (holdPress.ts). */
function StepButton({ label, icon, disabled, onStep }: { label: string; icon: "minus" | "plus"; disabled?: boolean; onStep: () => void }) {
  const hold = useHoldPress(onStep, !disabled);
  return <button type="button" tabIndex={-1} aria-label={label} disabled={disabled} {...hold}><Icon name={icon} size={11} /></button>;
}

export function NumberField(props: NumberFieldProps) {
  const id = useFieldId("n");
  const change = (dir: 1 | -1) => props.onInput?.(stepNumber(props.value, dir, props.step, props.min, props.max));
  // "1.0" on the way to "1.05" is the number 1 already. Written back as "1" it lost what was typed, and the next 5 made 15 of it.
  const box = useRef<HTMLInputElement>(null), typed = box.current?.value ?? "";
  const shown = typed !== "" && Number(typed) === props.value ? typed : props.value ?? "";
  return (
    <Shell {...props} id={id}>
      {({ describedby, invalid }) => (
        <div class="mini-num" data-steppers={props.steppers ? "" : undefined} data-unit={props.unit ? "" : undefined}>
          <input ref={box} id={id} class="inp" type="number" inputMode="decimal" name={props.name} value={shown} min={props.min} max={props.max} step={props.step} placeholder={props.placeholder}
            disabled={props.disabled} aria-label={nameOf(props)} aria-invalid={invalid} aria-describedby={[props.unit ? `${id}-u` : "", describedby ?? ""].filter(Boolean).join(" ") || undefined}
            style={props.mono ? { fontFamily: "var(--mono)" } : undefined}
            onInput={(e) => { const raw = (e.target as HTMLInputElement).value; props.onInput?.(raw === "" ? null : Number(raw)); }} />
          {/* Read with the box ("7, days"), not as a word of its own after it. */}
          {props.unit && <span class="mini-num-unit" id={`${id}-u`} aria-hidden="true">{props.unit}</span>}
          {props.steppers && (
            <span class="mini-num-steps">
              <StepButton label="Decrease" icon="minus" disabled={props.disabled || (props.min !== undefined && props.value !== null && props.value <= props.min)} onStep={() => change(-1)} />
              <StepButton label="Increase" icon="plus" disabled={props.disabled || (props.max !== undefined && props.value !== null && props.value >= props.max)} onStep={() => change(1)} />
            </span>
          )}
        </div>
      )}
    </Shell>
  );
}

// ------------------------------------------------------------------ DateField, TimeField

export interface DateTimeProps extends ShellProps {
  /** ISO text the native input uses: `2026-12-09` for a date, `09:30` for a time. "" is empty. */
  value: string;
  onInput?: (v: string) => void;
  min?: string;
  max?: string;
  step?: number | string;
  required?: boolean;
}

function DateTime(props: DateTimeProps & { type: "date" | "time" | "datetime-local" }) {
  const id = useFieldId("d");
  return (
    <Shell {...props} id={id}>
      {({ describedby, invalid }) => props.type === "datetime-local" && ownDateShape()
        ? <DateTimeInput id={id} value={props.value} min={props.min} max={props.max} required={props.required} disabled={props.disabled} name={props.label ?? props.ariaLabel ?? "Day and time"} labelled={!!props.label} invalid={invalid} describedBy={describedby} onInput={props.onInput} />
        : props.type === "date"
          ? <DateInput id={id} class="inp mini-datetime" data-empty={props.value ? undefined : ""} name={props.name} value={props.value} min={props.min} max={props.max} step={props.step} required={props.required}
              disabled={props.disabled} aria-label={nameOf(props)} aria-invalid={invalid} aria-describedby={describedby} onInput={props.onInput} />
          : <input id={id} class="inp mini-datetime" data-empty={props.value ? undefined : ""} type={props.type} name={props.name} value={props.value} min={props.min} max={props.max} step={props.step} required={props.required}
              disabled={props.disabled} aria-label={nameOf(props)} aria-invalid={invalid} aria-describedby={describedby}
              onInput={(e) => props.onInput?.((e.target as HTMLInputElement).value)} />}
    </Shell>
  );
}

/** A day, typed and shown in the order used where the person is (dateBox.tsx), with the browser's calendar behind its button. */
export const DateField = (props: DateTimeProps) => <DateTime {...props} type="date" />;
/** The browser's time input, drawn as a kit field with a themed clock icon. */
export const TimeField = (props: DateTimeProps) => <DateTime {...props} type="time" />;
/** Date and time (`2026-12-09T09:30`): one box of the browser's, or two where the day is written Mini's way. */
export const DateTimeField = (props: DateTimeProps) => <DateTime {...props} type="datetime-local" />;

// ------------------------------------------------------------------ ColorField

export interface ColorFieldProps extends ShellProps {
  /** `#rrggbb`. */
  value: string;
  onInput?: (v: string) => void;
  /** Show the hex code next to the well (default true). */
  showValue?: boolean;
}

/** A colour well: the browser's colour picker behind a themed swatch, with the hex written beside it. */
export function ColorField(props: ColorFieldProps) {
  const id = useFieldId("c");
  return (
    <Shell {...props} id={id}>
      {({ describedby, invalid }) => (
        <div class="mini-color-row">
          <input id={id} class="mini-color" type="color" name={props.name} value={props.value} disabled={props.disabled} aria-label={nameOf(props)} aria-invalid={invalid} aria-describedby={describedby}
            onInput={(e) => props.onInput?.((e.target as HTMLInputElement).value)} />
          {props.showValue !== false && <output class="mini-color-v" for={id}>{props.value.toUpperCase()}</output>}
        </div>
      )}
    </Shell>
  );
}

// ------------------------------------------------------------------ FilePicker

export interface FilePickerProps extends ShellProps {
  /** Names shown beside the button; pass the chosen files' names so the text follows your state. */
  fileNames?: string[];
  onFiles?: (files: File[]) => void;
  accept?: string;
  multiple?: boolean;
  /** Button text (default "Choose file", "Choose files" when `multiple`). */
  buttonLabel?: string;
  /** Text while nothing is chosen (default "No file chosen"). */
  emptyText?: string;
}

/** A kit button that opens the browser's file dialog, and the chosen name(s) as text. The real input stays in the form. A file dragged onto it
 *  is taken as if it had been chosen; while one is dragged over the window the row says so (fileDrop.ts). */
export function FilePicker(props: FilePickerProps) {
  const id = useFieldId("fp");
  const ref = useRef<HTMLInputElement>(null);
  const names = props.fileNames ?? [];
  const row = useRef<HTMLDivElement>(null);
  const drop = useFileDrop(row, { accept: props.accept, multiple: props.multiple, disabled: props.disabled, onFiles: (f) => props.onFiles?.(f) });
  const words = props.buttonLabel ?? (props.multiple ? "Choose files" : "Choose file");
  // The label belongs to the browser's input, which the keyboard never meets: without it here, every picker of a form is "Choose file".
  const what = props.label ?? props.ariaLabel;
  const shown = drop.says ?? (names.length > 1 ? `${names.length} files` : names[0]);
  return (
    <Shell {...props} id={id}>
      {({ describedby }) => (
        <div ref={row} class="mini-file" data-drop={drop.state}>
          <input ref={ref} id={id} class="mini-file-in" type="file" name={props.name} accept={props.accept} multiple={props.multiple} disabled={props.disabled} tabIndex={-1} aria-hidden="true"
            onChange={(e) => { const el = e.target as HTMLInputElement; props.onFiles?.(Array.from(el.files ?? [])); el.value = ""; }} />
          <Button size="sm" disabled={props.disabled} label={what ? `${words}, ${what}` : undefined} describedBy={describedby} onClick={() => ref.current?.click()}>{words}</Button>
          <span class="mini-file-n" data-empty={shown ? undefined : ""} title={names.length > 1 ? names.join(", ") : undefined} aria-live="polite">{shown ?? props.emptyText ?? "No file chosen"}</span>
        </div>
      )}
    </Shell>
  );
}
