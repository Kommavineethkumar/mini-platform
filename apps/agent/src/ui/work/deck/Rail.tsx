// The controls beside the canvas: what the person turns while the Agent works. Each one is an instruction in words, never a permission,
// and the Agent reads it at its next step.
import { Button, Field, IconButton, LinkButton, NumberField, Range, Segmented, Select, TextArea, Toggle } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { TIMES, timeWords } from "../../../core/harness/time";
import { controlsOf, valueOf } from "../../../core/harness/work";
import type { Control, ControlValue, Fill, WorkSpec, WorkState } from "../../../core/harness/types";
import type { Controller, UiState } from "../../controller";
import { Learned } from "../WorkPanel";
import { Look } from "./Look";

const ANY = "any", timeKey = (m: number | null | undefined): string => (m === null ? ANY : m === undefined ? "" : String(m));

function Knob({ c, value, onTurn, onDrop }: { c: Control; value: ControlValue; onTurn: (v: ControlValue) => void; onDrop?: () => void }) {
  // A slider moves many times on its way: the last place is what counts.
  const [here, setHere] = useState(value), moving = useRef(false), keep = useRef(onTurn);
  keep.current = onTurn;
  useEffect(() => { if (!moving.current) setHere(value); }, [value]);
  useEffect(() => { if (!moving.current) return; const t = setTimeout(() => { moving.current = false; keep.current(here); }, 350); return () => clearTimeout(t); }, [here]);
  const move = (v: ControlValue) => { moving.current = true; setHere(v); };
  const say = c.shape === "number" ? `${here}${c.unit ? ` ${c.unit}` : ""}` : c.shape === "steps" ? String(here) : "";
  return (
    <div class="dk-knob" title={c.about}>
      <div class="dk-knob-top"><span>{c.label}</span>{c.shape === "switch" ? <Toggle on={here === true} label={c.label} onChange={(v) => onTurn(v)} /> : <b>{say}</b>}{onDrop && <IconButton icon="x" size={11} label={`Take out ${c.label}`} onClick={onDrop} />}</div>
      {c.shape === "number" && <Range ariaLabel={c.label} value={Number(here)} min={c.min} max={c.max} step={c.step} showValue={false} format={(v) => `${v}${c.unit ? ` ${c.unit}` : ""}`} onInput={move} />}
      {c.shape === "steps" && <>
        <Range ariaLabel={c.label} value={Math.max(0, c.options.indexOf(String(here)))} min={0} max={c.options.length - 1} step={1} showValue={false} format={(v) => c.options[v] ?? ""} onInput={(v) => move(c.options[v]!)} />
        <div class="dk-ends" aria-hidden="true"><span>{c.options[0]}</span><span>{c.options.at(-1)}</span></div>
      </>}
    </div>
  );
}

/** The first thing to type in, as soon as its box is there. */
export const focusIn = (el: HTMLElement | null): void => { const f = el?.querySelector<HTMLElement>("input, textarea"); if (f && !el!.contains(document.activeElement)) f.focus(); };

type Shape = Control["shape"];
export function NewControl({ onAdd, onClose }: { onAdd: (x: unknown) => Promise<boolean>; onClose: () => void }) {
  const [label, setLabel] = useState(""), [shape, setShape] = useState<Shape>("steps"), [options, setOptions] = useState(""), [max, setMax] = useState<number | null>(10), [no, setNo] = useState(false);
  const list = options.split(",").map((o) => o.trim()).filter(Boolean), ok = !!label.trim() && (shape !== "steps" || list.length > 1) && (shape !== "number" || !!max);
  const add = async () => { if (await onAdd({ label, shape, options: list, min: 0, max: max ?? 10, step: 1, start: shape === "number" ? Math.round((max ?? 10) / 2) : undefined })) onClose(); else setNo(true); };
  return (
    <form class="dk-new" onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); if (ok) void add(); }}>
      <Field label="What to control" value={label} onInput={setLabel} placeholder="How careful it is" autoFocus {...(no ? { error: "There is no room for more. Take one out first." } : {})} />
      <Select label="How" value={shape} onChange={(v) => setShape(v)} options={[{ value: "steps", label: "From one end to the other" }, { value: "number", label: "A number" }, { value: "switch", label: "On or off" }]} />
      {shape === "steps" && <Field label="From one end to the other, with commas" value={options} onInput={setOptions} placeholder="Quick, Usual, Careful" />}
      {shape === "number" && <NumberField label="Up to" value={max} onInput={setMax} min={1} steppers />}
      <div class="wp-acts"><Button size="sm" onClick={onClose}>Cancel</Button><Button size="sm" kind="primary" type="submit" disabled={!ok}>Add</Button></div>
    </form>
  );
}

