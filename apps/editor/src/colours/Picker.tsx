// The picker of a colour in code: a field for how strong and how light, a line for the hue and one for how solid, the value as
// it will stand in the file, how well it reads, and the colours at hand. What it shows is already in the text.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { EditorView } from "@codemirror/view";
import { blendOver, contrastRatio, Field as TextField, Popover, type Rgb, Segmented } from "@mini/kit";
import { mini } from "@mini/sdk";
import { type Colour, type Form, formFor, fromHsv, habitsOf, hexOf, type Hsv, type Kind, readColour, toHsv, writeColour } from "./colour";
import { against, type Found, isStyles } from "./find";
import type { Used } from "./project";
import type { Field, Offers } from "./useColours";

const KINDS: { value: Kind; label: string }[] = [{ value: "hex", label: "Hex" }, { value: "rgb", label: "RGB" }, { value: "hsl", label: "HSL" }, { value: "oklch", label: "OKLCH" }];
const WIDTH = 272, STEP = 0.01, LEAP = 0.1;
const unit = (n: number) => Math.min(1, Math.max(0, n)), percent = (n: number) => `${Math.round(n * 100)}%`;
const rgbOf = (c: Colour): Rgb => [c.r, c.g, c.b], WHITE: Rgb = [1, 1, 1], BLACK: Rgb = [0, 0, 0];

/** What a contrast is good for, in words; the names of the rule behind it after them. */
export function readsAs(ratio: number): { words: string; grade: string; tone: "ok" | "warn" | "bad" } {
  return ratio >= 7 ? { words: "Easy to read", grade: "AAA", tone: "ok" } : ratio >= 4.5 ? { words: "Good for any text", grade: "AA", tone: "ok" } : ratio >= 3 ? { words: "Only for large text", grade: "AA large", tone: "warn" } : { words: "Too faint for text", grade: "below AA", tone: "bad" };
}
/** The number, never rounded up to a grade it does not reach. */
const said = (ratio: number): string => (Math.floor(ratio * 10) / 10).toFixed(1);

/** Dots of colours, one stop for the keyboard; the arrows walk them. */
function Dots({ label, colours, now, onPick }: { label: string; colours: readonly Used[]; now: string; onPick(hex: string): void }) {
  const row = useRef<HTMLDivElement>(null), at = Math.max(0, colours.findIndex((c) => c.hex === now));
  const move = (e: KeyboardEvent) => {
    const all = [...(row.current?.querySelectorAll<HTMLElement>("button") ?? [])], i = all.indexOf(document.activeElement as HTMLElement), across = Math.max(1, all.filter((b) => b.offsetTop === all[0]?.offsetTop).length);
    const to = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "ArrowDown" ? i + across : e.key === "ArrowUp" ? i - across : e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : -2;
    if (to === -2 || i < 0) return;
    e.preventDefault();
    all[Math.min(all.length - 1, Math.max(0, to))]?.focus();
  };
  return (
    <div class="cp-set">
      <div class="cp-label" aria-hidden="true">{label}</div>
      {/* biome-ignore lint/a11y/useSemanticElements: a row of buttons, not a form's group */}
      <div ref={row} class="cp-dots" role="group" aria-label={label} onKeyDown={move}>
        {colours.map((c, i) => {
          const words = [c.name, c.hex, c.count ? `used ${c.count === 1 ? "once" : `${c.count} times`}` : ""].filter(Boolean).join(", ");
          return <button key={c.hex} type="button" class="cp-dot" tabIndex={i === at ? 0 : -1} aria-label={words} title={words} aria-pressed={c.hex === now} style={{ "--c": c.hex }} onClick={() => onPick(c.hex)} />;
        })}
      </div>
    </div>
  );
}

