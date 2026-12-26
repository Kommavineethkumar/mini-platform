// The templates a team shares, live (team.ts): the room they are in, opened only while "Your own templates" is on and a person can
// start a note here, and sharing, renaming, removing and putting back. The menu and the sheet draw from what this returns.
//
// Everything that changes the list needs a connection, so nobody is told that something is shared while it waits on their device.
// Using one, and taking a copy, does not.
import type { CollabRoom, CollabScope } from "@mini/sdk";
import { useEffect, useMemo, useState } from "preact/hooks";
import { scopeName } from "../collab";
import { collabApi } from "../ui/collabApi";
import { freeName, nameTaken } from "./model";
import { FULL, HAS_IT, MOST_BYTES, MOST_SHARED, OFFLINE, TEAM_ROOM, TOO_LONG, cleanName, fits, hasSame, newSharedId, problemWith, teamList, type SharedValue, type TeamTemplate } from "./team";

type Room = CollabRoom<SharedValue, never>;
/** Why it was not done, or null when it was. */
type Outcome = string | null;

export interface TeamTemplates {
  /** Which place, and which person in it. */
  key: string;
  /** The workspace or project, by name. */
  where: string;
  me: string;
  state: "loading" | "failed" | "ready";
  /** Connected, so the list can be changed. */
  live: boolean;
  /** This person may change what the team shares. */
  canWrite: boolean;
  list: readonly TeamTemplate[];
  /** The template as the team has it now, or why it was not shared. */
  share: (name: string, text: string) => Promise<TeamTemplate | string>;
  /** `from`: only while it still has that name. */
  rename: (id: string, name: string, from?: string) => Promise<Outcome>;
  /** `from`: only while it still has that name (Undo of sharing it). */
  remove: (id: string, from?: string) => Promise<Outcome>;
  putBack: (t: TeamTemplate) => Promise<Outcome>;
  retry: () => void;
}

/** The team this window is in, also while the person's own notes or their copy of the team's are on screen. */
function teamNow(): CollabScope | null {
  const c = collabApi();
  try {
    const team = c?.teamScope?.() ?? c?.scope();
    return team && team.kind !== "personal" ? team : null;
  } catch { return null; /* not hosted yet */ }
}

function explain(e: unknown): string {
  const code = (e as { collabCode?: string } | null)?.collabCode;
  if (code === "collab_conflict") return "Somebody changed this template at the same moment. Look at it again, then try once more.";
  if (code === "collab_too_large") return "There is no room for more team templates here. Remove one first.";
  if (code === "collab_forbidden") return "You can use the team's templates here, but not change them.";
  if (code === "collab_closed") return "You left the workspace this was meant for, so nothing was changed there.";
  if (code === "collab_offline") return OFFLINE;
  return "That did not work. Try again.";
}

export function useTeamTemplates(on: boolean): TeamTemplates | null {
  const [team, setTeam] = useState<CollabScope | null>(null), key = team && `${team.key} ${team.self?.id ?? ""}`;
  const [opened, setOpened] = useState<{ key: string; room: Room | null } | null>(null);
  const [tries, setTries] = useState(0), [version, bump] = useState(0);
  useEffect(() => {
    if (!on) { setTeam(null); return; }
    const look = () => setTeam(teamNow());
    look();
    return collabApi()?.onScope(look);
  }, [on]);

  useEffect(() => {
    setOpened(null);
    const c = collabApi();
    if (!key || !c) return;
    let gone = false, mine: Room | null = null, offs: (() => void)[] = [];
    // The team's own room, also from a personal copy; an older Mini knows only the place on screen.
    c.room<SharedValue, never>(TEAM_ROOM, { validate: problemWith, presenceMs: 0, maxEntryBytes: MOST_BYTES, ...(c.teamScope?.() ? { scope: "team" as const } : {}) }).then((r) => {
      if (gone || `${r.scope.key} ${r.scope.self?.id ?? ""}` !== key) { r.close(); if (!gone) setOpened({ key, room: null }); return; }
      mine = r;
      offs = (["change", "access", "status"] as const).map((k) => r.subscribe(k, () => bump((n) => n + 1)));
      setOpened({ key, room: r });
    }, () => { if (!gone) setOpened({ key, room: null }); });
    return () => { gone = true; for (const off of offs) off(); mine?.close(); };
  }, [key, tries]);

  const here = opened?.key === key ? opened : null, room = here?.room ?? null, status = room?.status;
  const ready = status === "live" || status === "offline";
  const list = useMemo(() => (room && ready ? teamList(room.entries()) : []), [room, ready, version]);
  if (!on || !team || !key || status === "access-removed") return null;

  /** One change of the list, on what the room holds this moment. */
  const change = async <T,>(what: (r: Room, now: TeamTemplate[]) => Promise<T>): Promise<T | string> => {
    if (room?.status !== "live") return OFFLINE;
    try { return await what(room, teamList(room.entries())); } catch (e) { return explain(e); }
  };
  /** Put a new entry in, or none: one that could not be sent does not wait here to turn up later. */
  const add = async (r: Room, id: string, value: SharedValue): Promise<void> => {
    try { if (!(await r.update(id, value, { ifSeq: 0 })).pending) return; } catch (e) { await r.discardUnsent([id]).catch(() => {}); throw e; }
    // Only what waits here is taken back: one a teammate put there meanwhile is theirs.
    await r.remove(id, { ifSeq: 0 }).catch(() => {});
    throw Object.assign(new Error("offline"), { collabCode: "collab_offline" });
  };
  return {
    key, where: scopeName(team), me: team.self?.id ?? "", state: ready ? "ready" : here && (!room || status === "closed") ? "failed" : "loading",
    live: status === "live", canWrite: ready && !room?.readOnly, list,
    share: (name, text) => change(async (r, now) => {
      const self = r.scope.self, wanted = cleanName(name) || "Template";
      if (!self) return "Sign in to share a template.";
      if (hasSame(now, { name: wanted, text })) return HAS_IT;
      if (now.length >= MOST_SHARED) return FULL;
      const id = newSharedId(), value: SharedValue = { v: 1, name: freeName(wanted, now), text, by: { id: self.id, name: self.name.slice(0, 400) }, at: Date.now() };
      if (!fits(value)) return TOO_LONG;
      await add(r, id, value);
      return { ...value, id };
    }),
    rename: (id, name, from) => change(async (r, now) => {
      const was = r.get(id)?.value, next = cleanName(name);
      if (!was) return "Somebody removed this template meanwhile.";
      if (from !== undefined && was.name !== cleanName(from)) return "Somebody gave it another name since, so it keeps that.";
      if (!next) return "Give it a name.";
      if (nameTaken(next, now, id)) return "Your team has a template with this name. Choose another.";
      if (next !== was.name) await r.patch(id, { name: next }, was);
      return null;
    }),
    remove: (id, from) => change(async (r) => {
      const was = r.get(id);
      if (!was) return null;
      if (from !== undefined && was.value.name !== from) return "Somebody gave it another name since, so it stays.";
      await r.remove(id, from !== undefined && !was.pending ? { ifSeq: was.seq } : undefined);
      return null;
    }),
    putBack: ({ id, ...value }) => change(async (r, now) => {
      if (r.get(id)) return null;
      if (now.length >= MOST_SHARED) return FULL;
      // Its name may have been taken meanwhile.
      await add(r, id, { ...value, name: freeName(value.name, now) });
      return null;
    }),
    retry: () => setTries((n) => n + 1),
  };
}
