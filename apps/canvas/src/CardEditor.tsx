// Changing a card on a session board (Live board, Labs). A card is a few named fields, not one text, so a double-click or Enter
// opens this beside it in place of the plain text editor. Only the fields the person changed are kept (cards.ts `editCard`), so an
// agent that writes the card meanwhile keeps the rest. A number the card's picture shows has a slider, and the words follow it.
import { MAX, type CardFace } from "@mini/boardkit";
import { Button } from "@mini/kit";
import { useEffect, useId, useRef, useState } from "preact/hooks";
import type { JSX } from "preact";
import { cardName, slideOf, slideTo, type CardChange } from "./cards";
import "./cardEditor.css";

type TextField = "title" | "value" | "note" | "when";
const LABEL: Readonly<Record<TextField, string>> = { title: "Title", value: "Value", note: "Note", when: "When" };
/** What is offered on each card. A step's state and order are the agent's; on the others an empty field can be filled in. */
const OFFERED: Readonly<Record<CardFace["as"], readonly TextField[]>> = {
  goal: ["title"], step: ["title"], thought: ["title", "note"], decision: ["title", "value", "note"], check: ["title", "value", "note", "when"], part: ["title", "value", "note", "when"],
};

const WIDTH = 260, GAP = 12, EDGE = 8, ROOM = 320;
/** How many fields a card opens with; the others are one press away. */
const FIRST = 5;
/** A step, an idea or a note comes from the plan, where its words may be this long. */
const PLAN_TEXT = 300;
/** Where the editor goes: beside the card, on the side with room for it, and always on the stage. */
export function besideCard(card: { x: number; y: number; w: number }, stage: { w: number; h: number }): { left: number; top: number; maxHeight: number } {
  const right = card.x + card.w + GAP, left = right + WIDTH + EDGE <= stage.w ? right : card.x - GAP - WIDTH;
  const top = Math.max(EDGE, Math.min(card.y, stage.h - ROOM));
  return { left: Math.max(EDGE, Math.min(left, stage.w - WIDTH - EDGE)), top, maxHeight: Math.max(120, stage.h - top - EDGE) };
}

export interface CardEditorProps {
  card: CardFace;
  /** Where it sits on the stage. */
  style: JSX.CSSProperties;
  /** False when the card is gone and nothing was kept: the editor then stays, with the words in it. */
  onSave(change: CardChange): boolean;
  /** The person may only view this board from now on: what they typed stays, to be copied. */
  viewOnly?: boolean;
  onClose(): void;
}

