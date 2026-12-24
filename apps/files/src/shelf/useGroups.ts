// The room behind the groups of shared files, and what can be done to them. Opened with Shared files or a share dialog, not before.
// Every change is made at its exact revision and tried again on top of a newer one, so two people always end with the same list.
import { useCollabRoom } from "@mini/kit";
import { useEffect, useMemo } from "preact/hooks";
import { OFFLINE, ShelfProblem } from "./copy";
import { checkGroup, cleanGroup, type Group, type GroupEntry, GROUPS_ROOM, idFor, type InEntry, leftOver, type Place, read, sortOut } from "./groups";
import { dropNow, type ListRoom, putNow, shelfWords } from "./jobs";
import { useRoom } from "./rooms";
import { newToken, type SharedFile } from "./shelf";

const GONE = "Somebody took this group apart a moment ago, so nothing changed.";
const FULL = "There are too many groups and files in groups already. Take a group apart first, then try again.";
const codeOf = (e: unknown) => (e as { collabCode?: unknown } | null)?.collabCode;
/** The words for a change of the groups that did not go through. */
export const groupWords = (e: unknown): string => codeOf(e) === "collab_too_large" || codeOf(e) === "collab_full" ? FULL : shelfWords(e);
const TRIES = 4;
/** Once more when somebody else was quicker. The look at the room comes anew each time. */
async function again(work: () => Promise<void>): Promise<void> {
  for (let n = 1; ; n++) {
    try { await work(); return; }
    catch (e) {
      if (codeOf(e) !== "collab_conflict" || n === TRIES) throw e;
      await new Promise((done) => setTimeout(done, 60 * n)); // What was quicker is on its way here.
    }
  }
}

/** What "Take the group apart" took away. */
export interface Apart { name: string; groups: GroupEntry[]; places: InEntry[] }
export interface Groups {
  loose: SharedFile[]; groups: Group[];
  state: "loading" | "failed" | "ready";
  /** They can be changed now. */
  online: boolean;
  put: (file: string, place: Place) => Promise<void>;
  rename: (group: Group, name: string) => Promise<void>;
  takeApart: (group: Group) => Promise<Apart>;
  putBack: (apart: Apart) => Promise<void>;
  /** The file is no longer shared, so it is in no group. */
  forget: (file: string) => void;
}

/** `files` are all that are shared. `tidy`: that list is complete, and what nothing needs may be cleared. */
export function useGroups(scopeKey: string | undefined, files: SharedFile[], tidy = false): Groups {
  const { room: opened, failed } = useRoom(scopeKey === undefined ? null : GROUPS_ROOM, scopeKey, checkGroup);
  const room = opened as unknown as ListRoom | null;
  const { entries, status, readOnly } = useCollabRoom(opened);
  const sorted = useMemo(() => sortOut(entries, files), [entries, files]);
  const online = !!room && status === "live" && !readOnly;
  const clean = tidy && online;
  useEffect(() => {
    if (!room || !clean) return;
    const left = leftOver(room.entries(), files, Date.now()).slice(0, 40);
    // At its exact revision: what somebody uses again meanwhile stays.
    void (async () => { for (const { id, seq } of left) if (room.status === "live") await dropNow(room, id, seq); })().catch(() => {});
  }, [room, clean]);

  const here = (): ListRoom => {
    if (!room || room.status !== "live") throw new ShelfProblem(OFFLINE);
    return room;
  };
  const drop = (id: string) => again(() => dropNow(here(), id));
  const nameOf = (into: ListRoom, id: string) => read(into.entries()).groups.get(id);
  return {
    ...sorted, online,
    state: failed ? "failed" : !room || status === "loading" ? "loading" : "ready",
    async put(file, place) {
      const into = here();
      if ("none" in place) { await drop(file); return; }
      let group: string;
      if ("group" in place) {
        if (nameOf(into, place.group) === undefined) throw new ShelfProblem(GONE);
        group = place.group;
      } else {
        const name = cleanGroup(place.name);
        group = idFor(into.entries(), name) ?? newToken();
        if (nameOf(into, group) === undefined) await putNow(into, group, { v: 1, kind: "group", id: group, name } satisfies GroupEntry);
      }
      await again(() => putNow(here(), file, { v: 1, kind: "in", id: file, group } satisfies InEntry));
    },
    async rename(group, typed) {
      const name = cleanGroup(typed), into = here();
      if (!group.ids.some((id) => nameOf(into, id) !== undefined)) throw new ShelfProblem(GONE);
      for (const id of group.ids) await again(async () => { if (![undefined, name].includes(nameOf(here(), id))) await putNow(here(), id, { v: 1, kind: "group", id, name } satisfies GroupEntry); });
    },
    async takeApart(group) {
      const { groups, places } = read(here().entries());
      const was: Apart = { name: group.name, groups: group.ids.flatMap((id) => { const name = groups.get(id); return name === undefined ? [] : [{ v: 1 as const, kind: "group" as const, id, name }]; }),
        places: [...places].flatMap(([id, at]) => group.ids.includes(at) ? [{ v: 1 as const, kind: "in" as const, id, group: at }] : []) };
      // Its files' places stay until they are cleared: without the group they say nothing, and Undo needs them.
      for (const { id } of was.groups) await drop(id);
      return was;
    },
    async putBack({ groups, places }) {
      for (const entry of groups) await again(() => putNow(here(), entry.id, entry));
      // A file that went into another group meanwhile stays there.
      for (const entry of places) if (!here().get(entry.id)) await again(() => putNow(here(), entry.id, entry));
    },
    forget(file) { void drop(file).catch(() => {}); },
  };
}
