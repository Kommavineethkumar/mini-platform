// The one way the Agent app draws a bot: the kit's avatar, from the bot's own look, in the state the bot is in now.
import { BotAvatar, type BotAvatarSize } from "@mini/kit";
import { botAvatarOf } from "./bot";

/**
 * A bot's avatar. Beside the bot's visible name it is decoration and says nothing to a screen reader; pass `label`
 * (the bot's name) where it stands alone, and it is announced with its state ("Scout, working").
 */
export function BotFace({ s, bot, size = "sm", label }: { s: Parameters<typeof botAvatarOf>[0]; bot: Parameters<typeof botAvatarOf>[1]; size?: BotAvatarSize; label?: string }) {
  return <BotAvatar {...botAvatarOf(s, bot)} size={size} {...(label ? { label } : {})} />;
}
