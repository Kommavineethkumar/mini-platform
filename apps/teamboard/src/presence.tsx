// Who is on which task right now, drawn quietly: small faces on a card a teammate has open, and a line under the comment box
// while someone writes. All of it comes from the presence the "board" room already carries; nothing here is stored, and
// nobody is shown to themselves, not even their own second window.
import { createContext } from "preact";
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CollabPeer, CollabRoom } from "@mini/sdk";
import { Avatar, CollabFieldLock, useCollabRoom } from "@mini/kit";

type Room = Pick<CollabRoom<unknown, unknown>, "scope" | "readOnly" | "status" | "entries" | "arrangement" | "presence" | "subscribe">;
type Talk = Pick<CollabRoom<unknown, unknown>, "setPresence">;
type Peer = Pick<CollabPeer, "id" | "name"> & Partial<Pick<CollabPeer, "selection" | "editing">>;
export interface Opener { id: string; name: string }

/** Faces on one card before the rest become a number. */
export const FACES = 3;
/** Someone who has typed nothing for this long has stopped writing. */
export const WRITING_STOPS_MS = 2000;
/** While they type, the others are told again this often. */
const WRITING_AGAIN_MS = 1000;
/** Not told again for this long (a closed laptop, a lost connection): they are no longer shown as writing. */
export const WRITING_LOST_MS = 4000;
/** How long a face that left takes to fade (`--dur-exit`, and a little). */
const LEAVE_MS = 160;

const NOBODY: readonly Opener[] = [];
/** Everyone but me: the room's own identity and the portal's, so another window of mine is left out too. */
const notMe = <P extends Peer>(peers: readonly P[], room: Pick<Room, "scope">, meId: string): P[] =>
  peers.filter((p) => p.id !== room.scope.self?.id && p.id !== meId);
/** One entry a person, however many windows they have here. */
const people = <P extends Peer>(peers: readonly P[]): P[] => [...new Map(peers.map((p) => [p.id, p])).values()];

/** "Asha", "Asha and Ben", "Asha, Ben and Priya", "Asha, Ben, Priya and 2 others". */
export function nameList(names: readonly string[], max = FACES): string {
  const more = names.length - max;
  const parts = more > 0 ? [...names.slice(0, max), `${more} ${more === 1 ? "other" : "others"}`] : [...names];
  const last = parts.pop() ?? "";
  return parts.length ? `${parts.join(", ")} and ${last}` : last;
}
export const openWords = (who: readonly Opener[]): string => `${nameList(who.map((p) => p.name))} ${who.length === 1 ? "has" : "have"} this open`;
export const writingWords = (names: readonly string[]): string => `${nameList(names)} ${names.length === 1 ? "is writing a comment" : "are writing comments"}`;

// ---------------------------------------------------------------- faces on cards

/** Who has which task open. A card watches its own task only, so a heartbeat redraws the cards it changed and no other. */
export class OpenTasksBy {
  private by = new Map<string, readonly Opener[]>();
  private watchers = new Map<string, Set<() => void>>();
  of(taskId: string): readonly Opener[] { return this.by.get(taskId) ?? NOBODY; }
  watch(taskId: string, changed: () => void): () => void {
    const set = this.watchers.get(taskId) ?? new Set();
    this.watchers.set(taskId, set.add(changed));
    return () => { set.delete(changed); if (!set.size && this.watchers.get(taskId) === set) this.watchers.delete(taskId); };
  }
  update(peers: readonly Peer[]): void {
    const next = new Map<string, Opener[]>();
    for (const p of peers) for (const id of new Set(p.selection)) {
      const list = next.get(id) ?? [];
      if (!list.some((o) => o.id === p.id)) list.push({ id: p.id, name: p.name });
      next.set(id, list);
    }
    const before = this.by;
    const was = (id: string) => before.get(id) ?? NOBODY;
    const same = (id: string, now: readonly Opener[]) => was(id).length === now.length && now.every((o, i) => o.id === was(id)[i]?.id && o.name === was(id)[i]?.name);
    const changed = [...new Set([...before.keys(), ...next.keys()])].filter((id) => !same(id, next.get(id) ?? NOBODY));
    if (!changed.length) return;
    this.by = next;
    for (const id of changed) for (const tell of [...(this.watchers.get(id) ?? [])]) tell();
  }
}

export const OpenBy = createContext(new OpenTasksBy());

/** Follows the board's room into one `OpenTasksBy`, without redrawing the board. */
export function useOpenTasksBy(room: Room | null, meId: string): OpenTasksBy {
  const openBy = useMemo(() => new OpenTasksBy(), []);
  useEffect(() => {
    if (!room) { openBy.update([]); return; }
    const read = () => openBy.update(notMe(room.presence(), room, meId));
    read();
    return room.subscribe("presence", read);
  }, [room, meId, openBy]);
  return openBy;
}

function Faces({ who }: { who: readonly Opener[] }) {
  return <>
    {who.slice(0, FACES).map((p) => <span class="t-face" key={p.id} aria-hidden="true"><Avatar name={p.name} size={18} /></span>)}
    {who.length > FACES && <span class="t-face t-more num" aria-hidden="true">+{who.length - FACES}</span>}
  </>;
}

