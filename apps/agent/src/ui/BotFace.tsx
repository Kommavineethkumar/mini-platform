// The one way the Agent app draws a bot: the kit's avatar, from the bot's own look, in the state the bot is in now.
import { BOT_AVATAR_FLAT_MAX, BOT_AVATAR_SIZES, BotAvatar, type BotAvatarSize, type BotAvatarState } from "@mini/kit";
import { firstGrapheme } from "../core/bot-limits";
import type { ComponentChildren } from "preact";
import { botAvatarOf } from "./bot";
import type { UiState } from "./uiState";

type BotOfFace = Parameters<typeof botAvatarOf>[1] & { title?: string | undefined };

/**
 * The mark a small face falls back to: the first letter of the bot's name, upper-cased. Up to the kit's flat size a
 * bot with no glyph and no picture is a plain disc of one colour, and two bots of near hues look the same; the letter
 * tells them apart. Nothing at larger sizes, where the generated orb is drawn, or when the bot chose a glyph or a picture.
 */
export function botFallbackGlyph(look: { glyph?: string | undefined; src?: string | undefined }, title: string | undefined, size: BotAvatarSize): string | undefined {
  if (look.glyph || look.src || BOT_AVATAR_SIZES[size] > BOT_AVATAR_FLAT_MAX) return undefined;
  const first = firstGrapheme((title ?? "").trim());
  return first ? first.toUpperCase() : undefined;
}

/** A letter as a CSS string, for `content`. */
const cssString = (text: string): string => `"${text.replace(/[\\"]/g, "\\$&")}"`;

/**
 * A bot's avatar. Beside the bot's visible name it is decoration and says nothing to a screen reader; pass `label`
 * (the bot's name) where it stands alone, and it is announced with its state ("Scout, working"). `still` draws it at
 * rest whatever the bot is doing now: beside something it said earlier, where its state today is not the point.
 * `state` draws it in a state other than its own chat's: that of one piece of work it is doing for another run.
 *
 * The fallback letter is drawn by the stylesheet (`.ag-bot-letter`, from `--ag-bot-letter`) on the bot's own solid
 * disc, not given to the kit as a glyph: it is a mark on the picture, so it adds no text beside the bot's name (a
 * glyph is an element with text, and "SScout" is what a copy or a reader of the row's text would get), and the disc
 * keeps the bot's colour where the kit sets a glyph on a pale one.
 */
export function BotFace({ s, bot, size = "sm", label, still, state }: { s: Parameters<typeof botAvatarOf>[0]; bot: BotOfFace; size?: BotAvatarSize; label?: string; still?: boolean; state?: BotAvatarState | undefined }) {
  const look = botAvatarOf(s, bot);
  const letter = botFallbackGlyph(look, bot.title, size);
  return (
    <BotAvatar {...look} {...(still ? { state: "idle" as const } : state ? { state } : {})} size={size} {...(label ? { label } : {})}
      {...(letter ? { class: "ag-bot-letter", style: { "--ag-bot-letter": cssString(letter) } } : {})} />
  );
}

/**
 * The avatar of the bot with this id, where a row names a bot it does not hold (a command, a mention, a mail box,
 * a hand-off). `otherwise` (the row's icon) is drawn when there is no id or this view does not list that bot.
 */
export function BotFaceOf({ s, id, size = "xs", otherwise }: { s: Parameters<typeof botAvatarOf>[0] & Partial<Pick<UiState, "convs">>; id: string | undefined; size?: BotAvatarSize; otherwise: ComponentChildren }) {
  const bot = id ? s.convs?.find((x) => x.bot && x.id === id) : undefined;
  if (!bot) return otherwise;
  return <BotFace s={s} bot={bot} size={size} />;
}
