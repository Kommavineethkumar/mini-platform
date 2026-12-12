// The one way the Agent app draws a bot: the kit's avatar, from the bot's own look, in the state the bot is in now.
import { BotAvatar, type BotAvatarSize, type BotAvatarState } from "@mini/kit";
import { firstGrapheme } from "../core/bot-limits";
import type { ComponentChildren } from "preact";
import { botAvatarOf } from "./bot";
import type { UiState } from "./uiState";

/**
 * `faceTitle`: the name the initial is taken from when it is not the title. Only a bot being drafted has one (draft.ts,
 * `draftBot`): with no name typed yet it wears its template's initial. Everywhere else the initial is the bot's name's.
 */
type BotOfFace = Parameters<typeof botAvatarOf>[1] & { title?: string | undefined; faceTitle?: string | undefined };

/** What a bot's face is drawn from: its seed, hue, glyph and picture (the kit's avatar props, without the state). */
export interface BotFaceLook { seed: string; hue?: number | undefined; glyph?: string | undefined; src?: string | undefined }

/**
 * The bot's initial: the first letter of its name, upper-cased, drawn on its face at every size when it chose no glyph
 * and no picture. Such a face is one flat disc in the bot's tone at every size (agents.css hides the kit's generated
 * shapes from 28px up), and the letter tells two bots of near hues apart. Nothing when the bot chose a glyph or a
 * picture: that is its mark. `size` is kept for callers; the initial does not depend on it.
 */
export function botFallbackGlyph(look: { glyph?: string | undefined; src?: string | undefined }, title: string | undefined, _size?: BotAvatarSize): string | undefined {
  if (look.glyph || look.src) return undefined;
  const first = firstGrapheme((title ?? "").trim());
  return first ? first.toUpperCase() : undefined;
}

/** A letter as a CSS string, for `content`. */
const cssString = (text: string): string => `"${text.replace(/[\\"]/g, "\\$&")}"`;

/**
 * A bot's face from its look and name, without a conversation record: the fleet's rows draw the runtime's look this
 * way, so they wear the same identity (one disc in one tone, with the initial, at every size) as the chat list. The
 * night crew's colleagues are drawn this way too (NightCrew.tsx: CrewFace).
 *
 * The initial is drawn by the stylesheet (`.ag-bot-letter`, from `--ag-bot-letter`), not given to the kit as a glyph:
 * it is a mark on the picture, so it adds no text beside the bot's name (a glyph is an element with text, and "SScout"
 * is what a copy or a reader of the row's text would get), and the face keeps the bot's colour where the kit sets a
 * glyph on a pale disc.
 */
export function BotLookFace({ look, title, size = "sm", label, state }: { look: BotFaceLook; title: string | undefined; size?: BotAvatarSize; label?: string | undefined; state?: BotAvatarState | undefined }) {
  const letter = botFallbackGlyph(look, title);
  return (
    <BotAvatar seed={look.seed} {...(look.hue !== undefined ? { hue: look.hue } : {})} {...(look.glyph ? { glyph: look.glyph } : {})} {...(look.src ? { src: look.src } : {})}
      {...(state ? { state } : {})} size={size} {...(label ? { label } : {})}
      {...(letter ? { class: "ag-bot-letter", style: { "--ag-bot-letter": cssString(letter) } } : {})} />
  );
}

/**
 * A bot's avatar. Beside the bot's visible name it is decoration and says nothing to a screen reader; pass `label`
 * (the bot's name) where it stands alone, and it is announced with its state ("Scout, working"). `still` draws it at
 * rest whatever the bot is doing now: beside something it said earlier, where its state today is not the point.
 * `state` draws it in a state other than its own chat's: that of one piece of work it is doing for another run.
 */
export function BotFace({ s, bot, size = "sm", label, still, state }: { s: Parameters<typeof botAvatarOf>[0]; bot: BotOfFace; size?: BotAvatarSize; label?: string; still?: boolean; state?: BotAvatarState | undefined }) {
  const { state: own, ...look } = botAvatarOf(s, bot);
  return <BotLookFace look={look} title={bot.faceTitle ?? bot.title} size={size} state={still ? "idle" : state ?? own} {...(label ? { label } : {})} />;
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
