// The story so far of the workspace or project in front (docs/design/project-starters.md): what is read for it. It only
// reads, and only what this person can open anyway; nobody is told who looked. What it says is storySoFar.ts.
import type { CollabScope } from "@mini/types";
import { CREATIVE_APP } from "../../../../apps/schedule/src/sessionId";
import { api } from "../api/client";
import { readCoreRoom, readTeamRoom } from "./coreRooms";
import { peopleOf } from "./firstDayStore";
import { openShared } from "./sharedItems";
import { STARTER_APPS } from "./starterApps";
import { placePath, readStarted } from "./starters";
import { appById } from "./store";
import { storyOf, type Goes, type Sources, type Story } from "./storySoFar";
import { parseShelfEntry } from "./teamShelfLogic";

export interface Read { story: Story; /** What did not answer, in words. */ missing: string[] }
/** Read a place's past. Throws when the board does not answer: then the place itself is out of reach. */
export async function readStory(scope: CollabScope, now = Date.now()): Promise<Read> {
  const me = scope.self?.id ?? "", path = placePath(scope), get = (p: string) => api.portal<unknown>(scope.account ?? "", "GET", p), missing: string[] = [];
  const or = async <T,>(what: string, none: T, it: Promise<T>): Promise<T> => { try { return await it; } catch { missing.push(what); return none; } };
  const [board, milestones, updates, notes, events, sessions, shelf, started, people] = await Promise.all([
    get(`${path}/board`), or("the milestones", null, get(`${path}/milestones`)), scope.kind === "project" ? or("the project's updates", null, get(`${path}/updates`)) : null,
    or("the notes", [], readTeamRoom(scope, STARTER_APPS.note.id, "notes")), or("the calendar", [], readTeamRoom(scope, STARTER_APPS.event.id, "schedule")),
    appById.peek().get(CREATIVE_APP)?.enabled === true ? or("the sessions", [], readTeamRoom(scope, CREATIVE_APP, "sessions")) : [],
    or("the team shelf", null, readCoreRoom(scope, "shelf")), or("who started it", null, readStarted(scope)), or("the names of the people here", [], peopleOf(scope, me)),
  ]);
  const names = new Map(people.map((p) => [p.userId, p.name] as const));
  if (me && scope.self?.name) names.set(me, scope.self.name);
  const src: Sources = {
    board, milestones, updates, notes, events, sessions, names, started: started && { name: started.name, by: started.by.name, at: started.at },
    shelf: (shelf?.entries ?? []).flatMap((e) => parseShelfEntry(e) ?? []).map((e) => ({ app: e.app, key: e.key, ...(e.view ? { view: e.view } : {}), title: e.title, at: e.at, by: e.by.name })),
  };
  return { story: storyOf(src, now), missing };
}

/** Open one of its rows. True when it opened. */
export const openMoment = (g: Goes): boolean => openShared(g.app, g.key, g.view) !== null;
