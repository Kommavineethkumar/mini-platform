// What every app that shows a bot agrees on. A bot lives in the Agent app; Recipes, Team board, Voice, the Portal, the
// Dashboard, the Builder and the shell's search palette list it through `agent.bots.list.v1` and draw it with `BotAvatar`
// from `@mini/kit`. The rules they share are here, once: how much a bot's identity may hold, what one character is, how a listed look is read
// and what counts as a bot's picture. The host passes a bot's look and picture through without reading them, so it has
// no twin of this file. The Portal server does check a team bot's tagline and look, and Rust cannot import from here:
// its copy of those numbers is in `crates/mini-portal/src/service/bots.rs`, held equal by `apps/portal/src/botlimits.test.ts`.

/** Hues on the colour wheel: a look's `hue` is a whole number from 0 to `BOT_HUES - 1`. */
export const BOT_HUES = 360;

/**
 * The most a bot's identity may hold, wherever a bot is made, edited or packed: the Agent (which stores it), the
 * Builder's bot packs and the Portal's team bots. Lengths are in characters after trimming.
 */
export const BOT_IDENTITY_LIMITS = {
  /** The line under the bot's name, its profile paragraph, and its first words in an empty chat. */
  tagline: 80,
  about: 400,
  greeting: 600,
  /** Suggested first messages, and the length of each. */
  starters: 4,
  starter: 120,
  /** What the generated avatar is drawn from. */
  lookSeed: 64,
} as const;

/** The first whole character of `s` as a person sees it: an emoji made of several code points is one. */
export function firstGrapheme(s: string): string {
  if (!s) return "";
  // A runtime without Intl.Segmenter still gets a whole code point, never half a surrogate pair.
  if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") return Array.from(s)[0] ?? "";
  for (const part of new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)) return part.segment;
  return "";
}

/** Whether `s` is exactly one character as a person sees it, which is all a look's `glyph` may be. */
export const isOneGrapheme = (s: string): boolean => s !== "" && firstGrapheme(s) === s;

/**
 * What a bot's avatar is drawn from, as `agent.bots.list.v1` gives it. `seed` is always there (the bot's id when it chose
 * none). `icon` names one of the icons Mini draws for bots (`botIcons.ts` of `@mini/kit`); a name an app does not know draws one
 * by the seed. `picture` only says the bot has one; its bytes are read with `BOT_PICTURE_ACTION`. `drawn` says that picture is an
 * icon drawn for the bot, shown in its own outline and not cut round.
 */
export interface BotLookInfo { seed: string; hue?: number; glyph?: string; icon?: string; picture?: true; drawn?: true }

/** What the name of one of Mini's bot icons looks like. */
const BOT_ICON_NAME = /^[a-z]{2,24}$/;
/** An icon's name as something safe to keep and pass on; undefined for anything else. */
export const botIconName = (v: unknown): string | undefined => (typeof v === "string" && BOT_ICON_NAME.test(v) ? v : undefined);

/**
 * A listed bot's look, read defensively: each part that is missing or malformed is left out, and a bot without a seed
 * (an Agent that sends no look) is drawn from its id.
 */
export function botLookOf(raw: unknown, id: string): BotLookInfo {
  const l = typeof raw === "object" && raw !== null && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const glyph = typeof l.glyph === "string" ? l.glyph.trim() : "";
  const icon = botIconName(l.icon);
  return {
    seed: typeof l.seed === "string" && l.seed ? l.seed : id,
    // Any finite angle is a hue: 400.7 is 40 degrees, -30 is 330.
    ...(typeof l.hue === "number" && Number.isFinite(l.hue) ? { hue: ((Math.floor(l.hue) % BOT_HUES) + BOT_HUES) % BOT_HUES } : {}),
    ...(glyph ? { glyph } : {}),
    ...(icon ? { icon } : {}),
    ...(l.picture === true ? { picture: true as const, ...(l.drawn === true ? { drawn: true as const } : {}) } : {}),
  };
}

/** The Agent action that gives one bot's picture: `{ botId }` in, `{ picture? }` out (an image data URL, absent when it has none). */
export const BOT_PICTURE_ACTION = "agent.bot.picture.v1";

/** The most a bot's picture may weigh, decoded. The Agent stores nothing heavier and no app shows anything heavier. */
export const BOT_PICTURE_MAX_BYTES = 64 * 1024;

const PICTURE_RE = /^data:image\/(png|jpe?g|webp|gif);base64,([A-Za-z0-9+/]+={0,2})$/i;
/** The longest a picture's data URL can be: the base64 of the heaviest picture, and room for the longest prefix. */
const PICTURE_MAX_CHARS = Math.ceil(BOT_PICTURE_MAX_BYTES / 3) * 4 + 32;

/**
 * A bot's picture as something safe to put in an `<img src>`: a whole PNG, JPEG, WebP or GIF data URL no heavier than
 * `BOT_PICTURE_MAX_BYTES`. Anything else (a link, an SVG, a damaged or oversized payload) is not a picture. Every app
 * checks what it was handed with this, the Agent before it answers and the app that asked before it draws.
 */
export function botPictureSrc(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length > PICTURE_MAX_CHARS) return undefined;
  const m = PICTURE_RE.exec(value);
  if (!m) return undefined;
  const [, kind = "", data = ""] = m;
  if (data.length % 4 !== 0) return undefined;
  const pad = data.endsWith("==") ? 2 : data.endsWith("=") ? 1 : 0;
  if ((data.length / 4) * 3 - pad > BOT_PICTURE_MAX_BYTES) return undefined;
  const type = kind.toLowerCase();
  return `data:image/${type === "jpg" ? "jpeg" : type};base64,${data}`;
}

/** The picture in what `BOT_PICTURE_ACTION` answered; `undefined` when the bot has none or the answer is not a picture. */
export function botPictureOf(output: unknown): string | undefined {
  return typeof output === "object" && output !== null && !Array.isArray(output) ? botPictureSrc((output as { picture?: unknown }).picture) : undefined;
}

export interface ReadBotPicturesOptions {
  /** The most pictures to ask for in one go (default 24): a long list draws the rest from their seeds. */
  max?: number;
  /** Pictures already read, by bot id: kept as they are and not asked for again. */
  have?: Readonly<Record<string, string>>;
}

/**
 * The pictures of the listed bots that have one, by bot id. `ask` invokes `BOT_PICTURE_ACTION` for one bot and gives its
 * output. A bot whose picture cannot be read is left out and is drawn from its seed, so a failure here never breaks a list.
 */
export async function readBotPictures(
  bots: readonly { id: string; look?: { picture?: unknown } | undefined }[],
  ask: (id: string) => Promise<unknown>,
  options: ReadBotPicturesOptions = {},
): Promise<Record<string, string>> {
  const have = options.have ?? {};
  const out: Record<string, string> = {};
  const wanted: string[] = [];
  for (const b of bots) {
    if (b.look?.picture !== true || wanted.includes(b.id) || b.id in out) continue;
    const kept = have[b.id];
    if (kept !== undefined) out[b.id] = kept;
    else wanted.push(b.id);
  }
  const ids = wanted.slice(0, Math.max(0, (options.max ?? 24) - Object.keys(out).length));
  const read = await Promise.all(ids.map((id) => ask(id).then(botPictureOf, () => undefined)));
  ids.forEach((id, i) => {
    const src = read[i];
    if (src) out[id] = src;
  });
  return out;
}
