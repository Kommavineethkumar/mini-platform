// In a chat its owner shared: the line up to which the team can read it. What came after is only theirs until they update it.
// docs/design/agent-shared-chats.md
import { LinkButton } from "@mini/kit";
import type { Reach } from "../../core/team/reach";
import type { Controller } from "../controller";
import type { Door } from "./door";
import { useTeamChats } from "./useTeamChats";
import "./team.css";

export function ReachLine({ c, door, reach, chatId }: { c: Controller; door: Door; reach: Reach; chatId: string }) {
  const host = useTeamChats(c, door.scope, false, false);
  // An admin may have stopped it: then nobody reads it any more, and this device's note is only a memory.
  const chat = host?.rows.find((r) => r.id === reach.share && r.by.id === host.me?.id);
  if (!host || !chat) return null;
  const { went, without } = reach;
  return <div class="note-line tc-reach" role="note">
    {/* Where most of it stayed, as after sharing one answer, "up to here" would say too much. */}
    <span>{without > went ? `Only ${went === 1 ? "one message" : `${went} messages`} up to here ${went === 1 ? "is" : "are"} shared with ${door.team}` : <>Shared with {door.team} up to here{without ? `, without ${without === 1 ? "one message" : `${without} messages`}` : ""}</>}</span>
    {!host.readOnly && <LinkButton size="sm" title="You look it over before it goes" disabled={host.state !== "live"} onClick={() => door.share(chatId)}>Update…</LinkButton>}
  </div>;
}
