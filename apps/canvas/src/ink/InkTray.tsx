// The tray at the foot of the board while something to draw with is in hand: the pen, the highlighter and the eraser standing in it,
// the one in use drawn up, and beside them only what that one can be told: a colour and a width, or how much the eraser takes.
import { Segmented } from "@mini/kit";
import type { JSX } from "preact";
import { INK_TOOLS, isInkTool, type InkTool } from "../kinds";
import { FILL_LABEL } from "../review";
import { INK_COLOURS, NIB_NAMES, type InkChoices, type Nib, type Rubbing } from "./choices";
import "./ink.css";

/** Each instrument, standing on its end: its tip takes the colour it draws in. */
const BODY: Record<InkTool, JSX.Element> = {
  pen: <>
    <path class="ink-body" d="M8 22h16v42H8z" /><path class="ink-shade" d="M19 22h5v42h-5z" /><path class="ink-tip" d="M8 27h16v5H8z" />
    <path class="ink-neck" d="M8 22l5.2-13h5.6L24 22z" /><path class="ink-tip" d="M13.2 9L16 2l2.8 7z" />
  </>,
  highlighter: <>
    <path class="ink-body" d="M5 25h22v39H5z" /><path class="ink-shade" d="M20 25h7v39h-7z" /><path class="ink-tip" d="M5 30h22v7H5z" />
    <path class="ink-neck" d="M5 25l4-10h14l4 10z" /><path class="ink-tip" d="M10 15V7.5L22 3v12z" />
  </>,
  eraser: <>
    <path class="ink-body" d="M6 24h20v40H6z" /><path class="ink-shade" d="M20 24h6v40h-6z" /><path class="ink-band" d="M6 22h20v7H6z" />
    <path class="ink-rubber" d="M6 22V11a7 7 0 0 1 7-7h6a7 7 0 0 1 7 7v11z" />
  </>,
};

export interface InkTrayProps { tool: InkTool; choices: InkChoices; change(to: Partial<InkChoices>): void; pick(tool: InkTool): void }

export function InkTray({ tool, choices, change, pick }: InkTrayProps) {
  const own = tool === "eraser" ? null : choices[tool];
  const set = (to: Partial<InkChoices["pen"]>) => { if (own && tool !== "eraser") change({ [tool]: { ...own, ...to } }); };
  return (
    <div class="ink-foot"><fieldset class="ink-tray" aria-label="Drawing" data-mini-region="drawing" data-mini-region-label="Drawing">
      <fieldset class="ink-tools" aria-label="Draw with">
        {INK_TOOLS.map((t) => (
          <button key={t.value} type="button" class="ink-tool" aria-label={t.label} title={`${t.label} (${t.key.toUpperCase()})`} aria-pressed={tool === t.value}
            data-ink={t.value === "eraser" ? undefined : choices[t.value].colour} onClick={() => pick(t.value)}>
            <svg width="32" height="64" viewBox="0 0 32 64" aria-hidden="true" focusable="false">{BODY[t.value]}</svg>
          </button>
        ))}
      </fieldset>
      {own && tool !== "eraser" ? <>
        <fieldset class="ink-colours" aria-label="Colour">
          {INK_COLOURS.map((c) => {
            const name = c === "neutral" ? "Black or white" : FILL_LABEL[c];
            return <button key={c} type="button" class="ink-colour" data-ink={c} aria-label={name} title={name} aria-pressed={own.colour === c} onClick={() => set({ colour: c })}><span /></button>;
          })}
        </fieldset>
        <fieldset class="ink-nibs" aria-label="Width" data-ink={own.colour} data-tool={tool}>
          {NIB_NAMES.map((name, i) => <button key={name} type="button" class="ink-nib" data-nib={i} aria-label={name} title={name} aria-pressed={own.nib === i} onClick={() => set({ nib: i as Nib })}><span /></button>)}
        </fieldset>
      </> : (
        <div class="ink-rub">
          <Segmented<Rubbing> kind="choice" label="What the eraser takes" items={[{ value: "whole", label: "Whole drawing" }, { value: "part", label: "Part of it" }]} value={choices.eraser} onChange={(eraser) => change({ eraser })} />
        </div>
      )}
    </fieldset></div>
  );
}

/** The pointer of a drawing tool, as wide as what it draws or rubs: null when the browser would refuse one that large. */
export function inkCursor(tool: string, width: number, colour: string, ground: string, ink: string): string | null {
  if (!isInkTool(tool) || !(width <= 120)) return null;
  const d = Math.max(tool === "eraser" ? 8 : 4, width), size = Math.ceil(d) + 6, c = size / 2;
  const mark = tool === "highlighter"
    ? `<rect x="${c - d / 2}" y="${c - d / 2}" width="${d}" height="${d}" rx="1" fill="${colour}" fill-opacity=".45" stroke="${ground}" stroke-width="1.5"/>`
    : tool === "eraser"
      ? `<circle cx="${c}" cy="${c}" r="${d / 2}" fill="${ground}" fill-opacity=".5" stroke="${ground}" stroke-width="3"/><circle cx="${c}" cy="${c}" r="${d / 2}" fill="none" stroke="${ink}" stroke-width="1.25"/>`
      : `<circle cx="${c}" cy="${c}" r="${d / 2}" fill="${colour}" stroke="${ground}" stroke-width="1.5"/>`;
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">${mark}</svg>`)}") ${Math.floor(c)} ${Math.floor(c)}, crosshair`;
}
