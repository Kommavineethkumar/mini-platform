// A drawing made by the person's own model: asked for with the skill (skills.ts), read and cleaned (shapes.ts), measured as pixels, then
// shown to the model as the picture it really is, and drawn again when something is wrong. At most MAX_DRAWS drawings; the best one that
// has nothing measurably wrong is kept. A drawing never holds anything up: when none comes out, the caller goes on without one.
// Pure: the model is reached through `EngineModel`.
import { ACCESS_CODES, type EngineModel } from "../app/engine";
import type { Pixels } from "./raster";
import { base64Of, png } from "./png";
import { type IconArt, iconFaults, iconSheet, readIcon, ROLES } from "./iconArt";
import { type Art, ART_TONES, artFaults, artSheet, EMPTY_ART, readArt } from "./pictureArt";
import { type Shape, writeShapes } from "./shapes";
import { ICON_METHOD, PICTURE_METHOD } from "./skills";

/** The first drawing and the most times it is drawn again. */
export const MAX_DRAWS = 3;
const DRAW_TOKENS = 2600;

/** What a kind of drawing has to say for itself. */
export interface Kind<T> {
  system: string;
  /** The drawing in a reply, or what is wrong with it in sentences. */
  read: (reply: string) => { value: T } | { wrong: string[] };
  /** What is wrong with it as a picture, measured. */
  faults: (value: T) => string[];
  /** It, as Mini shows it. */
  sheet: (value: T) => Pixels;
  /** What the picture shows and what to ask of it. */
  look: string;
}

type Block = { type: "text"; text: string } | { type: "image"; mediaType: "image/png"; data: string };
interface Said { role: "system" | "user" | "assistant"; content: string | Block[] }
const list = (lines: readonly string[]) => lines.map((l) => `- ${l}`).join("\n");

async function say(model: EngineModel, messages: Said[], signal: AbortSignal): Promise<string> {
  let text = "";
  // The engine's messages are text; the host also takes pictures (`model/complete`), which only this module sends.
  for await (const c of model(messages as Parameters<EngineModel>[0], { maxTokens: DRAW_TOKENS, signal, temperature: 0.7, thinking: "off" })) {
    if (c.type === "text") text += c.text;
    else if (c.type === "error") throw Object.assign(new Error(c.error?.message ?? c.message ?? "The model could not answer."), { code: c.error?.code });
  }
  return text;
}
const refused = (e: unknown): boolean => { const code = (e as { code?: unknown } | null)?.code; return typeof code === "string" && ACCESS_CODES.has(code); };

/** `@@OK` on a line of its own, with no drawing after it: the model looked and is content. */
const content = (reply: string): boolean => /^\s*@@OK\b/m.test(reply) && !/^\s*@@(?:HUE|SHAPES|back|body)\b/im.test(reply);

/** Draws one thing. Null when nothing good enough came out; throws only when the person stopped it or the host refuses the model. */
export async function draw<T>(model: EngineModel, kind: Kind<T>, ask: string, signal: AbortSignal): Promise<T | null> {
  const first: Said[] = [{ role: "system", content: kind.system }, { role: "user", content: ask }];
  let messages = first, best: T | null = null, pictures = true;
  for (let round = 1; round <= MAX_DRAWS + 1; round++) {
    let reply: string;
    try {
      reply = await say(model, messages, signal);
    } catch (e) {
      if (signal.aborted || refused(e)) throw e;
      // A model that cannot take a picture refuses the question that holds one. A drawing that measured well stands; else it is asked in words.
      const last = messages.at(-1), text = typeof last?.content === "string" ? undefined : last?.content.find((b) => b.type === "text");
      if (best || !pictures || !text || text.type !== "text") return best;
      pictures = false;
      messages = [...messages.slice(0, -1), { role: "user", content: text.text }];
      continue;
    }
    if (signal.aborted) throw new Error("Stopped");
    if (best && content(reply)) return best;
    const read = kind.read(reply);
    const value = "value" in read ? read.value : null, wrong = "wrong" in read ? read.wrong : kind.faults(read.value);
    if (value && !wrong.length) best = value;
    if (round >= MAX_DRAWS && (best || round > MAX_DRAWS)) return best;
    const said: Said = { role: "assistant", content: reply };
    if (!value) { messages = [...first, said, { role: "user", content: `Mini could not use that drawing:\n${list(wrong)}\nFix this and answer again with the whole drawing, in the same form.` }]; continue; }
    const words = `${kind.look}\n${wrong.length ? `Mini measured this on it:\n${list(wrong)}\nFix it and answer with the whole drawing again, in the same form.` : "Look at it with the questions under \"Look, then fix\". If you would sign it as it is, answer with the one line @@OK. If not, fix the worst thing and answer with the whole drawing again, in the same form."}`;
    messages = [...first, said, { role: "user", content: pictures ? [{ type: "image", mediaType: "image/png", data: base64Of(png(kind.sheet(value))) }, { type: "text", text: words }] : words }];
  }
  return best;
}

// ---- an app's icon -------------------------------------------------------------------------------

const ICON_ANSWER = `HOW TO ANSWER
Only this, no words before or after, no code fences:
@@IDEA <the one thing you draw, in a few words>
@@HUE <0 to 359>
@@HUE2 <0 to 359, only when an accent uses it; otherwise leave this line out>
@@back
<path d="..." fill="deep"/>
@@body
<path d="..." fill="lit"/>
@@detail
...
Each layer is a line with @@ and its role (${ROLES.join(", ")}), back to front, then its shapes: path, rect, circle, ellipse, line, polyline, polygon and g, with every value in quotes. The same role may come twice. Transforms may be translate, rotate and scale. No <svg>, no style, no class, no text, no filter, no link.`;

/** Reads a reply in the form ICON_ANSWER asks for. */
export function iconInReply(reply: string): { hue: number; hue2?: number; layers: { role: string; shapes: string }[] } {
  const text = reply.replace(/^\s*```[a-z]*\s*$/gim, "");
  const number = (name: string) => { const m = new RegExp(`^\\s*@@${name}\\s+(-?\\d+(?:\\.\\d+)?)`, "im").exec(text); return m ? Number(m[1]) : undefined; };
  const hue2 = number("HUE2"), layers: { role: string; shapes: string }[] = [];
  const parts = text.split(/^\s*@@([A-Za-z]+)2?\b[ \t]*/m);
  for (let i = 1; i + 1 < parts.length; i += 2) { const role = parts[i].toLowerCase(); if ((ROLES as readonly string[]).includes(role)) layers.push({ role, shapes: parts[i + 1].trim() }); }
  return { hue: number("HUE") ?? Number.NaN, ...(hue2 !== undefined ? { hue2 } : {}), layers };
}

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
  return (await draw(model, ICON_KIND, lines.filter(Boolean).join("\n\n"), signal))?.art ?? null;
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
  const got = await draw(model, pictureKind(accent), lines.filter(Boolean).join("\n\n"), signal);
  return got ? { id: ask.id, shapes: got.text } : null;
}
