// The one way the Agent app draws a bot: the kit's avatar, from the bot's own look, in the state the bot is in now.
import { BOT_AVATAR_FLAT_MAX, BOT_AVATAR_SIZES, BotAvatar, botLook, type BotAvatarSize, type BotAvatarState } from "@mini/kit";
import { botIconFor } from "@mini/types";
import type { ComponentChildren } from "preact";
import { botAvatarOf } from "./bot";
import type { UiState } from "./uiState";

/** What a bot's face is drawn from: its seed, hue, glyph, icon and picture (the kit's avatar props, without the state). */
export interface BotFaceLook { seed: string; hue?: number | undefined; glyph?: string | undefined; icon?: string | undefined; src?: string | undefined; drawn?: boolean | undefined }

/**
 * The shapes the kit leaves off a small face. From 28px the kit draws the seed's orb: three soft shapes over the bot's
 * hue. Up to 24px it draws one flat disc, so a bot's chip was a plain dot of colour beside its orb. Here the small face
 * is the same orb with fewer details: the seed's deep and light shapes (not its small accent), at the same places,
 * painted by agents.css (`.ag-orb[data-solid]`). Nothing for a face with a chosen glyph or picture: that is its mark.
 */
export function smallOrbVars(look: BotFaceLook, size: BotAvatarSize): Record<string, string> | undefined {
  if (look.glyph?.trim() || look.src || BOT_AVATAR_SIZES[size] > BOT_AVATAR_FLAT_MAX) return undefined;
  const vars: Record<string, string> = {};
  botLook(look.seed, look.hue).shapes.slice(0, 2).forEach((shape, i) => {
    const n = i + 1;
    vars[`--b${n}x`] = `${shape.x}%`;
    vars[`--b${n}y`] = `${shape.y}%`;
    vars[`--b${n}r`] = `${shape.r}%`;
    vars[`--b${n}h`] = String(shape.shift);
  });
  return vars;
}

/**
 * A bot's face from its look, without a conversation record: the fleet's rows, the templates, the create flow, the
 * stream's companions and the night crew draw it this way, so every bot wears one face on every surface: one of Mini's bot icons, or
 * the orb of its seed for someone on the Classic icons. A chosen glyph or picture stands in for it, as the kit draws them.
 * A sub-agent's helper is a square tile (agents/AgentFace.tsx).
 */
export function BotLookFace({ look, size = "sm", label, state }: { look: BotFaceLook; size?: BotAvatarSize; label?: string | undefined; state?: BotAvatarState | undefined }) {
  const small = smallOrbVars(look, size);
  // A template or a night-shift colleague is only a seed here; its icon goes with it.
  const icon = look.icon ?? botIconFor({ seed: look.seed });
  return (
    <BotAvatar seed={look.seed} {...(look.hue !== undefined ? { hue: look.hue } : {})} {...(look.glyph ? { glyph: look.glyph } : {})} {...(icon ? { icon } : {})} {...(look.src ? { src: look.src, drawn: look.drawn } : {})}
      {...(state ? { state } : {})} size={size} {...(label ? { label } : {})} class="ag-orb" {...(small ? { style: small } : {})} />
  );
}

/**
 * A bot's avatar. Beside the bot's visible name it is decoration and says nothing to a screen reader; pass `label`
 * (the bot's name) where it stands alone, and it is announced with its state ("Scout, working"). `still` draws it at
 * rest whatever the bot is doing now: beside something it said earlier, where its state today is not the point.
 * `state` draws it in a state other than its own chat's: that of one piece of work it is doing for another run.
 */
export function BotFace({ s, bot, size = "sm", label, still, state }: { s: Parameters<typeof botAvatarOf>[0]; bot: Parameters<typeof botAvatarOf>[1]; size?: BotAvatarSize; label?: string; still?: boolean; state?: BotAvatarState | undefined }) {
  const { state: own, ...look } = botAvatarOf(s, bot);
  return <BotLookFace look={look} size={size} state={still ? "idle" : state ?? own} {...(label ? { label } : {})} />;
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
