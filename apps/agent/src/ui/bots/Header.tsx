// The bot's header over its chat: who it is (its avatar in its live state, its name and tagline) and what it is doing
// in words, which together open its profile, and one menu for everything else (start its chat fresh, edit its profile,
// open Bot Studio, duplicate, export, delete).
import { Dialog, IconButton, MenuItem, MenuSep, Popover } from "@mini/kit";
import { useState } from "preact/hooks";
import type { Conversation } from "../../core/types";
import { BotFace } from "../BotFace";
import { DeleteConfirm, deleteWords } from "../DeleteConfirm";
import { lazyModule } from "../lazy";

const LazyBotStudioModal = lazyModule(() => import("../BotStudio").then((m) => m.BotStudioModal));
import { botStanding, botStateLine } from "../bot";
import { toast, toastError } from "../common";
import type { Controller, UiState } from "../controller";
import { Confirm } from "./Confirm";
import { PackExport } from "./Fleet";
import { CallButton } from "../voiceCall";
import { LookButton } from "./Looks";
import { BotWho, botName } from "./Thread";
import { duplicateBot, errText } from "./actions";

const MENU_WIDTH = 220;

/**
 * `onEdit` opens the bot's settings (the chat owns that sheet). The Studio is mounted here too, so the header works on
 * its own; the chat's copy and this one settle between them which one shows (`BotStudioModal`). The chat says no with
 * `studio`: a Studio drawn in here is only as wide as the chat's column, beside the list and the details panel.
 */
export function BotHeader({ c, s, conv, onEdit, onLooks, studio = true }: { c: Controller; s: UiState; conv: Conversation; onEdit: () => void; onLooks?: () => void; studio?: boolean }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [ask, setAsk] = useState<"fresh" | "export" | "delete" | null>(null);
  const [copying, setCopying] = useState(false);
  const name = conv.title.trim() || "this bot";
  const pick = (fn: () => void) => () => {
    setMenu(null);
    fn();
  };
  const duplicate = async () => {
    setCopying(true);
    try {
      await c.open(await duplicateBot(c, conv.id));
    } catch (e) {
      toastError(c, `Could not duplicate ${name}: ${errText(e)}`);
    } finally {
      setCopying(false);
    }
  };
  /** Refused with the reason in words (a run going, work queued...), which the question then shows; see `Confirm`. */
  const startFresh = async () => {
    await c.startBotFresh(conv.id);
    setAsk(null);
    toast(c, `Started fresh. The earlier chat is under Past chats on ${name}'s profile.`);
  };
  const words = deleteWords(conv);
  return (
    <div class="bot-presence">
      <BotWho class="bot-presence-who" name={botName(conv)} onProfile={() => c.openBotProfile(conv.id)}>
        <BotFace s={s} bot={conv} size="lg" />
        <span class="bot-presence-info">
          <b class="bot-presence-name">{conv.title}</b>
          <span class="muted bot-presence-tagline">{conv.botIdentity?.tagline?.trim() || conv.botRole || "Assistant"}</span>
          <span class="bot-presence-state">{botStateLine(botStanding(s, conv))}</span>
        </span>
      </BotWho>
      {onLooks && <LookButton s={s} conv={conv} onOpen={onLooks} />}
      <CallButton c={c} who={{ id: conv.id, title: botName(conv), kind: "bot" }} />
      <IconButton icon="more" label={`More for ${name}`} haspopup="menu" expanded={!!menu}
        onClick={(e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
          setMenu(menu ? null : { x: r.right - MENU_WIDTH, y: r.bottom + 4 });
        }} />
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label={`More for ${name}`} onClose={() => setMenu(null)}>
          <MenuItem icon="refresh" disabled={!conv.items.length} onClick={pick(() => setAsk("fresh"))}>Start fresh</MenuItem>
          <MenuSep />
          {onLooks && <MenuItem icon="sliders" onClick={pick(onLooks)}>How {name} works for you</MenuItem>}
          <MenuItem icon="edit" onClick={pick(onEdit)}>Edit profile</MenuItem>
          <MenuItem icon="wand" onClick={pick(() => c.openBotStudio(conv.id))}>Open bot settings</MenuItem>
          <MenuItem icon="copy" disabled={copying} onClick={pick(() => void duplicate())}>Duplicate</MenuItem>
          <MenuItem icon="upload" onClick={pick(() => setAsk("export"))}>Export</MenuItem>
          <MenuSep />
          <MenuItem icon="trash" danger onClick={pick(() => setAsk("delete"))}>Delete</MenuItem>
        </Popover>
      )}
      {ask === "fresh" && (
        <Confirm kind="primary" title={`Start fresh with ${name}?`} confirmLabel="Start fresh"
          body={`The chat so far is filed under Past chats on ${name}'s profile, where you can read it or delete it. ${name} keeps its settings, memory, schedules and mail, and its chat starts empty.`}
          onConfirm={startFresh} onCancel={() => setAsk(null)} />
      )}
      {ask === "export" && (
        <Dialog title={`Export ${name}`} sub="Its settings as a pack you can import again. Its picture and its chat stay here." width={520} onClose={() => setAsk(null)}>
          <PackExport c={c} ids={[conv.id]} />
        </Dialog>
      )}
      {ask === "delete" && (
        <Dialog alert title={words.title} label={words.label} width={420} onClose={() => setAsk(null)}>
          <DeleteConfirm bare c={c} cv={conv} running={!!s.sessions[conv.id]?.running} onClose={() => setAsk(null)} />
        </Dialog>
      )}
      {studio && s.studioOpen && <LazyBotStudioModal c={c} s={s} />}
    </div>
  );
}
