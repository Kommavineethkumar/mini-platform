// The room with a team's guidelines, and what this device follows of them. Open while the dialog is, and while a chat of someone
// who turned them on is on screen, so they hear of a change. docs/design/agent-shared-chats.md
import { useCollabRoom } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { OFFLINE, ShareProblem } from "../../core/team/copy";
import { checkGuide, GUIDE_ROOM, type Guide, guideKey, guideOf, type Kept } from "../../core/team/guide";
import { keepGuide, type ListRoom, removeGuide } from "../../core/team/jobs";
import { named } from "../../core/team/names";
import type { Controller } from "../controller";
import { useNames } from "./names";
import { useRoom } from "./rooms";

export interface GuideDesk {
  /** Undefined when the team has none, or they are not read yet (`state` tells which). */
  now: { guide: Guide; seq: number } | undefined;
  state: "loading" | "failed" | "removed" | "offline" | "live";
  retry: () => void;
  readOnly: boolean;
  mine: (by: { id: string }) => boolean;
  /** `over` is the revision the person had in front of them. */
  write: (text: string, over: number) => Promise<Guide>;
  remove: (over: number) => Promise<void>;
}

/** Follow these words from the next message on, or none. */
export async function follow(c: Controller, scope: CollabScope, guide: Guide | undefined): Promise<void> {
  const workspace = c.mini.context?.workspace, key = guideKey({ workspace: scope.workspaceId, project: scope.projectId });
  if (key === undefined) return;
  if (guide) await c.mini.kv.set(key, { ...guide, on: Date.now() } satisfies Kept, workspace);
  else await c.mini.kv.delete(key, workspace);
}

export function useTeamGuide(c: Controller, scope: CollabScope): GuideDesk {
  const { room, failed, retry } = useRoom(c.mini, GUIDE_ROOM, scope.key, checkGuide);
  const live = useCollabRoom(room), names = useNames(c.mini, scope, live.entries);
  const now = useMemo(() => guideOf(named(live.entries, names)), [live.entries, names]);
  const me = scope.self?.id ? { id: scope.self.id, name: (scope.self.name || "Someone").trim() || "Someone" } : undefined;
  // What is under way stops when the dialog closes or the team changes.
  const visit = useRef(new AbortController());
  useEffect(() => { const mine = new AbortController(); visit.current = mine; return () => mine.abort(); }, [scope.key]);
  const need = () => {
    if (!room || !me) throw new ShareProblem(OFFLINE);
    return { room: room as unknown as ListRoom, me };
  };
  return {
    now, retry,
    state: failed ? "failed" : !room || live.status === "loading" ? "loading" : live.status === "access-removed" || live.status === "closed" ? "removed" : live.status === "offline" ? "offline" : "live",
    readOnly: !scope.capabilities.canWrite || !me || (!!room && live.readOnly),
    mine: (by) => by.id === me?.id,
    write: async (text, over) => { const at = need(); return keepGuide(at.room, at.me, text, over, visit.current.signal); },
    remove: async (over) => removeGuide(need().room, over, visit.current.signal),
  };
}
