// The window's side of the agent looking in shared chats (core/team/look.ts): the rooms of the workspace on screen, read as this
// person, and only for a run that works in that same place.
import { itemLink } from "@mini/types/itemLink";
import type { Mini } from "@mini/sdk";
import { type DeviceKv, deviceFor } from "../../core/team/device";
import { type LookAsk, type LookDesk, lookInChats } from "../../core/team/look";
import { bare } from "../../core/team/shared";
import type { AgentPlatform } from "../../core/types";
import { namesFor } from "./names";
import { opener, teamOf } from "./rooms";

/** An answer doesn't wait longer than this for what people are called. */
const NAMES_MS = 2000;

export function teamChatsFor(mini: Mini, app: string): NonNullable<AgentPlatform["teamChats"]> {
  let held: { of: string; copies: LookDesk["held"] } | undefined;
  return {
    offered: () => teamOf(mini) !== undefined,
    async look(ask: LookAsk, { chat, scope, signal }) {
      const team = teamOf(mini);
      if (!team || !scope.workspace || bare(scope.workspace) !== bare(team.workspaceId) || bare(scope.project) !== bare(team.projectId)) return { is: "elsewhere" };
      if (held?.of !== team.key) held = { of: team.key, copies: new Map() };
      return lookInChats({
        open: opener(mini), names: () => Promise.race([namesFor(mini, team), new Promise<undefined>((resolve) => { setTimeout(resolve, NAMES_MS); })]), scopeKey: team.key, held: held.copies,
        device: deviceFor(mini.kv as unknown as DeviceKv, mini.context?.workspace, team.key),
        link: (c) => itemLink({ app, key: c.id, workspace: team.workspaceId, ...(team.projectId ? { project: team.projectId } : {}) }),
      }, ask, chat, signal);
    },
  };
}
