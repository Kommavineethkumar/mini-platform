// A drawing made by the person's own model: asked for with a method in words, read and cleaned (shapes.ts), measured as pixels, then
// shown to the model as the picture it really is, and drawn again when something is wrong. At most MAX_DRAWS drawings; the best one that
// has nothing measurably wrong is kept. A drawing never holds anything up: when none comes out, the caller goes on without one.
// Builder draws an app's icon and its pictures this way, and the Agent a bot's icon. Pure: the model is reached through `DrawModel`.
import { ROLES } from "./iconArt";
import { base64Of, png } from "./png";
import type { Pixels } from "./raster";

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
export interface Said { role: "system" | "user" | "assistant"; content: string | Block[] }
/** The person's model, as each app reaches it: one question in, its reply as it comes. */
export type DrawModel = (messages: Said[], options: { maxTokens: number; signal: AbortSignal; temperature: number; thinking: "off" }) => AsyncIterable<{ type: string; text?: unknown; message?: unknown; error?: unknown }>;
/** The host's words for "this app may not use a model": nothing to try again for. */
export const ACCESS_CODES: ReadonlySet<string> = new Set(["capability_not_granted", "capability_not_declared", "denied_by_rule"]);
const list = (lines: readonly string[]) => lines.map((l) => `- ${l}`).join("\n");

async function say(model: DrawModel, messages: Said[], signal: AbortSignal): Promise<string> {
  let text = "";
  for await (const c of model(messages, { maxTokens: DRAW_TOKENS, signal, temperature: 0.7, thinking: "off" })) {
    if (c.type === "text" && typeof c.text === "string") text += c.text;
    else if (c.type === "error") {
      const e = (typeof c.error === "string" ? { message: c.error } : c.error ?? {}) as { code?: unknown; message?: unknown };
      throw Object.assign(new Error([e.message, c.message].find((m): m is string => typeof m === "string") ?? "The model could not answer."), { code: e.code });
    }
  }
  return text;
}
const refused = (e: unknown): boolean => { const code = (e as { code?: unknown } | null)?.code; return typeof code === "string" && ACCESS_CODES.has(code); };

/** `@@OK` on a line of its own, with no drawing after it: the model looked and is content. */
const content = (reply: string): boolean => /^\s*@@OK\b/m.test(reply) && !/^\s*@@(?:HUE|SHAPES|back|body)\b/im.test(reply);

/** Draws one thing. Null when nothing good enough came out; throws only when the person stopped it or the host refuses the model. */
export async function draw<T>(model: DrawModel, kind: Kind<T>, ask: string, signal: AbortSignal): Promise<T | null> {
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

// ---- the form an icon is answered in -------------------------------------------------------------

export const ICON_ANSWER = `HOW TO ANSWER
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
