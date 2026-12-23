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
/** Where the editor goes: beside the card, on the side with room for it, and always on the stage. */
export function besideCard(card: { x: number; y: number; w: number }, stage: { w: number; h: number }): { left: number; top: number } {
  const right = card.x + card.w + GAP, left = right + WIDTH + EDGE <= stage.w ? right : card.x - GAP - WIDTH;
  return { left: Math.max(EDGE, Math.min(left, stage.w - WIDTH - EDGE)), top: Math.max(EDGE, Math.min(card.y, stage.h - ROOM)) };
}

export interface CardEditorProps {
  card: CardFace;
  /** Where it sits on the stage. */
  style: JSX.CSSProperties;
  onSave(change: CardChange): void;
  onClose(): void;
}

export function CardEditor({ card, style, onSave, onClose }: CardEditorProps) {
  // The card as it was opened: what the person changes is judged against this, whatever arrives meanwhile.
  const [was] = useState(card);
  const [change, setChange] = useState<CardChange>({});
  const form = useRef<HTMLFormElement>(null);
  const id = useId();
  const now: CardFace = { ...was, ...change };
  const slide = slideOf(now);
  const set = (next: CardChange) => setChange((c) => ({ ...c, ...next }));

  const kept = (): CardChange => Object.fromEntries(Object.entries(change).filter(([k, v]) => JSON.stringify(v || undefined) !== JSON.stringify(was[k as keyof CardFace])));
  const save = () => { const c = kept(); if (Object.keys(c).length) onSave(c); onClose(); };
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

  const name = cardName(was);
  return (
    <form ref={form} class="card-edit" style={style} aria-label={`Change ${name}`} onSubmit={(e) => { e.preventDefault(); save(); }}
      onKeyDown={(e) => {
        e.stopPropagation(); // the board's own keys stay out of it
        if (e.key === "Escape") { e.preventDefault(); onClose(); }
        else if (e.key === "Enter" && !e.isComposing && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); }
      }}>
      <div class="card-edit-name">{name}</div>
      {OFFERED[was.as].map((f) => (
        <div key={f} class="card-edit-row">
          <label for={`${id}-${f}`}>{LABEL[f]}</label>
          {f === "note" || (f === "title" && was.as === "goal")
            ? <textarea id={`${id}-${f}`} class="inp" data-field={f} rows={2} maxLength={f === "note" ? MAX.note : MAX.goal} value={now[f] ?? ""} onInput={(e) => set({ [f]: e.currentTarget.value })} />
            : <input id={`${id}-${f}`} class="inp" data-field={f} maxLength={MAX[f]} value={now[f] ?? ""} onInput={(e) => set({ [f]: e.currentTarget.value })} />}
        </div>
      ))}
      {slide && (
        <div class="card-edit-row">
          <label for={`${id}-slide`}>Number</label>
          <div class="mini-range-row">
            <input id={`${id}-slide`} class="mini-range" type="range" min={slide.min} max={slide.max} step={slide.step} value={slide.now}
              style={{ "--p": `${((slide.now - slide.min) / (slide.max - slide.min)) * 100}%` } as never}
              onInput={(e) => set(slideTo(now, Number(e.currentTarget.value)))} />
            <span class="mini-range-v" aria-hidden="true">{slide.now}</span>
          </div>
        </div>
      )}
      {was.as !== "step" && Object.entries(now.facts ?? {}).map(([k, v]) => (
        <div key={k} class="card-edit-row">
          <label for={`${id}-fact-${k}`}>{k}</label>
          <input id={`${id}-fact-${k}`} class="inp" maxLength={MAX.factValue} value={v} onInput={(e) => set({ facts: { ...now.facts, [k]: e.currentTarget.value } })} />
        </div>
      ))}
      <div class="card-edit-acts">
        <Button size="sm" kind="ghost" type="button" onClick={onClose}>Cancel</Button>
        <Button size="sm" kind="primary" type="submit">Keep</Button>
      </div>
    </form>
  );
}
