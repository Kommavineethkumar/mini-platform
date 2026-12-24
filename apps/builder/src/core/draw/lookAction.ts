// `builder.drawing.look.v1`: the Agent, in a chat, gives a drawing and gets back what is measurably wrong with it and a picture of it on
// light and dark, which it looks at before it offers the drawing (static/skills/). It keeps nothing and reads nothing.
// Pure: no DOM, no I/O. It runs in Mini's worker.
import { fitAccent, isHex } from "../app/look";
import { paintedOf, readTheme, THEME_TOKENS, themeFaults, themeProblems } from "../themeMake";
import { iconFaults, iconSheet, readIcon } from "./iconArt";
import { artFaults, artSheet, readArt } from "./pictureArt";
import { base64Of, png } from "./png";
import type { Pixels } from "./raster";
import { themeSheet } from "./themeArt";

export const DRAWING_LOOK = "builder.drawing.look.v1";
export const LOOK_KINDS = ["icon", "picture", "theme"] as const;
export interface DrawingLookInput {
  kind: (typeof LOOK_KINDS)[number];
  hue?: number;
  hue2?: number;
  layers?: { role: string; shapes: string }[];
  shapes?: string;
  accent?: string;
  theme?: Record<string, unknown>;
}
export interface DrawingLookOutput {
  /** True when nothing measurable is wrong. The picture still has to be looked at. */
  sound: boolean;
  problems: string[];
  /** The drawing on light and on dark, as a PNG data URL. Absent when it could not be read as a drawing. */
  image?: string;
  next: string;
}
const NEXT = {
  unread: "It could not be drawn. Fix the problems and send it again.",
  faults: "Look at the picture, fix the problems, and send it again.",
  sound: "Nothing measurable is wrong. Look at the picture: if you cannot say what it is in a second, or something is off centre, cut or muddy, fix that and send it again. Else offer it.",
};
const invalid = (message: string) => Object.assign(new Error(message), { code: "invalid_input" });
const answer = (problems: string[], picture?: Pixels): DrawingLookOutput => ({
  sound: Boolean(picture) && !problems.length, problems, ...(picture ? { image: `data:image/png;base64,${base64Of(png(picture))}` } : {}),
  next: !picture ? NEXT.unread : problems.length ? NEXT.faults : NEXT.sound,
});

export function lookAtDrawing(raw: unknown): DrawingLookOutput {
  const input = (raw && typeof raw === "object" ? raw : {}) as Partial<DrawingLookInput>;
  if (input.kind === "icon") {
    const read = readIcon(input);
    return read.ok ? answer(iconFaults(read.shapes, read.art), iconSheet(read.shapes, read.art)) : answer(read.problems);
  }
  if (input.kind === "picture") {
    if (!isHex(input.accent)) throw invalid("accent must be the app's colour as #rrggbb.");
    const accent = { light: fitAccent(input.accent, "light")[0], dark: fitAccent(input.accent, "dark")[0] };
    const read = readArt(typeof input.shapes === "string" ? input.shapes : "");
    return read.ok ? answer(artFaults(read.shapes, accent), artSheet(read.shapes, accent)) : answer(read.problems);
  }
  if (input.kind === "theme") {
    const theme = readTheme(input.theme);
    if (!theme) return answer([`A theme is { name, radius, light, dark }, and light and dark each hold ${THEME_TOKENS.join(", ")} as "#rrggbb".`]);
    return answer([...themeProblems(theme), ...themeFaults(theme)], themeSheet(paintedOf(theme.light), paintedOf(theme.dark), theme.radius));
  }
  throw invalid(`kind must be one of ${LOOK_KINDS.join(", ")}.`);
}
