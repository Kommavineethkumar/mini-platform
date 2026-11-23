// What makes a bot's chat its own: the introduction an empty chat opens with, the avatar and name beside its turns
// (both open its profile), and who its runs are shown as coming from.
import { Button } from "@mini/kit";
import type { ComponentChildren } from "preact";
import type { Conversation } from "../../core/types";
import { BotFace } from "../BotFace";
import { botStanding, botStateLine } from "../bot";
import type { RunActor } from "../parts";
import type { UiState } from "../uiState";

/** The name a bot is called by on screen (a bot with a blank title is still somebody). */
export const botName = (conv: Pick<Conversation, "title">): string => conv.title.trim() || "This bot";

/** The short line under a bot's name: its tagline, or else the role it was given. */
export const botByline = (conv: Pick<Conversation, "botIdentity" | "botRole">): string => conv.botIdentity?.tagline?.trim() || conv.botRole?.trim() || "Assistant";

/**
 * A bot's avatar and name where they stand for the bot itself: a button that opens its profile when there is one to
 * open (`onProfile`), and plain otherwise (a bot that is still being made has none). Its children are drawn inside a
 * button, so they are spans.
 */
export function BotWho({ name, class: cls, onProfile, children }: { name: string; class: string; onProfile?: () => void; children: ComponentChildren }) {
  if (!onProfile) return <div class={cls}>{children}</div>;
  return <button type="button" class={`${cls} bot-who`} title={`${name}'s profile`} aria-haspopup="dialog" onClick={onProfile}>{children}</button>;
}

/**
 * A bot's empty chat: the bot itself, large, with its name and byline, its greeting as the opening bubble, and its
 * starters as buttons. Choosing a starter sends it. `locked` (nothing can be sent now) dims the starters.
 */
export function BotWelcome({ s, conv, locked, onSend, onProfile }: { s: UiState; conv: Conversation; locked?: boolean; onSend: (text: string) => void; onProfile?: () => void }) {
  const name = botName(conv);
  const greeting = conv.botIdentity?.greeting?.trim();
  const starters = (conv.botIdentity?.starters ?? []).map((t) => t.trim()).filter(Boolean);
  return (
    <div class="bot-welcome">
      <BotWho class="bot-welcome-id" name={name} onProfile={onProfile}>
        <BotFace s={s} bot={conv} size="xl" />
        <span class="bot-welcome-name">{name}</span>
        <span class="bot-welcome-tagline">{botByline(conv)}</span>
      </BotWho>
      {greeting && <div class="msg-agent bot-greeting">{greeting}</div>}
      {starters.length > 0 && (
        <ul class="bot-starters" aria-label={`Ways to start with ${name}`}>
          {starters.map((t) => <li key={t}><Button size="sm" class="bot-starter" disabled={locked} onClick={() => onSend(t)}>{t}</Button></li>)}
        </ul>
      )}
    </div>
  );
}

/** The bot's avatar (at rest) and name, once before a turn of its own. */
export function BotTurn({ s, conv, onProfile }: { s: UiState; conv: Conversation; onProfile?: () => void }) {
  const name = botName(conv);
  return (
    <BotWho class="bot-turn" name={name} onProfile={onProfile}>
      <BotFace s={s} bot={conv} size="sm" still />
      <b>{name}</b>
    </BotWho>
  );
}

/** Who a bot's runs are shown as coming from: its name, its avatar in the state it is in now, and that state in words. */
export const botActor = (s: UiState, conv: Conversation): RunActor => ({
  name: botName(conv),
  face: <BotFace s={s} bot={conv} size="sm" />,
  line: botStateLine(botStanding(s, conv)),
});
