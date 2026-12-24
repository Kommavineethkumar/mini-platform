// The line under the title of what another app put on a board: "From Creative · 16 December 2026" (handoff.ts `sourceLine`). It says
// where the shapes came from, not what they say, so it is drawn in the quiet ink and left out of what is sent on. Pure.
import { isBox, type Shape } from "./model";

/** Matches that line whatever the date's language, with the apps that wrote it before other apps could by their names alone. */
export const SOURCE_LINE = /^From (?:(?:Creative|Builder|Browser|Reader|Notes|Agent) · |[^·\n]{1,40} · [^·\n]*\p{Nd}{4})/u;
/** Whether a shape is that line and nothing else. */
export const isSourceLine = (s: Shape | undefined): boolean => isBox(s) && s.kind === "text" && !!s.text?.startsWith("From ") && SOURCE_LINE.test(s.text);
