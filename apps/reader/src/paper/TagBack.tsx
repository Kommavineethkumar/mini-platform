// "Put a PDF where it belongs" (Labs), the back of the tag: what will be sent, a line for each thing, to look over and change.
// While a line has the focus, the words it was read from are lit on the page, and the back moves aside when it would cover
// them. Nothing is sent before the one button is pressed.
import type { JSX, RefObject } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, DateInput, Icon, Segmented, Toggle } from "@mini/kit";
import { read } from "../neighbours/client";
import { dockFor, type Dock, type Rect } from "./hang";
import type { Paper } from "./kinds";
import { oneCode } from "./look";
import { type Around, type Field, fieldsFor, frontOf, inputFor, ONCE, otherMoney, PLACES, type PlaceId, priceOf, problemOf, type Trip } from "./places";
import type { PaperDeps } from "./usePaperTag";

/** The strip the Reader's toolbar floats in. */
const BAR = 54;
/** The page scrolls to the lit words, which can take a moment to be drawn: where they stand is looked at again. */
const LOOKS = [0, 120, 400];
const NARROW = 640;

/** "US dollars": the words a number of them would take. */
const moneyName = (code: string): string => { try { return new Intl.NumberFormat(undefined, { style: "currency", currency: code, currencyDisplay: "name" }).formatToParts(2).find((p) => p.type === "currency")?.value ?? code; } catch { return code; } };

/** The currency `place` keeps: undefined while it is asked, null when it does not say. */
function useCurrency(place: PlaceId, priced: boolean, here: ReadonlySet<string>): string | null | undefined {
  const asked = PLACES[place].currency, can = priced && !!asked && here.has(asked.action);
  const [code, setCode] = useState<string | null | undefined>(can ? undefined : null);
  useEffect(() => {
    if (!can || !asked) return;
    let live = true;
    void read(asked.action, asked.input).then((a) => { const said = asked.code(a); if (live) setCode(typeof said === "string" && /^[A-Z]{3}$/.test(said) ? said : null); });
    return () => { live = false; };
  }, []);
  return code;
}

interface BackProps {
  deps: PaperDeps; paper: Paper; place: PlaceId; places: readonly PlaceId[]; trips: readonly Trip[]; here: ReadonlySet<string>; today: number;
  entryKey: string; saving: { said: string } | null; problem: string; button: RefObject<HTMLButtonElement>;
  onPlace(place: PlaceId): void; onSend(input: Record<string, unknown>): void; onClose(): void;
}
export function TagBack({ deps, paper, place, places, trips, here, today, entryKey, saving, problem, onPlace, onSend, onClose }: BackProps) {
  const { name } = PLACES[place], price = priceOf(paper), currency = useCurrency(place, !!price, here);
  const around: Around = { today, trips, currency: currency ?? null, key: entryKey };
  const fields = useMemo(() => fieldsFor(paper, place, around), [paper, place, trips, currency]);
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [wrong, setWrong] = useState<{ id: string; text: string } | null>(null);
  const values = Object.fromEntries(fields.map((f) => [f.id, typed[f.id] ?? f.value]));
  const box = useRef<HTMLElement>(null), { seen, look } = useDock(deps, box);

  // Turned over, the tag has the focus, but no line of it: the page stays where it is until the person goes to one.
  useEffect(() => { box.current?.focus({ preventScroll: true }); }, []);
  const light = (f: Field) => { if (f.at) deps.labs.go(f.at); else deps.labs.unlight(); look(); };

  const once = values.often === ONCE, trip = trips.find((t) => t.id === values.trip), other = otherMoney(paper, currency ?? null);
  const send = () => {
    if (saving || once || currency === undefined) return;
    const first = fields.find((f) => problemOf(f, values[f.id] ?? ""));
    setWrong(first ? { id: first.id, text: problemOf(first, values[first.id] ?? "") } : null);
    if (first) { box.current?.querySelector<HTMLElement>(`[data-field="${first.id}"] :is(input, select, textarea)`)?.focus({ preventScroll: true }); return; }
    onSend(inputFor(paper, place, fields, values, around));
  };
  const change = (id: string, value: string) => { setWrong(null); setTyped((t) => ({ ...t, [id]: value })); };

  const notes: string[] = [];
  if (price && other && currency) notes.push(place === "belongings" ? `The price is left out. The paper says ${price.raw}, and ${name} keeps amounts in ${moneyName(currency)}.` : `The paper says ${price.raw}. ${name} keeps amounts in ${moneyName(currency)}, and nothing is converted.`);
  else if (price && currency === null && !oneCode(price.value.currency)) notes.push(`The paper says ${price.raw}. Check that ${name} keeps amounts in the same currency.`);
  if (once) notes.push(`Bills keeps payments that come again.${places.includes("spending") ? " Once you have paid this one, put it in Spending." : ""}`);
  if (trip?.shared) notes.push(`This trip is shared with ${trip.shared}. They see the booking, but not its code.`);
  const said = problem || wrong?.text || saving?.said || "";
  return (
    <section ref={box as never} class="paper-back" role="dialog" aria-label={`${frontOf(paper, today).word}, to add to ${name}`} tabIndex={-1} data-kind={place}
      style={seen ? { left: `${seen.at.x}px`, top: `${seen.at.y}px`, maxHeight: `${seen.max}px` } : undefined}
      onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onClose(); } }}
      onFocusOut={(e) => { if (!(e.relatedTarget instanceof Node && box.current?.contains(e.relatedTarget))) deps.labs.unlight(); }}>
      <header class="paper-head">
        <span class="paper-hole" aria-hidden="true" />
        <b class="paper-word">{frontOf(paper, today).word}</b>
        <button type="button" class="paper-shut" aria-label="Turn the tag back" title="Turn the tag back" onClick={onClose}><Icon name="x" size={12} /></button>
      </header>
      {places.length > 1 && <Segmented kind="choice" label="Where it goes" items={places.map((p) => ({ value: p, label: PLACES[p].name }))} value={place} onChange={onPlace} />}
      <form class="paper-form" noValidate onSubmit={(e) => { e.preventDefault(); send(); }}>
        {fields.map((f) => <Row key={f.id} f={f} value={values[f.id] ?? ""} wrong={wrong?.id === f.id} unit={f.kind === "money" ? currency ?? (price ? oneCode(price.value.currency) || price.value.currency : "") : ""} onChange={(v) => change(f.id, v)} onFocus={() => light(f)} />)}
        {notes.map((n) => <p key={n} class="paper-note">{n}</p>)}
        <p class="paper-said" role="status" data-problem={problem || wrong ? "" : undefined}>{said}</p>
        {once && places.includes("spending") ? <Button kind="primary" onClick={() => onPlace("spending")}>Go on to Spending</Button>
          : <Button kind="primary" type="submit" busy={!!saving} disabled={!!saving || once || currency === undefined}>{saving ? "Adding…" : `Add to ${name}`}</Button>}
      </form>
    </section>
  );
}

