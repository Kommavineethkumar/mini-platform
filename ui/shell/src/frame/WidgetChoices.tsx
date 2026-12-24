// The sheet behind "Choose what it shows…" (state/widgetOptions.ts): one row for each thing the app lets a person choose about its
// widget. A placed widget changes at once, with Undo; one more of the same widget is placed by the button, once it differs.
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, ErrorNote, Listbox, NumberField, SettingRow, Toggle } from "@mini/kit";
import { widgetOptionDefault, widgetOptionValue, withWidgetOption, type WidgetOption } from "@mini/types";
import { explain } from "../api/client";
import { appById, failToast, toast } from "../state/store";
import { askChoices, canChoose, choiceAsk, choose, optionsOf, SAME_THERE, type ChoiceAsk, type Choices } from "../state/widgetOptions";
import { addAnotherToSidebar, openWidgetTarget, sidebarWidgets, topbarWidgets } from "../state/widgets";
import { instanceKey } from "../state/widgetsModel";

type Input = Record<string, unknown> | undefined;
type Value = string | number | boolean;
const FIELD_WIDTH = 220;
/** A number is taken once the typing rests, so "14" is not first a 1. */
const TYPED_MS = 500;

/** The lists the app answers, for the settings as they are: another board has other labels. `null` while the first answer is on its way. */
function useAnswers(app: string, options: readonly WidgetOption[], input: Input) {
  const [got, setGot] = useState<Record<string, Choices & { error?: string }>>({});
  const asked = options.filter((o) => o.from);
  const sig = JSON.stringify([app, asked.map((o) => o.from), input ?? null]);
  useEffect(() => {
    let live = true;
    for (const o of asked) askChoices(app, o, input).then((c) => { if (live) setGot((g) => ({ ...g, [o.id]: c })); }, (e: unknown) => { if (live) setGot((g) => ({ ...g, [o.id]: { list: g[o.id]?.list ?? [], error: explain(e) } })); });
    return () => { live = false; };
  }, [sig]);
  return { got, waiting: asked.some((o) => !got[o.id]) };
}

