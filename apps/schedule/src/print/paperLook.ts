// The colours of a printed schedule. Paper is white whatever theme Mini is in, so these are its own and not Mini's tokens,
// close to what each kind has on screen. In black and
// white the kinds differ by how dark their edge is, and every page that uses a colour has a key that says it in words.
import type { EventKind } from "../model";

export interface Tint { edge: string; wash: string; ink: string }
/** A label's colour on paper: its own as the edge, and mixed with white and with the ink for the ground and the words. */
export function tintFrom(hex: string): Tint {
  const at = (i: number): number => Number.parseInt(hex.slice(i, i + 2), 16);
  const mixed = (to: readonly [number, number, number], share: number): string => `#${([at(1), at(3), at(5)] as const).map((c, i) => Math.round(c * share + (to[i] ?? 0) * (1 - share)).toString(16).padStart(2, "0")).join("")}`;
  return { edge: hex, wash: mixed([255, 255, 255], 0.13), ink: mixed([22, 23, 28], 0.42) };
}

export interface PaperLook {
  page: string; ink: string; soft: string; faint: string; line: string; hair: string; ground: string; today: string; onToday: string;
  kind: Record<EventKind, Tint>; away: Tint;
  /** A day of the year by how much is on it, from a little to a lot; the ink that reads on each. */
  load: readonly { fill: string; ink: string }[];
}

const BASE = { page: "#ffffff", ink: "#1c1d22", soft: "#5a5c67", faint: "#8a8c98", line: "#cfd1da", hair: "#e6e7ed", ground: "#f7f7fa" }; // style-ok: ink on paper

export const COLOUR: PaperLook = {
  ...BASE, today: "#2f62c9", onToday: "#ffffff", // style-ok: ink on paper
  kind: {
    meeting: { edge: "#3b6fd4", wash: "#e8effc", ink: "#1b3f86" }, // style-ok: ink on paper
    brainstorm: { edge: "#d9734a", wash: "#fdece5", ink: "#7f3517" }, // style-ok: ink on paper
    build: { edge: "#2f8f5b", wash: "#e4f4eb", ink: "#1a5a39" }, // style-ok: ink on paper
    review: { edge: "#8f7a2b", wash: "#f6f1dc", ink: "#57490f" }, // style-ok: ink on paper
  },
  away: { edge: "#7b7e8c", wash: "#eeeef2", ink: "#3f414c" }, // style-ok: ink on paper
  load: [{ fill: "#e2ebfb", ink: "#1c1d22" }, { fill: "#b8cff5", ink: "#1c1d22" }, { fill: "#82a9ea", ink: "#0f1a33" }, { fill: "#2f62c9", ink: "#ffffff" }], // style-ok: ink on paper
};

export const GREY: PaperLook = {
  ...BASE, today: "#1c1d22", onToday: "#ffffff", // style-ok: ink on paper
  kind: {
    meeting: { edge: "#1c1d22", wash: "#f2f2f4", ink: "#1c1d22" }, // style-ok: ink on paper
    brainstorm: { edge: "#6b6d78", wash: "#f2f2f4", ink: "#1c1d22" }, // style-ok: ink on paper
    build: { edge: "#9a9ca6", wash: "#f2f2f4", ink: "#1c1d22" }, // style-ok: ink on paper
    review: { edge: "#c2c4cc", wash: "#f2f2f4", ink: "#1c1d22" }, // style-ok: ink on paper
  },
  away: { edge: "#8a8c98", wash: "#ffffff", ink: "#1c1d22" }, // style-ok: ink on paper
  load: [{ fill: "#ececef", ink: "#1c1d22" }, { fill: "#cfd0d6", ink: "#1c1d22" }, { fill: "#a3a5ae", ink: "#1c1d22" }, { fill: "#4a4c56", ink: "#ffffff" }], // style-ok: ink on paper
};
