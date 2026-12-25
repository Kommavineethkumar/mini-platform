// The room of the questions a team is asked, for the question card, the page and the strip over the message box. It opens while one
// of them is on screen. docs/design/agent-shared-chats.md
import { useCollabRoom } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { readChatWithRuns } from "../../core/recall";
import { type Ask, ASKS_ROOM, asksOf, checkAsk, type TeamAsk, waitFor } from "../../core/team/asks";
import { OFFLINE, ShareProblem } from "../../core/team/copy";
import { type Asked, type DeviceKv, deviceFor } from "../../core/team/device";
import { answerAsk, askTeam, closeAsk, endAsk, type ListRoom, removeAsk, sweepAsks } from "../../core/team/jobs";
import { mayRemove } from "../../core/team/prompts";
import { type Person, whyNot } from "../../core/team/shared";
import { calledIn, named } from "../../core/team/names";
import type { Mate } from "../../core/team/wants";
import type { Controller } from "../controller";
import { matesFor, useNames } from "./names";
import { useRoom } from "./rooms";
import { tellLater, tellPicked, useClearTold } from "./told";

export interface AskDesk {
  asks: TeamAsk[];
  state: "loading" | "failed" | "removed" | "offline" | "live";
  readOnly: boolean;
  me: Person | undefined;
  mayRemove: (ask: TeamAsk) => boolean;
  /** Put what an agent asked to the team, and note on this device where it came from. */
  ask: (q: { text: string; choices?: readonly string[]; many?: boolean }, from: Asked, /** Whom to tell in their inbox. */ tell?: readonly Person[]) => Promise<Ask>;
  /** Who can be told. */
  mates: () => Promise<readonly Mate[]>;
  answer: (ask: TeamAsk, a: { picks?: readonly number[]; text?: string }) => Promise<void>;
  /** The answers are in front of the person who asked, or how it ended in front of someone else. */
  seen: (ask: TeamAsk) => void;
  /** `quiet`: what became of it is no question any more. */
  close: (ask: TeamAsk, quiet?: boolean) => Promise<void>;
  /** Note on this device which answer the person used, to have it ready when they say how it ended. */
  using: (ask: TeamAsk, reply: string) => void;
  /** Say how it ended, and tell those who answered. */
  end: (ask: TeamAsk, e: { used?: readonly string[]; text?: string }) => Promise<void>;
  remove: (ask: TeamAsk) => Promise<void>;
  /** This device needs its note about a question no more. One that closed with answers keeps it, unless `all`, until its asker said how it ended or put that away. */
  forget: (ids: readonly string[], all?: boolean) => Promise<void>;
}

