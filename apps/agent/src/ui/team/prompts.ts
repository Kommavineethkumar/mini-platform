// The room of the prompts a team shares, for the dialog and for the "/" list. It opens while one of them is on screen.
import { useCollabRoom } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useMemo, useRef } from "preact/hooks";
import { OFFLINE, ShareProblem } from "../../core/team/copy";
import { keepPrompt, type ListRoom, removePrompt } from "../../core/team/jobs";
import { checkPrompt, mayRemove, PROMPTS_ROOM, promptsOf, type TeamPrompt } from "../../core/team/prompts";
import { named } from "../../core/team/names";
import type { Controller } from "../controller";
import { useNames } from "./names";
import { useRoom } from "./rooms";

export interface PromptDesk {
  prompts: TeamPrompt[];
  state: "loading" | "failed" | "removed" | "offline" | "live";
  retry: () => void;
  readOnly: boolean;
  mine: (prompt: TeamPrompt) => boolean;
  mayRemove: (prompt: TeamPrompt) => boolean;
  keep: (words: { name: string; text: string }, id?: string) => Promise<TeamPrompt>;
  remove: (id: string) => Promise<void>;
}

export function useTeamPrompts(c: Controller, scope: CollabScope): PromptDesk {
  const { room, failed, retry } = useRoom(c.mini, PROMPTS_ROOM, scope.key, checkPrompt);
  const live = useCollabRoom(room), names = useNames(c.mini, scope, live.entries);
  const prompts = useMemo(() => promptsOf(named(live.entries, names)), [live.entries, names]);
  const me = scope.self?.id ? { id: scope.self.id, name: (scope.self.name || "Someone").trim() || "Someone" } : undefined;
  // What is under way stops when the dialog closes or the team changes.
  const visit = useRef(new AbortController());
  useEffect(() => { const mine = new AbortController(); visit.current = mine; return () => mine.abort(); }, [scope.key]);
  const need = () => {
    if (!room || !me) throw new ShareProblem(OFFLINE);
    return { room: room as unknown as ListRoom, me };
  };
  return {
    prompts, retry,
    state: failed ? "failed" : !room || live.status === "loading" ? "loading" : live.status === "access-removed" || live.status === "closed" ? "removed" : live.status === "offline" ? "offline" : "live",
    readOnly: !scope.capabilities.canWrite || !me || (!!room && live.readOnly),
    mine: (p) => p.by.id === me?.id,
    mayRemove: (p) => mayRemove(p, me?.id, scope.role),
    keep: async (words, id) => { const at = need(); return keepPrompt(at.room, at.me, words, visit.current.signal, id); },
    remove: async (id) => { const at = need(); await removePrompt(at.room, at.me, scope.role, id, visit.current.signal); },
  };
}
