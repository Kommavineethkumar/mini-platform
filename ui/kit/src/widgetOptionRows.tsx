// The rows of "Choose what it shows…" (`widgets[].options`, CONTRACT § 3.7): one for each thing the app lets a person choose. What it
// needs from its place is how to ask the app (`ask`) and what to do with a choice. Drawn by the shell's sheet
// (ui/shell/src/frame/WidgetChoices.tsx) and the Dashboard's (apps/dashboard/src/ui/ChoicesDialog.tsx).
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { widgetOptionDefault, widgetOptionValue, type WidgetChoice, type WidgetOption } from "@mini/types";
import { ChoicePick } from "./choicePick";
import { Button, SettingRow, Toggle } from "./components";
import { NumberField } from "./controls";

type Input = Record<string, unknown> | undefined;
type Value = string | number | boolean;
/** What `from` answered: the choices, what makes there be some, and whether it has others (typed words are asked for too). */
export interface WidgetChoiceAnswer { list: WidgetChoice[]; none?: string; more?: boolean }
export interface WidgetOptionRowsProps {
  appName: string;
  options: readonly WidgetOption[];
  input: Input;
  /** Ask the option's `from`, for the settings as they are and the words typed to find one. Refused or failed: an error in words. */
  ask: (o: WidgetOption, typed?: string) => Promise<WidgetChoiceAnswer>;
  onChange: (o: WidgetOption, value: Value) => void;
  onOpenApp: () => void;
}
const FIELD_WIDTH = 220;
/** A number is taken once the typing rests, so "14" is not first a 1. */
const TYPED_MS = 500;

function NumberRow({ o, value, onChange }: { o: WidgetOption; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<number | null>(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(), last = useRef<() => void>();
  useEffect(() => { setText(value); }, [value]);
  const good = (n: number | null): n is number => n !== null && Number.isInteger(n) && n >= (o.min ?? -Infinity) && n <= (o.max ?? Infinity);
  // Closing the sheet right after typing keeps what was typed.
  useEffect(() => () => { clearTimeout(timer.current); last.current?.(); }, []);
  return (
    <NumberField ariaLabel={o.label} value={text} min={o.min} max={o.max} steppers width={130}
      error={good(text) ? undefined : o.min !== undefined && o.max !== undefined ? `From ${o.min} to ${o.max}.` : "Write a whole number."}
      onInput={(n) => {
        setText(n);
        clearTimeout(timer.current);
        last.current = good(n) ? () => { last.current = undefined; onChange(n); } : undefined;
        if (last.current) timer.current = setTimeout(() => last.current?.(), TYPED_MS);
      }} />
  );
}

export function WidgetOptionRows({ appName, options, input, ask, onChange, onOpenApp }: WidgetOptionRowsProps) {
  const [got, setGot] = useState<Record<string, WidgetChoiceAnswer & { error?: string }>>({});
  const asked = options.filter((o) => o.from), sig = JSON.stringify([asked.map((o) => o.from), input ?? null]);
  // Asked again after each change: another board has other labels.
  useEffect(() => {
    let live = true;
    const put = (id: string, c: (was: WidgetChoiceAnswer | undefined) => WidgetChoiceAnswer & { error?: string }) => { if (live) setGot((g) => ({ ...g, [id]: c(g[id]) })); };
    for (const o of asked) ask(o).then((c) => put(o.id, () => c), (e: unknown) => put(o.id, (was) => ({ list: was?.list ?? [], error: e instanceof Error ? e.message : String(e) })));
    return () => { live = false; };
  }, [sig]);
  // Shown together, so a list that turns out to have nothing to choose from never comes and goes.
  if (asked.some((o) => !got[o.id])) return <p class="muted" style={{ margin: 0 }} role="status">Loading</p>;
  const rows = options.flatMap((o): { o: WidgetOption; error?: string; control: ComponentChildren }[] => {
    const v = widgetOptionValue(o, input), answer = got[o.id];
    if (o.kind === "switch") return [{ o, control: <Toggle label={o.label} on={v === true} onChange={(on) => onChange(o, on)} /> }];
    if (o.kind === "number") return [{ o, control: <NumberRow o={o} value={Number(v)} onChange={(n) => onChange(o, n)} /> }];
    const fixed = o.choices ?? [], list = [...fixed, ...(answer?.list ?? []).filter((c) => !fixed.some((f) => f.value === c.value))];
    if (list.length < 2 && v === widgetOptionDefault(o) && !answer?.error) return [];
    return [{ o, error: answer?.error, control: <ChoicePick label={o.label} width={FIELD_WIDTH} value={String(v)} choices={list} onChange={(x) => onChange(o, x)}
      placeholder={list.some((c) => c.value === v) ? undefined : "Not here now"} find={answer?.more ? (typed) => ask(o, typed).then((c) => c.list) : undefined} /> }];
  });
  if (!rows.length) {
    const none = [...new Set(options.flatMap((o) => got[o.id]?.none ?? []))];
    return (
      <div data-nothing-to-choose="">
        <p style={{ margin: 0 }}>Nothing to choose from yet.</p>
        {(none.length ? none : [`This shows all there is in ${appName} so far.`]).map((l) => <p key={l} class="muted" style={{ margin: "var(--sp-1) 0 0" }}>{l}</p>)}
        <Button style={{ marginTop: "var(--sp-3)" }} onClick={onOpenApp}>Open {appName}</Button>
      </div>
    );
  }
  return <>{rows.map(({ o, control, error }, i) => <div key={o.id} data-widget-option={o.id}><SettingRow first={i === 0} title={o.label} sub={error ? `Could not read the list: ${error}` : undefined} control={control} /></div>)}</>;
}
