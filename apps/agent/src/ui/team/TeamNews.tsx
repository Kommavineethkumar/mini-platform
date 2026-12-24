// On the page a new chat starts on: the questions teammates wait for an answer to, and what they shared since this person last looked,
// each a press away. It stands under the suggestions and never in the way of typing, and there is nothing when there is no news.
// docs/design/agent-shared-chats.md
import { Avatar, Icon } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { waitFor } from "../../core/team/asks";
import { type DeviceKv, deviceFor } from "../../core/team/device";
import { freshChats, NEWS_SHOWN, type Versions } from "../../core/team/fresh";
import type { Controller } from "../controller";
import { messageBox } from "../keyFocus";
import { askTitle, useTeamAsks } from "./askDesk";
import type { Door } from "./door";
import { useTeamChats } from "./useTeamChats";
import "./team.css";

/** Someone who starts typing or opens a chat at once needs no list, so none is asked for until the page has stood this long. */
const WAIT_MS = 700;

export function TeamNews(p: { c: Controller; door: Door; onAll: () => void }) {
  const [stood, setStood] = useState(false);
  useEffect(() => { const t = setTimeout(() => setStood(true), WAIT_MS); return () => clearTimeout(t); }, []);
  return stood ? <News {...p} /> : null;
}

function News({ c, door, onAll }: { c: Controller; door: Door; onAll: () => void }) {
  const { scope } = door, host = useTeamChats(c, scope, false, false), desk = useTeamAsks(c, scope), me = scope.self?.id;
  const device = useMemo(() => deviceFor(c.mini.kv as unknown as DeviceKv, c.mini.context?.workspace, scope.key), [c, scope.key]);
  const [notes, setNotes] = useState<{ seen: Versions; away: Versions }>();
  useEffect(() => {
    let live = true;
    Promise.all([device.read("seen"), device.read("away")]).then(([seen, away]) => { if (live) setNotes({ seen, away }); }, () => {});
    return () => { live = false; };
  }, [device]);
  // Both lists are waited for, so what is there doesn't move when the second comes.
  if (!host || !notes || host.state === "loading" || desk.state === "loading") return null;
  const asked = desk.state === "live" && !desk.readOnly ? waitFor(desk.asks, me).filter((a) => !notes.away[a.id]) : [];
  const fresh = host.state === "live" ? freshChats(host.rows, notes.seen, notes.away, me, Date.now()) : [];
  // Someone waits for an answer, so questions go first.
  const all = [
    ...asked.map((a) => ({ id: a.id, version: 1, who: a.by.name, text: `${a.by.name} asks: ${askTitle(a)}`, said: `${a.by.name} asks: ${askTitle(a)}` })),
    ...fresh.map(({ chat, mark }) => ({ id: chat.id, version: chat.version, who: chat.by.name, text: chat.title, said: `${chat.by.name} ${mark === "New" ? "shared" : "updated"} “${chat.title}”` })),
  ];
  if (!all.length) return null;
  const putAway = () => {
    setNotes({ ...notes, away: { ...notes.away, ...Object.fromEntries(all.map((n) => [n.id, n.version])) } });
    const there = new Set([...host.rows, ...desk.asks].map((r) => r.id)), sure = host.state === "live" && desk.state === "live";
    void device.change("away", (away) => {
      if (sure) for (const id of Object.keys(away)) if (!there.has(id)) delete away[id];
      for (const n of all) away[n.id] = n.version;
    }).catch(() => {});
    messageBox()?.focus({ preventScroll: true });
  };
  return <div class="tc-news"><section class="hero-skills hero-bots" aria-label={`New from ${host.team}`}>
    <div class="hero-skills-h">New from {host.team}</div>
    <ul class="hero-bots-row">
      {all.slice(0, NEWS_SHOWN).map((n) => <li key={n.id}>
        <button type="button" class="hero-chip hero-bot" title={n.said} aria-label={n.said} onClick={() => door.see(n.id)}>
          <Avatar name={n.who} size={20} />
          <span class="hero-bot-name">{n.text}</span>
        </button>
      </li>)}
      {all.length > NEWS_SHOWN && <li><button type="button" class="hero-chip" onClick={onAll}>{asked.length ? `See all ${all.length}` : `All ${all.length} new chats`}</button></li>}
      <li><button type="button" class="hero-chip" aria-label="Put these away" title="Put these away. They stay in Shared chats." onClick={putAway}><Icon name="x" size={14} /></button></li>
    </ul>
  </section></div>;
}