export function useTeamAsks(c: Controller, scope: CollabScope): AskDesk {
  const { room, failed } = useRoom(c.mini, ASKS_ROOM, scope.key, checkAsk);
  const live = useCollabRoom(room), names = useNames(c.mini, scope, live.entries);
  const asks = useMemo(() => asksOf(named(live.entries, names)), [live.entries, names]);
  const me = scope.self?.id ? { id: scope.self.id, name: (scope.self.name || "Someone").trim() || "Someone" } : undefined;
  const readOnly = !scope.capabilities.canWrite || !me || (!!room && live.readOnly), up = live.status === "live";
  const device = useMemo(() => deviceFor(c.mini.kv as unknown as DeviceKv, c.mini.context?.workspace, scope.key), [c, scope.key]);
  const visit = useRef(new AbortController());
  useEffect(() => { const mine = new AbortController(); visit.current = mine; return () => mine.abort(); }, [scope.key]);
  useEffect(() => { if (room && me && up && !readOnly) void sweepAsks(room as unknown as ListRoom, me); }, [room, up, readOnly]);
  // How many answers to each question were on screen here, or when what was on screen of its end was said.
  const [seen, setSeen] = useState<Readonly<Record<string, number>>>({});
  const unseen = asks.filter((a) => a.by.id === me?.id && a.closed === undefined && a.replies.length > (seen[a.id] ?? 0));
  useClearTold(c, scope, "questions", calledIn(live.entries, me?.id, names), unseen.map((a) => a.id), !!room && up && !readOnly);
  // What was put to this person waits until they answered it or it is closed, and how it ended until they saw it.
  const ended = asks.filter((a) => a.end && a.by.id !== me?.id && a.replies.some((r) => r.by.id === me?.id) && a.end.at > (seen[a.id] ?? 0));
  useClearTold(c, scope, "asks", calledIn(live.entries, me?.id, names), [...waitFor(asks, me?.id), ...ended].map((a) => a.id), !!room && up && !readOnly);
  const need = () => {
    if (!room || !me) throw new ShareProblem(OFFLINE);
    return { room: room as unknown as ListRoom, me };
  };
  const forget = (ids: readonly string[], every = false) => device.change("asks", (all) => { for (const id of ids) if (every || all[id]?.over === undefined) delete all[id]; });
  const note = (id: string, more: Partial<Asked>) => device.change("asks", (all) => { if (all[id]) all[id] = { ...all[id], ...more }; }).catch(() => {});
  return {
    asks, readOnly, me, forget, mates: () => matesFor(c.mini, scope),
    state: failed ? "failed" : !room || live.status === "loading" ? "loading" : live.status === "access-removed" || live.status === "closed" ? "removed" : live.status === "offline" ? "offline" : "live",
    mayRemove: (a) => mayRemove(a, me?.id, scope.role),
    ask: async (q, from, tell = []) => {
      const at = need(), found = await readChatWithRuns(c.store, from.chat);
      if (!found) throw new ShareProblem("That chat is no longer there.");
      const why = whyNot(found.conv, found.runs, found.children, { workspaceId: scope.workspaceId, projectId: scope.projectId });
      if (why !== undefined) throw new ShareProblem(why);
      const ask = await askTeam(at.room, at.me, q);
      await device.change("asks", (all) => { all[ask.id] = { ...from, ...(tell.length ? { told: tell.map((p) => p.name) } : {}) }; }).catch(() => {});
      if (tell.length) void tellPicked(c, scope, tell, "question", ask.id);
      return ask;
    },
    seen: (a) => { const to = a.by.id === me?.id ? a.replies.length : a.end?.at ?? 0; setSeen((now) => now[a.id] === to ? now : { ...now, [a.id]: to }); },
    answer: async (a, said) => {
      const at = need();
      // An answer they were told about and that is changed since is still one thing to look at.
      if (await answerAsk(at.room, at.me, a.id, said, visit.current.signal)) tellLater(c, scope, a.by, "answered", a.id);
    },
    close: async (a, quiet) => {
      const at = need(), ends = !quiet && a.replies.length > 0;
      // Noted first: a card that sees it closed clears its note.
      if (ends) await note(a.id, { over: Date.now() });
      try { await closeAsk(at.room, at.me, a.id, visit.current.signal); } catch (e) { if (ends) await note(a.id, { over: undefined }); throw e; }
      if (!ends) await forget([a.id], true).catch(() => {});
    },
    using: (a, reply) => void note(a.id, { used: reply }),
    end: async (a, e) => {
      const at = need(), first = await endAsk(at.room, at.me, a.id, e, visit.current.signal);
      await forget([a.id], true).catch(() => {});
      if (first) void tellPicked(c, scope, a.replies.map((r) => r.by), "ended", a.id);
    },
    remove: async (a) => { const at = need(); await removeAsk(at.room, at.me, scope.role, a.id, visit.current.signal); c.mini.shared?.gone?.(a.id); await forget([a.id], true).catch(() => {}); },
  };
}

/** What Mini calls it, where it names what is open: the first line of the question. */
export const askTitle = (ask: Pick<Ask, "text">) => { const line = ask.text.split("\n")[0]; return line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line; };
export const answers = (n: number) => n === 1 ? "1 answer" : `${n} answers`;
