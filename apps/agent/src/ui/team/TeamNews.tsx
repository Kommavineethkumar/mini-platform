// On the page a new chat starts on: what teammates shared since this person last looked, by name, each a press away. It stands under
// the suggestions and never in the way of typing, and there is nothing when there is no news. docs/design/agent-shared-chats.md
import { Avatar, Icon } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { type DeviceKv, deviceFor } from "../../core/team/device";
import { type Fresh, freshChats, NEWS_SHOWN, type Versions } from "../../core/team/fresh";
import type { Controller } from "../controller";
import { messageBox } from "../keyFocus";
import type { Door } from "./door";
import { useTeamChats } from "./useTeamChats";
import "./team.css";

/** Someone who starts typing or opens a chat at once needs no list, so none is asked for until the page has stood this long. */
const WAIT_MS = 700;

const said = (chat: Fresh["chat"], mark: Fresh["mark"]) => `${chat.by.name} ${mark === "New" ? "shared" : "updated"} “${chat.title}”`;

export function TeamNews(p: { c: Controller; door: Door; onAll: () => void }) {
  const [stood, setStood] = useState(false);
  useEffect(() => { const t = setTimeout(() => setStood(true), WAIT_MS); return () => clearTimeout(t); }, []);
  return stood ? <News {...p} /> : null;
}

function News({ c, door, onAll }: { c: Controller; door: Door; onAll: () => void }) {
  const { scope } = door, host = useTeamChats(c, scope, false, false);
  const device = useMemo(() => deviceFor(c.mini.kv as unknown as DeviceKv, c.mini.context?.workspace, scope.key), [c, scope.key]);
  const [notes, setNotes] = useState<{ seen: Versions; away: Versions }>();
  useEffect(() => {
    let live = true;
    Promise.all([device.read("seen"), device.read("away")]).then(([seen, away]) => { if (live) setNotes({ seen, away }); }, () => {});
    return () => { live = false; };
  }, [device]);
  const fresh = notes && host?.state === "live" ? freshChats(host.rows, notes.seen, notes.away, scope.self?.id, Date.now()) : [];
  if (!host || !notes || !fresh.length) return null;
  const putAway = () => {
    setNotes({ ...notes, away: { ...notes.away, ...Object.fromEntries(fresh.map(({ chat }) => [chat.id, chat.version])) } });
    void device.change("away", (away) => {
      for (const id of Object.keys(away)) if (!host.rows.some((r) => r.id === id)) delete away[id];
      for (const { chat } of fresh) away[chat.id] = chat.version;
    }).catch(() => {});
    messageBox()?.focus({ preventScroll: true });
  };
  return <div class="tc-news"><section class="hero-skills hero-bots" aria-label={`New from ${host.team}`}>
    <div class="hero-skills-h">New from {host.team}</div>
    <ul class="hero-bots-row">
      {fresh.slice(0, NEWS_SHOWN).map(({ chat, mark }) => <li key={chat.id}>
        <button type="button" class="hero-chip hero-bot" title={said(chat, mark)} aria-label={said(chat, mark)} onClick={() => door.see(chat.id)}>
          <Avatar name={chat.by.name} size={20} />
          <span class="hero-bot-name">{chat.title}</span>
        </button>
      </li>)}
      {fresh.length > NEWS_SHOWN && <li><button type="button" class="hero-chip" onClick={onAll}>All {fresh.length} new chats</button></li>}
      <li><button type="button" class="hero-chip" aria-label="Put these away" title="Put these away. They stay in Shared chats." onClick={putAway}><Icon name="x" size={14} /></button></li>
    </ul>
  </section></div>;
}
