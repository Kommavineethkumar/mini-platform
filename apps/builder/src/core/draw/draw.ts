// What Builder draws with the person's own model (the drawing itself, its measuring and its second look are `@mini/draw`): an app's icon
// and the pictures inside it, each asked for with its skill (skills.ts).
import { type DrawModel, draw, ICON_ANSWER, type IconArt, iconFaults, iconInReply, iconSheet, type Kind, readIcon, type Shape, writeShapes } from "@mini/draw";
import type { EngineModel } from "../app/engine";
import { type Art, ART_TONES, artFaults, artSheet, EMPTY_ART, readArt } from "./pictureArt";
import { ICON_METHOD, PICTURE_METHOD } from "./skills";

/** The engine's messages are text; the host also takes pictures (`model/complete`), which only a drawing sends. */
const eyes = (model: EngineModel): DrawModel => model as unknown as DrawModel;

// ---- an app's icon -------------------------------------------------------------------------------

type Looked = Extract<ReturnType<typeof readIcon>, { ok: true }>;
const ICON_KIND: Kind<Looked> = {
  system: `You draw app icons for Mini, a desktop app platform.\n\n${ICON_METHOD}\n\n${ICON_ANSWER}`,
  read: (reply) => { const r = readIcon(iconInReply(reply)); return r.ok ? { value: r } : { wrong: r.problems }; },
  faults: (v) => iconFaults(v.shapes, v.art),
  sheet: (v) => iconSheet(v.shapes, v.art),
  look: "This is your drawing as Mini shows it: at 160, 64, 32 and 16 pixels, on a light ground above and a dark one below.",
};

export interface IconAsk {
  name: string;
  /** What the app is for: its plan, or its one-line description. */
  about: string;
  /** What the person asked the icon to be, in their words. */
  wish?: string;
  /** The hue of the app's own colour, when it has one. */
  hue?: number | null;
  /** The icon it has now, to change rather than start over. */
  was?: IconArt;
}
const ABOUT_MAX = 1800;

export async function drawIcon(model: EngineModel, ask: IconAsk, signal: AbortSignal): Promise<IconArt | null> {
  const lines = [
    `Draw the icon of this app.\nName: ${ask.name}\nWhat it is for:\n${ask.about.trim().slice(0, ABOUT_MAX)}`,
    ask.wish ? `What the person wants the icon to be: ${ask.wish.trim().slice(0, 400)}\nTheir wish comes first. When they name a real logo, product or character, draw an idea of your own for this app instead.` : "",
    typeof ask.hue === "number" ? `The app's own colour has hue ${ask.hue}. Use it unless the thing you draw, or the person, calls for another.` : "",
    ask.was ? `Its icon now, to change and not to start over unless they ask for something else:\n@@HUE ${ask.was.hue}${ask.was.hue2 !== undefined ? `\n@@HUE2 ${ask.was.hue2}` : ""}\n${ask.was.layers.map((l) => `@@${l.role}\n${l.shapes}`).join("\n")}` : "",
  ];
  return (await draw(eyes(model), ICON_KIND, lines.filter(Boolean).join("\n\n"), signal))?.art ?? null;
}

// ---- a picture inside an app ---------------------------------------------------------------------

const PICTURE_ANSWER = `HOW TO ANSWER
Only this, no words before or after, no code fences:
@@SCENE <the scene in a few words>
@@SHAPES
<ellipse cx="..." cy="..." rx="..." ry="..." fill="soft"/>
...
Then the shapes, back to front: path, rect, circle, ellipse, line, polyline, polygon and g, with every value in quotes; linearGradient with stops, inside defs, when one is needed. Transforms may be translate, rotate and scale. Colours are only ${ART_TONES.join(", ")}. No <svg>, no style, no class, no text, no filter, no link.`;

export interface Accent { light: string; dark: string }
const pictureKind = (accent: Accent): Kind<{ text: string; shapes: Shape[] }> => ({
  system: `You draw the pictures inside small apps in Mini, a desktop app platform.\n\n${PICTURE_METHOD}\n\n${PICTURE_ANSWER}`,
  read: (reply) => {
    const text = reply.replace(/^\s*```[a-z]*\s*$/gim, ""), at = /^\s*@@SHAPES\b[ \t]*/m.exec(text), from = at ? at.index + at[0].length : text.indexOf("<");
    const read = readArt(from < 0 ? "" : text.slice(from));
    return read.ok ? { value: { text: writeShapes(read.shapes, (t) => t), shapes: read.shapes } } : { wrong: read.problems };
  },
  faults: (v) => artFaults(v.shapes, accent),
  sheet: (v) => artSheet(v.shapes, accent),
  look: "This is your picture as the app shows it, in light on the left and in dark on the right.",
});

export interface PictureAsk {
  name: string;
  about: string;
  /** Its name in the page: `art-empty` is the empty state; any other says what it shows. */
  id: string;
  wish?: string;
  was?: string;
}
export async function drawPicture(model: EngineModel, ask: PictureAsk, accent: Accent, signal: AbortSignal): Promise<Art | null> {
  const lines = [
    `The app: ${ask.name}\nWhat it is for:\n${ask.about.trim().slice(0, ABOUT_MAX)}`,
    ask.id === EMPTY_ART ? "Draw what its main screen shows before anything has been added." : `Draw the picture the app calls "${ask.id.slice(4).replace(/-/g, " ")}".`,
    ask.wish ? `What the person wants it to show: ${ask.wish.trim().slice(0, 400)}\nTheir wish comes first. When they name a real logo, product or character, draw a scene of your own instead.` : "",
    ask.was ? `The picture now, to change and not to start over unless they ask for something else:\n@@SHAPES\n${ask.was}` : "",
  ];
  const got = await draw(eyes(model), pictureKind(accent), lines.filter(Boolean).join("\n\n"), signal);
  return got ? { id: ask.id, shapes: got.text } : null;
}
