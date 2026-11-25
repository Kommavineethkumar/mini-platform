// The one way the Agent app draws a bot: the kit's avatar, from the bot's own look, in the state the bot is in now.
import { BotAvatar, type BotAvatarSize } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { botAvatarOf } from "./bot";
import type { UiState } from "./uiState";

/**
 * A bot's avatar. Beside the bot's visible name it is decoration and says nothing to a screen reader; pass `label`
 * (the bot's name) where it stands alone, and it is announced with its state ("Scout, working"). `still` draws it at
 * rest whatever the bot is doing now: beside something it said earlier, where its state today is not the point.
 */
export function BotFace({ s, bot, size = "sm", label, still }: { s: Parameters<typeof botAvatarOf>[0]; bot: Parameters<typeof botAvatarOf>[1]; size?: BotAvatarSize; label?: string; still?: boolean }) {
  return <BotAvatar {...botAvatarOf(s, bot)} {...(still ? { state: "idle" as const } : {})} size={size} {...(label ? { label } : {})} />;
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
