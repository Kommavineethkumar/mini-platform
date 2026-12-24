// Who has looked (looks/model.ts holds the rules): the shared room of the project in front, for whoever draws it. A review's
// project is checked against the room's own scope, so nothing follows a person into another project or a personal copy.
import { useEffect, useReducer, useRef, useState } from "preact/hooks";
import { mini, type CollabScope } from "@mini/sdk";
import { scopeFits } from "../live/people";
import type { ReviewClient } from "../review";
import { useSpace } from "../team/useSpace";
import { dayOf, type Entry, fits, LOOKS_ROOM, managersOf, type Members, type Op, type Person, readMembers } from "./model";

/** What went wrong, in words for the person. */
export class LooksError extends Error {}
export const why = (e: unknown): string => (e instanceof LooksError ? e.message : "That did not go through. Try again.");
const FULL = "This project keeps as many of these as it can hold. Ask whoever manages it to take old ones out, then try again.";
const GONE = "Not connected right now. Try again once the connection is back.";

/** The scope of the project in front, when it is `project` and a team's; its key changes with the workspace, the project and the person. */
export function useLooksScope(project: string | undefined): CollabScope | undefined {
  const [, moved] = useReducer((n: number) => n + 1, 0);
  useEffect(() => mini.collab?.onScope(() => moved(undefined)), []);
  const at = mini.context ?? {};
  if (!project || at.project !== project || !at.account || !at.org || !at.workspace) return undefined;
  try {
    const scope = mini.collab.scope();
    return scopeFits(scope, { account: at.account, org: at.org, workspace: at.workspace, project }) ? scope : undefined;
  } catch { return undefined; }
}

export interface LooksRoom {
  me: Person;
  /** The project, by name, for words on screen. */
  where: string;
  entries: readonly Entry[];
  /** `live`: what is here is what the team has. `away`: it is what was seen last, or nothing yet. */
  state: "loading" | "live" | "away";
  /** This person may write, and can now. */
  canWrite: boolean;
  /** This person may only look, whatever the connection. */
  onlyLooks: boolean;
  send(op: (entries: readonly Entry[]) => Op): Promise<void>;
}

/** `on` false: nothing is opened. */
export function useLooksRoom(scope: CollabScope | undefined, on = true): LooksRoom | null {
  const { space, at, failed } = useSpace(on && scope ? scope.key : "", LOOKS_ROOM);
  const now = useRef(space);
  now.current = space;
  if (!scope?.self?.id || at.status === "access-removed") return null;
  const known = !!space && at.status !== "loading" && at.status !== "closed";
  const live = known && at.status === "live";
  return {
    me: { id: scope.self.id, name: scope.self.name },
    where: (scope.label.project || scope.label.workspace || "this project").trim(),
    entries: space ? (at.entries as readonly Entry[]) : [],
    state: live ? "live" : failed || at.status === "offline" ? "away" : "loading",
    canWrite: live && !at.readOnly,
    onlyLooks: known && at.readOnly,
    async send(make) {
      const r = now.current;
      if (r?.status !== "live") throw new LooksError(GONE);
      if (r.readOnly) throw new LooksError("You can look at this, but not change it.");
      const entries = r.entries() as readonly Entry[], op = make(entries);
      if (!fits(entries, op)) throw new LooksError(FULL);
      try {
        if (op.op === "del") { if (r.get(op.id)) await r.remove(op.id); } else await r.batch([op]);
      } catch (e) {
        const code = (e as { collabCode?: string } | null)?.collabCode;
        throw new LooksError(code === "collab_too_large" ? FULL : code === "collab_forbidden" ? "You can look at this, but not change it." : "That did not go through. Try again.");
      }
    },
  };
}

/** Today, where the person is; it changes when the day does. */
export function useToday(): string {
  const [today, setToday] = useState(() => dayOf(Date.now()));
  useEffect(() => {
    const check = () => setToday(dayOf(Date.now()));
    const timer = setInterval(check, 60_000), off = mini.on("visibility", check);
    return () => { clearInterval(timer); off(); };
  }, []);
  return today;
}

/** The Portal's member lists of a project; one that does not come is null. */
export async function loadMembers(client: ReviewClient, at: { project: string; workspace?: string; org?: string }): Promise<Members> {
  const read = (of: Parameters<ReviewClient["members"]>[0], id: string | undefined) => (id ? client.members(of, id).then(readMembers, () => null) : Promise.resolve(null));
  const [project, workspace, org] = await Promise.all([read("projects", at.project), read("workspaces", at.workspace), read("orgs", at.org)]);
  return { project, workspace, org };
}

/** Who manages the project, asked for once, and only when `needed`: a round by someone who neither shared the review nor revised it. */
export function useManagers(client: ReviewClient, at: { project: string; workspace?: string; org?: string }, needed: boolean): ReadonlySet<string> | undefined {
  const [known, setKnown] = useState<ReadonlySet<string>>();
  const key = `${client.account}/${at.project}`;
  useEffect(() => setKnown(undefined), [key]);
  useEffect(() => {
    if (!needed) return;
    let live = true;
    void loadMembers(client, at).then((m) => { if (live && (m.project || m.workspace || m.org)) setKnown(managersOf(m)); });
    return () => { live = false; };
  }, [key, needed]);
  return known;
}