function NumberRow({ o, value, onChange }: { o: WidgetOption; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState<number | null>(value);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => { setText(value); }, [value]);
  const good = (n: number | null): n is number => n !== null && Number.isInteger(n) && n >= (o.min ?? -Infinity) && n <= (o.max ?? Infinity);
  const last = useRef<() => void>();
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

/** There is one thing to show so far. The app says what makes there be more, one line for each option; its own words, else what is so. */
function NothingToChoose({ app, none }: { app: string; none: string[] }) {
  const name = appById.value.get(app)?.manifest.name ?? "the app";
  const lines = none.length ? [...new Set(none)] : [`This shows all there is in ${name} so far.`];
  return (
    <div data-nothing-to-choose="">
      <p style={{ margin: 0 }}>Nothing to choose from yet.</p>
      {lines.map((l) => <p key={l} class="muted" style={{ margin: "var(--sp-1) 0 0" }}>{l}</p>)}
      <Button style={{ marginTop: "var(--sp-3)" }} onClick={() => { choiceAsk.value = null; openWidgetTarget({ app }); }}>Open {name}</Button>
    </div>
  );
}

function Rows({ app, options, input, onChange }: { app: string; options: readonly WidgetOption[]; input: Input; onChange: (o: WidgetOption, v: Value) => void }) {
  const { got, waiting } = useAnswers(app, options, input);
  // Shown together, so a list that turns out to have nothing to choose from never comes and goes.
  if (waiting) return <p class="muted" style={{ margin: 0 }} role="status">Loading</p>;
  const rows = options.flatMap((o): { o: WidgetOption; error?: string; control: ComponentChildren }[] => {
    const v = widgetOptionValue(o, input);
    if (o.kind === "switch") return [{ o, control: <Toggle label={o.label} on={v === true} onChange={(on) => onChange(o, on)} /> }];
    if (o.kind === "number") return [{ o, control: <NumberRow o={o} value={Number(v)} onChange={(n) => onChange(o, n)} /> }];
    const fixed = o.choices ?? [], error = got[o.id]?.error;
    const list = [...fixed, ...(got[o.id]?.list ?? []).filter((c) => !fixed.some((f) => f.value === c.value))];
    const there = list.some((c) => c.value === v);
    if (list.length < 2 && v === widgetOptionDefault(o) && !error) return [];
    return [{ o, error, control: <Listbox ariaLabel={o.label} width={FIELD_WIDTH} value={String(v)} placeholder={there ? undefined : "Not here now"} onChange={(x) => onChange(o, x)}
      options={list.map((c) => ({ value: c.value, label: c.label, sub: c.hint }))} /> }];
  });
  if (!rows.length) return <NothingToChoose app={app} none={options.flatMap((o) => got[o.id]?.none ?? [])} />;
  return <>{rows.map(({ o, control, error }, i) => <div key={o.id} data-widget-option={o.id}><SettingRow first={i === 0} title={o.label} sub={error ? `Could not read the list: ${error}` : undefined} control={control} /></div>)}</>;
}

function PlacedChoices({ ask }: { ask: Extract<ChoiceAsk, { kind: "placed" }> }) {
  const w = (ask.place === "topbar" ? topbarWidgets : sidebarWidgets).value.find((x) => x.id === ask.id);
  const [why, setWhy] = useState("");
  const close = () => { choiceAsk.value = null; };
  // Taken out, its app gone, or Mini began Presenting: the sheet has nothing it may show.
  const ok = !!w && canChoose(w);
  useEffect(() => { if (!ok) close(); }, [ok]);
  if (!w || !ok) return null;
  const app = appById.value.get(w.app)?.manifest;
  return (
    <Dialog title="Choose what it shows" sub={app?.widgets?.find((x) => x.id === w.widget)?.title} width={460} onClose={close} footer={<Button kind="primary" onClick={close}>Done</Button>}>
      <Rows app={w.app} options={optionsOf(w)} input={w.input} onChange={(o, v) => setWhy(choose(ask.place, ask.id, o.id, v) ?? "")} />
      <ErrorNote error={why} />
    </Dialog>
  );
}

function AnotherChoices({ ask }: { ask: Extract<ChoiceAsk, { kind: "another" }> }) {
  const [input, setInput] = useState<Input>(undefined);
  const close = () => { choiceAsk.value = null; };
  const ok = canChoose(ask);
  useEffect(() => { if (!ok) close(); }, [ok]);
  if (!ok) return null;
  const options = optionsOf(ask);
  const title = appById.value.get(ask.app)?.manifest.widgets?.find((x) => x.id === ask.widget)?.title ?? "this widget";
  const key = instanceKey(ask.app, ask.widget, input);
  const same = sidebarWidgets.value.some((w) => instanceKey(w.app, w.widget, w.input) === key);
  const add = () => {
    try { addAnotherToSidebar({ app: ask.app, widget: ask.widget, size: ask.size, ...(input ? { input } : {}) }); } catch (e) { failToast(e); return; }
    close();
    toast(`${title} added to the sidebar`);
  };
  return (
    <Dialog title={`Add another ${title}`} sub="Choose what this one shows." width={460} onClose={close}
      footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" disabled={same} onClick={add}>Add to sidebar</Button></>}>
      <Rows app={ask.app} options={options} input={input} onChange={(o, v) => setInput(withWidgetOption(options, input, o.id, v))} />
      <p class="muted" role="status" style={{ margin: "var(--sp-2) 0 0", fontSize: "var(--fs-sm)" }}>{same ? SAME_THERE : ""}</p>
    </Dialog>
  );
}

export function WidgetChoices() {
  const ask = choiceAsk.value;
  if (!ask) return null;
  return ask.kind === "placed" ? <PlacedChoices key={`${ask.place}/${ask.id}`} ask={ask} /> : <AnotherChoices key={`${ask.app}/${ask.widget}`} ask={ask} />;
}