/** The faces on one card's lower edge. They lie over the card, so nothing in it moves when somebody comes or goes. */
export function CardFaces({ taskId }: { taskId: string }) {
  const openBy = useContext(OpenBy);
  const [now, setNow] = useState(() => openBy.of(taskId));
  useLayoutEffect(() => {
    const read = () => setNow(openBy.of(taskId));
    read();
    return openBy.watch(taskId, read);
  }, [openBy, taskId]);
  // The last ones to leave stay drawn while they fade.
  const [drawn, setDrawn] = useState(now);
  useEffect(() => {
    if (now.length) { setDrawn(now); return; }
    const t = window.setTimeout(() => setDrawn(NOBODY), LEAVE_MS);
    return () => window.clearTimeout(t);
  }, [now]);
  const here = now.length > 0;
  const who = here ? now : drawn;
  if (!who.length) return null;
  const faces = <Faces who={who} />;
  if (!here) return <span class="t-here" data-gone="" aria-hidden="true">{faces}</span>;
  return <span class="t-here" role="img" aria-label={openWords(who)} title={openWords(who)}>{faces}</span>;
}

// ---------------------------------------------------------------- in the task sheet

/** The teammates who have this task open, as on its card. They are in the sheet's head, so the fields under it stay where they are. */
export function TaskPeople({ room, taskId, meId }: { room: Room | null; taskId: string; meId: string }) {
  const { peers } = useCollabRoom(room);
  const who = room ? people(notMe(peers, room, meId).filter((p) => p.selection?.includes(taskId))) : NOBODY;
  return who.length ? <span class="t-with" role="img" aria-label={openWords(who)} title={openWords(who)}><Faces who={who} /></span> : null;
}

/** Who is in this task's notes. */
export function NotesTaken({ room, taskId, meId }: { room: Room | null; taskId: string; meId: string }) {
  const { peers } = useCollabRoom(room);
  return room ? <CollabFieldLock peers={notMe(peers, room, meId)} field={`${taskId}:ts-notes`} /> : null;
}

const commentField = (taskId: string) => `${taskId}:Write a comment`;

/**
 * Tells the others while I write a comment on this task: `typed` with each change of the box, `stop` when I leave it. Being in the
 * box is not writing, so nothing is said until there are words, and it is taken back when I pause, post or clear them.
 */
export function useSayWriting(room: Talk | null, taskId: string): { typed: (text: string) => void; stop: () => void } {
  const said = useRef<{ at: number; timer: number } | null>(null);
  const talk = useMemo(() => {
    const quiet = () => { if (said.current) window.clearTimeout(said.current.timer); said.current = null; };
    const stop = () => { if (!said.current) return; quiet(); room?.setPresence({ editing: null }); };
    return { quiet, stop, typed: (text: string) => {
      if (!text.trim()) { stop(); return; }
      const before = said.current;
      if (before) window.clearTimeout(before.timer);
      const again = !before || Date.now() - before.at >= WRITING_AGAIN_MS;
      if (again) room?.setPresence({ editing: commentField(taskId), selection: [taskId] });
      said.current = { at: again ? Date.now() : before.at, timer: window.setTimeout(stop, WRITING_STOPS_MS) };
    } };
  }, [room, taskId]);
  // The sheet takes back what it said when it closes; only the timer is ours to end.
  useEffect(() => talk.quiet, [talk]);
  return talk;
}

/**
 * "Asha is writing a comment", under the box. The line has its place for as long as somebody else has the task open, so the words
 * come and go without moving anything. It is read with the box (`id`), not announced each time someone pauses.
 */
export function CommentWriters({ room, taskId, meId, id }: { room: Room | null; taskId: string; meId: string; id: string }) {
  const [names, setNames] = useState("");
  const [company, setCompany] = useState(false);
  useEffect(() => {
    setNames(""); setCompany(false);
    if (!room) return;
    const heard = new Map<string, { peer: CollabPeer; until: number }>();
    let timer = 0;
    const read = () => {
      window.clearTimeout(timer);
      const now = Date.now();
      const others = notMe(room.presence(), room, meId);
      const writing = others.filter((p) => p.editing === commentField(taskId));
      for (const session of [...heard.keys()]) if (!writing.some((p) => p.session === session)) heard.delete(session);
      // A new heartbeat is a new object; the same one again only says that somebody else moved.
      for (const peer of writing) if (heard.get(peer.session)?.peer !== peer) heard.set(peer.session, { peer, until: now + WRITING_LOST_MS });
      const live = [...heard.values()].filter((h) => h.until > now);
      setNames(live.length ? writingWords(people(live.map((h) => h.peer)).map((p) => p.name)) : "");
      setCompany(others.some((p) => p.selection?.includes(taskId)));
      if (live.length) timer = window.setTimeout(read, Math.min(...live.map((h) => h.until)) - now);
    };
    read();
    const off = room.subscribe("presence", read);
    return () => { off(); window.clearTimeout(timer); };
  }, [room, taskId, meId]);
  return names || company ? <p id={id} class="cm-writing muted">{names}</p> : null;
}