export function CardEditor({ card, style, onSave, viewOnly = false, onClose }: CardEditorProps) {
  // The card as it was opened: what the person changes is judged against this, whatever arrives meanwhile.
  const [was] = useState(card);
  const [change, setChange] = useState<CardChange>({});
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const [gone, setGone] = useState(false), [more, setMore] = useState(false);
  const now = { ...was, ...change, ...(change.facts ? { facts: { ...was.facts, ...change.facts } } : {}), ...(change.object ? { object: { ...was.object, ...change.object } } : {}) } as CardFace;
  const slide = slideOf(now);
  const set = (next: CardChange) => setChange((c) => ({ ...c, ...next }));

  const differs = (a: unknown, b: unknown) => JSON.stringify(a || undefined) !== JSON.stringify(b);
  const kept = (): CardChange => Object.fromEntries(Object.entries(change).flatMap(([k, v]): [string, unknown][] => {
    const before = was[k as keyof CardFace];
    if (typeof v !== "object" || v === null) return differs(v, before) ? [[k, v]] : [];
    const changed = Object.entries(v).filter(([name, x]) => (x ?? "") !== ((before as Record<string, unknown> | undefined)?.[name] ?? ""));
    return changed.length ? [[k, Object.fromEntries(changed)]] : [];
  }));
  const save = () => {
    const c = kept();
    if (viewOnly && Object.keys(c).length) return;
    if (Object.keys(c).length && onSave(c) === false) setGone(true);
    else onClose();
  };
  const most = (f: TextField): number => Math.max(was.as === "step" || was.as === "thought" ? PLAN_TEXT : f === "title" && was.as === "goal" ? MAX.goal : MAX[f], was[f]?.length ?? 0);
  const latest = useRef(save);
  latest.current = save;
  useEffect(() => {
    const el = form.current?.querySelector<HTMLInputElement>(`[data-field="${was.value ? "value" : "title"}"]`);
    el?.focus();
    // As leaving a text does: a press anywhere else keeps what was typed.
    const away = (e: Event) => { if (!form.current?.contains(e.target as Node)) latest.current(); };
    document.addEventListener("pointerdown", away, true);
    return () => document.removeEventListener("pointerdown", away, true);
  }, []);

  // With nothing typed there is nothing to keep open for.
  useEffect(() => { if (viewOnly && !Object.keys(kept()).length) onClose(); }, [viewOnly]);

  const words = OFFERED[was.as].map((f) => ({ key: `${id}-${f}`, row: (
    <div key={f} class="card-edit-row">
      <label for={`${id}-${f}`}>{LABEL[f]}</label>
      {f === "note" || (f === "title" && was.as === "goal")
        ? <textarea id={`${id}-${f}`} class="inp" data-field={f} rows={2} maxLength={most(f)} value={now[f] ?? ""} onInput={(e) => set({ [f]: e.currentTarget.value })} />
        : <input id={`${id}-${f}`} class="inp" data-field={f} maxLength={most(f)} value={now[f] ?? ""} onInput={(e) => set({ [f]: e.currentTarget.value })} />}
    </div>
  ) }));
  const number = slide ? [{ key: `${id}-slide`, row: (
    <div key="slide" class="card-edit-row">
      <label for={`${id}-slide`}>Number</label>
      <div class="mini-range-row">
        <input id={`${id}-slide`} class="mini-range" type="range" min={slide.min} max={slide.max} step={slide.step} value={slide.now}
          style={{ "--p": `${((slide.now - slide.min) / (slide.max - slide.min)) * 100}%` } as never}
          onInput={(e) => set(slideTo(now, Number(e.currentTarget.value)))} />
        <span class="mini-range-v" aria-hidden="true">{slide.now}</span>
      </div>
    </div>
  ) }] : [];
  const facts = was.as === "step" ? [] : Object.entries(now.facts ?? {}).map(([k, v]) => ({ key: `${id}-fact-${k}`, row: (
    <div key={`fact-${k}`} class="card-edit-row">
      <label for={`${id}-fact-${k}`}>{k}</label>
      <input id={`${id}-fact-${k}`} class="inp" maxLength={MAX.factValue} value={v} onInput={(e) => set({ facts: { ...change.facts, [k]: e.currentTarget.value } })} />
    </div>
  ) }));
  // The number stands with the words it changes, near the top, so it is never behind the button.
  const rows = [...words.slice(0, 2), ...number, ...words.slice(2), ...facts], next = rows[FIRST]?.key;
  // Pressing the button takes it away, so the keyboard goes on to the first field it brought.
  useEffect(() => { if (more && next) form.current?.querySelector<HTMLElement>(`#${CSS.escape(next)}`)?.focus(); }, [more]);

  const name = cardName(was);
  return (
    <form ref={form} class="card-edit" style={style} aria-label={`Change ${name}`} onSubmit={(e) => { e.preventDefault(); save(); }}
      onKeyDown={(e) => {
        e.stopPropagation(); // the board's own keys stay out of it
        if (e.key === "Escape") { e.preventDefault(); onClose(); }
        else if (e.key === "Enter" && !e.isComposing && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
      }}>
      <div class="card-edit-name">{name}</div>
      {(more ? rows : rows.slice(0, FIRST)).map((r) => r.row)}
      {!more && rows.length > FIRST && <Button size="sm" kind="ghost" type="button" onClick={() => setMore(true)}>More fields</Button>}
      {gone && <div class="card-edit-gone" role="alert">This card is no longer on the board, so the change was not kept. Copy what you need, then press Cancel.</div>}
      {viewOnly && !gone && <div class="card-edit-gone" role="alert">You can only view this board now, so the change was not kept. Copy what you need, then press Cancel.</div>}
      <div class="card-edit-acts">
        <Button size="sm" kind="ghost" type="button" onClick={onClose}>Cancel</Button>
        <Button size="sm" kind="primary" type="submit" disabled={viewOnly}>Keep</Button>
      </div>
    </form>
  );
}
