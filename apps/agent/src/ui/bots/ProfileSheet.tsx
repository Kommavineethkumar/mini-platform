// A bot's profile: the sheet its avatar or its name opens. Who it is, what it can do, what makes it run and how it is
// doing, in words, the chats it has filed ("Start fresh"), and the three ways on from there: chat with it, edit it,
// open it in Bot Studio.
import { Button, Sheet, Spinner } from "@mini/kit";
import type { Conversation } from "../../core/types";
import { BotFace } from "../BotFace";
import { toastError } from "../common";
import type { Controller, UiState } from "../controller";
import { PastChats } from "./PastChats";
import { LoadFailed } from "./LoadFailed";
import { errText } from "./actions";
import { botProfile } from "./profile";
import { useBot } from "./useBot";

function Lines({ title, lines }: { title: string; lines: readonly string[] }) {
  return (
    <section class="bs-card" aria-label={title}>
      <div class="bs-card-title">{title}</div>
      <ul class="bot-profile-lines">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
    </section>
  );
}

function Profile({ c, s, conv }: { c: Controller; s: UiState; conv: Conversation }) {
  // Recipes lists routines for the bot whose chat is open; another bot is not lent them.
  const p = botProfile(s, conv, { routines: s.routines?.convId === conv.id ? s.routines.list : [] });
  return (
    <>
      <div class="bot-profile-id">
        <BotFace s={s} bot={conv} size="xl" />
        <div class="bot-profile-name">{p.name}</div>
        <div class="bot-profile-tagline">{p.tagline}</div>
      </div>
      {p.about && <p class="bot-profile-about">{p.about}</p>}
      <Lines title="What it can do" lines={p.can} />
      <Lines title="What makes it run" lines={p.runs} />
      <Lines title="How it is doing" lines={p.doing} />
      <PastChats c={c} s={s} conv={conv} />
    </>
  );
}

/**
 * The profile of the bot the controller was asked to show (`openBotProfile`); nothing while none is asked for. Mounted
 * once, by the chat, which owns the bot's settings sheet: `onEdit` is handed the bot "Edit" was chosen for.
 */
export function BotProfileModal({ c, s, onEdit }: { c: Controller; s: UiState; onEdit: (botId: string) => void }) {
  const id = s.profileBotId;
  const { conv, missing, unavailable, retry } = useBot(c, s, id);
  if (!id) return null;
  const name = conv ? botProfile(s, conv).name : undefined;
  /** Every way on closes the profile first: it is a place to look from, not to stay in. */
  const leave = (then: () => void) => () => {
    c.closeBotProfile();
    then();
  };
  const chat = () => {
    if (c.state.conv?.id !== id) void c.open(id).catch((e) => toastError(c, `Could not open ${name ?? "this bot"}: ${errText(e)}`));
  };
  return (
    <Sheet title="Profile" label={name ? `${name}: profile` : "Bot profile"} onClose={() => c.closeBotProfile()}
      footer={conv && (
        <>
          <Button onClick={leave(() => c.openBotStudio(id))}>Open bot settings</Button>
          <Button onClick={leave(() => onEdit(id))}>Edit</Button>
          <Button kind="primary" onClick={leave(chat)}>Chat</Button>
        </>
      )}>
      {conv ? <Profile c={c} s={s} conv={conv} />
        : unavailable ? <LoadFailed what="this bot" reason="" onRetry={retry} />
        : missing ? <div class="muted" role="status">This bot no longer exists.</div>
        : <div class="muted" role="status"><Spinner size={12} /> Loading…</div>}
    </Sheet>
  );
}
