// What a person draws with, kept on this device: the tool last in hand, a colour and a width for the pen and for the highlighter,
// and whether the eraser takes whole drawings or only what it passes over.
import { useEffect, useState } from "preact/hooks";
import { keepChoice, onChoices, readChoice } from "../deviceChoices";
import { isInkTool, type InkTool } from "../kinds";
import type { Fill } from "../model";

export const INK_KEY = "canvas.ink";

/** The colours offered, the ink words are in first. */
export const INK_COLOURS = ["neutral", "accent", "ok", "progress", "danger", "private"] as const satisfies readonly Fill[];
export type InkColour = (typeof INK_COLOURS)[number];
/** The widths of each, in board units, finest first. */
export const NIBS = { pen: [2, 4, 8], highlighter: [12, 20, 32] } as const;
export const NIB_NAMES = ["Thin", "Medium", "Thick"] as const;
export type Nib = 0 | 1 | 2;
export type Rubbing = "whole" | "part";
export interface InkChoices { tool: InkTool; pen: { colour: InkColour; nib: Nib }; highlighter: { colour: InkColour; nib: Nib }; eraser: Rubbing }

export const FIRST_CHOICES: InkChoices = { tool: "pen", pen: { colour: "neutral", nib: 1 }, highlighter: { colour: "ok", nib: 1 }, eraser: "whole" };

const colour = (v: unknown, or: InkColour): InkColour => ((INK_COLOURS as readonly unknown[]).includes(v) ? (v as InkColour) : or);
const nib = (v: unknown, or: Nib): Nib => (v === 0 || v === 1 || v === 2 ? v : or);

/** What is kept, each part on its own: one that does not read is as it was at first. */
export function readInkChoices(raw = readChoice(INK_KEY)): InkChoices {
  let v: Record<string, unknown> = {};
  try { const got: unknown = JSON.parse(raw ?? "{}"); if (got && typeof got === "object") v = got as Record<string, unknown>; } catch { /* as at first */ }
  const of = (k: "pen" | "highlighter") => { const x = (v[k] ?? {}) as Record<string, unknown>, f = FIRST_CHOICES[k]; return { colour: colour(x.colour, f.colour), nib: nib(x.nib, f.nib) }; };
  return { tool: typeof v.tool === "string" && isInkTool(v.tool) ? v.tool : "pen", pen: of("pen"), highlighter: of("highlighter"), eraser: v.eraser === "part" ? "part" : "whole" };
}

/** The choices as they are now, and the way to change them: kept at once, on this device. */
export function useInkChoices(): [InkChoices, (change: Partial<InkChoices>) => void] {
  const [now, set] = useState(readInkChoices);
  useEffect(() => onChoices(() => set(readInkChoices())), []);
  return [now, (change) => set((was) => { const next = { ...was, ...change }; keepChoice(INK_KEY, JSON.stringify(next)); return next; })];
}