export function Picker({ field, view, found, x, y, up, offers, onClose }: { field: Field; view: EditorView; found: Found; x: number; y: number; up: boolean; offers: Offers; onClose(keep: boolean, hex: string | null): void }) {
  const [hsv, setHsv] = useState<Hsv>(() => toHsv(found.colour)), [form, setForm] = useState<Form>(found.form), [text, setText] = useState(found.text), [typed, setTyped] = useState<string | null>(null);
  const plane = useRef<HTMLDivElement>(null), live = useRef(hsv); live.current = hsv;
  const doc = useMemo(() => view.state.doc.sliceString(0, field.WHOLE_MAX), []);
  const habits = useMemo(() => habitsOf(doc, isStyles(field.colourLang(view.state))), []);
  const pair = useMemo(() => against(view.state.doc.length <= field.WHOLE_MAX ? doc : "", found, (n) => offers.palette.names.get(n)), [offers.palette]);
  const colour = fromHsv(hsv), solid = hexOf({ ...colour, a: 1 }), changed = text !== found.text;

  const write = (next: string) => {
    if (field.tryColour(view, next)) { setText(next); return true; }
    mini.ui.toast("The text changed meanwhile, so the colour is left as it stands there.");
    onClose(true, null);
    return false;
  };
  const written = (c: Colour, as: Form, hue: number) => writeColour(c, as.kind === "hex" || as.kind === "name" ? { kind: "hex", upper: as.upper ?? habits.upper, short: as.short } : as, hue);
  const go = (next: Partial<Hsv>) => { const to = { ...live.current, ...next }; live.current = to; setHsv(to); setTyped(null); write(written(fromHsv(to), form, to.h)); };
  const pick = (hex: string) => { const c = readColour(hex)?.colour; if (c) go(toHsv(c, live.current.h)); };
  const back = () => { setHsv(toHsv(found.colour)); setForm(found.form); setTyped(null); write(found.text); };
  const type = (value: string) => {
    setTyped(value);
    const read = readColour(value) ?? readColour(`#${value.trim()}`);
    if (!read) return;
    setHsv(toHsv(read.colour, live.current.h)); setForm(read.form);
    write(/^[\da-f]+$/i.test(value.trim()) ? `#${value.trim()}` : value.trim());
  };
  const kind = (k: Kind) => { const as = formFor(k, k === found.form.kind ? found.form : form, habits); setForm(as); setTyped(null); write(k === found.form.kind && hexOf(colour) === hexOf(found.colour) ? found.text : written(colour, as, hsv.h)); };

  const drag = (e: PointerEvent) => {
    const box = plane.current?.getBoundingClientRect();
    if (box) go({ s: unit((e.clientX - box.left) / box.width), v: 1 - unit((e.clientY - box.top) / box.height) });
  };
  const step = (e: KeyboardEvent) => {
    const by = e.shiftKey ? LEAP : STEP, { s, v } = live.current;
    const to = e.key === "ArrowRight" ? { s: unit(s + by) } : e.key === "ArrowLeft" ? { s: unit(s - by) } : e.key === "ArrowUp" ? { v: unit(v + by) } : e.key === "ArrowDown" ? { v: unit(v - by) } : e.key === "PageUp" ? { v: unit(v + LEAP) } : e.key === "PageDown" ? { v: unit(v - LEAP) } : e.key === "Home" ? { s: 0 } : e.key === "End" ? { s: 1 } : null;
    if (!to) return;
    e.preventDefault();
    go(to);
  };
  const close = () => onClose(true, changed ? hexOf(fromHsv(live.current)) : null);
  // The first time it is drawn the field has the keyboard, so the arrows work at once.
  useEffect(() => { plane.current?.focus({ preventScroll: true }); }, []);

  const over = (ground: Rgb) => contrastRatio(blendOver(rgbOf(colour), colour.a, ground), ground);
  const known = pair && (pair.role === "text" ? over(blendOver(rgbOf(pair.colour), pair.colour.a, WHITE)) : contrastRatio(blendOver(rgbOf(pair.colour), pair.colour.a, blendOver(rgbOf(colour), colour.a, WHITE)), blendOver(rgbOf(colour), colour.a, WHITE)));
  const grade = known === null ? null : readsAs(known), hexNow = hexOf(colour);
  const recent = offers.recent.map((hex): Used => ({ hex, count: 0 }));

  return (
    <Popover x={x} y={y} up={up} width={Math.min(WIDTH, window.innerWidth - 16)} role="dialog" label={`Colour ${found.text}`} ownPlace onClose={close}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: Escape gives up here, where any other way out keeps the colour; a press beside the controls stays inside */}
      <div class="cp" tabIndex={-1} data-own-escape="" onKeyDown={(e) => { if (e.key !== "Escape" || e.isComposing) return; e.preventDefault(); e.stopPropagation(); onClose(false, null); }} style={{ "--c": hexNow, "--solid": solid, "--hue": hexOf(fromHsv({ h: hsv.h, s: 1, v: 1, a: 1 })) }}>
        {/* biome-ignore lint/a11y/useSemanticElements: it goes two ways, and a native range goes one */}
        <div ref={plane} class="cp-plane" role="slider" tabIndex={0} aria-label="How strong and how light" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(hsv.s * 100)} aria-valuetext={`Strong ${percent(hsv.s)}, light ${percent(hsv.v)}`} onKeyDown={step}
          onPointerDown={(e) => { if (e.button !== 0) return; e.preventDefault(); e.currentTarget.focus(); e.currentTarget.setPointerCapture?.(e.pointerId); drag(e); }}
          onPointerMove={(e) => { if (e.buttons & 1 && e.currentTarget.hasPointerCapture?.(e.pointerId)) drag(e); }}>
          <span class="cp-knob" aria-hidden="true" style={{ left: percent(hsv.s), top: percent(1 - hsv.v) }} />
        </div>
        <div class="cp-lines">
          <button type="button" class="cp-was" disabled={!changed} aria-label={`Back to ${found.text}`} title={changed ? `Back to ${found.text}` : undefined} onClick={back} style={{ "--was": hexOf(found.colour) }}><span /></button>
          <div class="cp-ranges">
            <input type="range" class="cp-hue" min={0} max={360} step={1} value={Math.round(hsv.h)} aria-label="Hue" aria-valuetext={`${Math.round(hsv.h)} degrees`} onInput={(e) => go({ h: Number(e.currentTarget.value) % 360 })} />
            <input type="range" class="cp-alpha" min={0} max={100} step={1} value={Math.round(hsv.a * 100)} aria-label="How solid" aria-valuetext={percent(hsv.a)} onInput={(e) => go({ a: Number(e.currentTarget.value) / 100 })} />
          </div>
        </div>
        {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears that the box was entered and left */}
        <div class="cp-value" onFocusIn={(e) => { if (e.target instanceof HTMLInputElement) e.target.select(); }} onFocusOut={() => setTyped(null)}>
          <TextField ariaLabel="Value" mono value={typed ?? text} onInput={type} onEnter={close} invalid={typed !== null && !readColour(typed) && !readColour(`#${typed.trim()}`)} />
        </div>
        <Segmented<Kind | "name"> kind="choice" label="Written as" items={KINDS} value={form.kind} onChange={(k) => { if (k !== "name") kind(k); }} />
        <div class="cp-reads">
          {pair && grade && known !== null ? <>
            <span class="cp-aa" aria-hidden="true" style={pair.role === "text" ? { color: hexNow, background: hexOf(pair.colour) } : { color: hexOf(pair.colour), background: hexNow }}>Aa</span>
            <span class="cp-words"><span aria-live="polite">{grade.words}</span><span class="cp-sub">{pair.role === "text" ? "on its background" : "for the text on it"}</span></span>
            <span class={`cp-grade ${grade.tone}`}>{said(known)}<small>{grade.grade}</small></span>
          </> : [{ name: "white", ground: WHITE }, { name: "black", ground: BLACK }].map(({ name, ground }) => {
            const r = over(ground), g = readsAs(r);
            return <span key={name} class="cp-on" title={`${g.words} on ${name}`}><span class={`cp-aa ${name}`} aria-hidden="true" style={{ color: hexNow }}>Aa</span><span class="sr-only">{`On ${name}: ${g.words}, `}</span><span class={`cp-grade ${g.tone}`}>{said(r)}<small>{g.grade}</small></span></span>;
          })}
        </div>
        {recent.length > 0 && <Dots label="Picked last" colours={recent} now={hexNow} onPick={pick} />}
        {offers.palette.used.length > 0 && <Dots label="In this project" colours={offers.palette.used} now={hexNow} onPick={pick} />}
      </div>
    </Popover>
  );
}