function Row({ f, value, wrong, unit, onChange, onFocus }: { f: Field; value: string; wrong: boolean; unit: string; onChange(v: string): void; onFocus(): void }) {
  const id = `paper-${f.id}`, lines = f.kind === "lines" ? value.split("\n").filter((l) => l.trim()).length : 0;
  const common = { id, class: "inp", value, "aria-required": f.required || undefined, "aria-invalid": wrong || undefined } as const;
  let control: JSX.Element;
  if (f.kind === "switch") control = <Toggle label={f.label} on={value === "yes"} onChange={(on) => onChange(on ? "yes" : "")} />;
  else if (f.kind === "choice") control = <select {...common} onChange={(e) => onChange(e.currentTarget.value)}>{f.options?.map((o) => <option key={o.value} value={o.value} selected={o.value === value}>{o.label}</option>)}</select>;
  else if (f.kind === "lines") control = <textarea {...common} rows={1} onInput={(e) => onChange(e.currentTarget.value)} />;
  else if (f.kind === "date") control = <DateInput {...common} onInput={onChange} />;
  else control = <input {...common} type="text" inputMode={f.kind === "money" ? "decimal" : f.kind === "number" ? "numeric" : undefined} maxLength={f.max} autoComplete="off" spellcheck={false} onInput={(e) => onChange(e.currentTarget.value)} />;
  return (
    <div class="paper-row" data-field={f.id} data-lines={f.kind === "lines" ? "" : undefined} data-read={f.at ? "" : undefined} onFocusIn={onFocus}>
      {f.kind === "switch" ? <span aria-hidden="true">{f.label}</span> : <label for={id}>{f.label}{lines > 0 && <span class="paper-unit"> {lines} {lines === 1 ? "line" : "lines"}</span>}</label>}
      {control}
      {unit && <span class="paper-unit">{unit}</span>}
    </div>
  );
}

/** Where the back stands: at the top right of the pane, out of the way of the words that are lit. */
function useDock({ root, stage }: PaperDeps, box: RefObject<HTMLElement>) {
  const [seen, setSeen] = useState<{ at: Rect; max: number } | null>(null);
  const dock = useRef<Dock>("top"), timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const put = () => {
    const r = root.current?.getBoundingClientRect(), p = stage.current?.getBoundingClientRect(), card = box.current;
    if (!r || !p || !card || p.width <= 0) return;
    const pane = { x: p.left - r.left, y: p.top - r.top + BAR, w: p.width, h: Math.max(120, p.height - BAR) };
    // In a narrow pane half of it is left for the page.
    const max = Math.round(pane.w < NARROW ? Math.max(200, pane.h * 0.55) : pane.h - 24);
    const mark = stage.current?.querySelector(".mark.current, .mark.passage, .reflow [data-lit]")?.getBoundingClientRect();
    const lit = mark && mark.width > 0 ? { x: mark.left - r.left, y: mark.top - r.top, w: mark.width, h: mark.height } : null;
    const next = dockFor(pane, { w: card.offsetWidth, h: Math.min(card.scrollHeight, max) }, lit, dock.current);
    dock.current = next.dock;
    setSeen((was) => (was && was.max === max && was.at.x === next.at.x && was.at.y === next.at.y ? was : { at: next.at, max }));
  };
  const now = useRef(put);
  now.current = put;
  useLayoutEffect(() => {
    put();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => now.current());
    for (const el of [root.current, box.current]) if (el) seen.observe(el);
    return () => { seen.disconnect(); for (const t of timers.current) clearTimeout(t); };
  }, []);
  const look = () => { for (const t of timers.current) clearTimeout(t); timers.current = LOOKS.map((ms) => setTimeout(() => now.current(), ms)); };
  return { seen, look };
}