/** One line until it is pressed: what was said, or what could be. */
function Box({ f, value, by, onKeep }: { f: Fill; value: string; by?: string; onKeep: (t: string) => void }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(value), btn = useRef<HTMLButtonElement>(null), last = useRef({ open, text, value, onKeep });
  last.current = { open, text, value, onKeep };
  const keep = () => { const l = last.current; if (l.open && l.text !== l.value) l.onKeep(l.text); }, done = () => { keep(); setOpen(false); };
  // Kept when the person stops for a moment too: the message may be sent with the box still open.
  useEffect(() => { if (!open || text === value) return; const t = setTimeout(keep, 500); return () => clearTimeout(t); }, [text, open]);
  useEffect(() => keep, []);
  if (open) return <div class="dk-box open" ref={focusIn} onFocusOut={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) done(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); done(); requestAnimationFrame(() => btn.current?.focus()); } }}><TextArea label={f.label} value={text} rows={3} placeholder={f.hint} onInput={setText} {...(by ? { hint: `Filled in by ${by}` } : {})} /></div>;
  return <button ref={btn} type="button" class="dk-box" onClick={() => { setText(value); setOpen(true); }}><span class="dk-cap">{f.label}{f.need && !value && <span class="dk-warn"> · helps most</span>}</span><span class={value ? "dk-box-text" : "dk-box-text muted"}>{value || (f.hint ? `For example: ${f.hint.charAt(0).toLowerCase()}${f.hint.slice(1)}` : "Nothing yet")}</span></button>;
}

export function Rail({ c, s, spec, w, about, name, setupKit }: { c: Controller; s: UiState; name: string; spec: WorkSpec; w: WorkState; about: string; setupKit?: import("@mini/boardkit").BoardKit }) {
  const [adding, setAdding] = useState(false), own = new Set((w.controls ?? []).map((x) => x.id));
  return (
    <aside class="dk-rail" aria-label="Controls">
      <p class="muted dk-about">{about}</p>
      <section class="dk-part" aria-label="How it works">
        {controlsOf(spec, w).map((k) => <Knob key={k.id} c={k} value={valueOf(k, w)} onTurn={(v) => void c.workPanel.turn(spec, k.id, v)} {...(own.has(k.id) ? { onDrop: () => void c.workPanel.dropControl(k.id) } : {})} />)}
        {adding ? <NewControl onAdd={(x) => c.workPanel.addControl(spec, x)} onClose={() => setAdding(false)} /> : <div><Button size="sm" kind="ghost" icon="plus" onClick={() => setAdding(true)}>Add a control</Button></div>}
      </section>
      <section class="dk-part">
        <span class="dk-cap" id="dk-time">Your time for questions, in minutes{w.asked > 0 ? `. ${timeWords(w)}` : ""}</span>
        <Segmented kind="choice" label="Your time for questions" value={timeKey(w.minutes)} items={TIMES.map((m) => ({ value: timeKey(m), label: m === 0 ? "None" : m === null ? "Any" : String(m) }))} onChange={(v) => void c.workPanel.minutes(v === ANY ? null : Number(v))} />
      </section>
      <section class="dk-part dk-boxes" aria-label="What it goes by">
        {spec.fill.map((f) => <Box key={f.id} f={f} value={w.fill[f.id] ?? ""} by={w.by?.[f.id]} onKeep={(t) => void c.workPanel.fill(spec, f.id, t)} />)}
      </section>
      <Look c={c} s={s} w={w} setup={name} {...(setupKit ? { setupKit } : {})} />
      <details class="ag-fold" open={!!s.workPanel?.kept.suggestions.length || undefined}><summary>What it learned</summary><Learned c={c} s={s} /></details>
      {w.closed && <p class="muted dk-small">This task read something private, so nothing it learned is carried on.</p>}
      <LinkButton tone="muted" onClick={() => void c.setups.open()}>Change the setup itself</LinkButton>
    </aside>
  );
}
