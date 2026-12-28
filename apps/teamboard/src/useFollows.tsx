// Following a task (follows.ts) on the board: the room that keeps who follows what, the message to the followers, and the small
// pieces of screen: the button in an open task, the bell on a card and the "Following" filter.
import { createContext } from "preact";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Chip, Icon } from "@mini/kit";
import { mini, type CollabRoom, type ConversationHandle, type MiniMessages } from "@mini/sdk";
import { userAddress } from "@mini/types";
import { bare } from "./core";
import type { Board, Ctx, Person, Task } from "./core";
import { FOLLOW_ROOM, NO_FOLLOWS, followKey, followNotices, followOf, followProblem, followWords, followsByTask, type FollowNotice, type FollowsByTask, type Heard } from "./follows";
import { listNames } from "./mentionPick";
import { useTidyWork } from "./useTidyWork";
import "./follows.css";

type Room = CollabRoom<unknown, unknown>;
const NOBODY: ReadonlyMap<string, string> = new Map();
/** `mini.messages`, when this Mini has it: an older one does not, and then nobody could be told. */
const messagesApi = (): MiniMessages | undefined => (mini as { messages?: MiniMessages }).messages;
/** The tasks this person follows, for the cards. */
export const FollowBy = createContext<ReadonlyMap<string, string>>(NOBODY);

export interface Follows {
  by: FollowsByTask;
  /** What this person follows on this board. */
  mine: ReadonlyMap<string, string>;
  /** The same while the filter is on, else null. */
  only: ReadonlyMap<string, string> | null;
  /** This person can follow here: a team board whose follower list they can write to. */
  can: boolean;
  /** The follower list is open and can be written to. */
  open: boolean;
  toggleOnly: () => void;
  clear: () => void;
  follow: (task: string, on: boolean) => void;
  /** Something this person changed is saved: its followers are told, and whoever asked for it with a request form (`asker`) once it is finished. */
  hear: (h: Heard, asker?: string) => void;
  /** Somebody of this board who can be told of a task. One who has left it hears nothing. */
  reaches: (person: string) => boolean;
  /** A task is gone, and so is who followed it. */
  forget: (task: string) => void;
}

export function useFollows({ on, ctx, meId, tasks, people, board, isGone, canWrite }: {
  /** A team board that has loaded. */
  on: boolean; ctx: Ctx; meId: string; tasks: readonly Task[]; people: readonly Person[]; board: Board | undefined;
  isGone: (task: string) => Promise<boolean>; canWrite: boolean;
}): Follows {
  const [by, setBy] = useState<FollowsByTask>(NO_FOLLOWS);
  const [writable, setWritable] = useState(false);
  const [picked, setPicked] = useState(false);
  const here = useRef<Room | null>(null);
  const live = useRef({ by, board, people, meId }); live.current = { by, board, people, meId };
  useEffect(() => {
    const collab = mini.collab;
    if (!on || !collab) return;
    let turn = 0, offs: (() => void)[] = [];
    const show = () => { const room = here.current; setBy(room ? followsByTask(room.entries()) : NO_FOLLOWS); setWritable(!!room && !room.readOnly); };
    const leave = () => { for (const off of offs) off(); offs = []; here.current?.close(); here.current = null; };
    const open = async () => {
      const mine = ++turn;
      try {
        const room = await collab.room(FOLLOW_ROOM, { presenceMs: 0, validate: followProblem }), { scope } = room;
        // Opened for another place than the board on screen: neither read nor written.
        if (mine !== turn || scope.kind === "personal" || bare(scope.workspaceId) !== bare(ctx.workspace) || bare(scope.projectId ?? "") !== bare(ctx.project ?? "")) { room.close(); return; }
        here.current = room;
        offs = (["change", "access", "status", "replaced"] as const).map((e) => room.subscribe(e, show));
        show();
      } catch { /* the board works without its followers */ }
    };
    const off = collab.onScope(() => { leave(); show(); void open(); });
    void open();
    return () => { turn++; off(); leave(); show(); };
  }, [on, ctx.account, ctx.workspace, ctx.project]);

  // One after another, so that two changes to a task arrive in the order they were made.
  const sending = useRef<Promise<void>>(Promise.resolve()), handles = useRef(new Map<string, ConversationHandle>()), gone = useRef(false);
  /** What to say when a message that waits for a connection is refused in the end, by its `clientId`: one channel carries the messages of many changes. */
  const waiting = useRef(new Map<string, string>());
  useEffect(() => {
    gone.current = false;
    return () => { gone.current = true; void sending.current.then(() => { for (const h of handles.current.values()) h.close(); handles.current.clear(); }); };
  }, []);
  const hear = useCallback((h: Heard, asker?: string) => {
    const room = here.current, now = live.current, messages = messagesApi(), from = userAddress(now.meId), follows = now.by.get(h.task.id) ?? [];
    if (!room || !messages || !from || !(follows.length || "asker" in h || asker) || !now.board || h.task.boardId !== now.board.id) return;
    const { scope } = room, notices = followNotices(h, { board: now.board, follows, people: now.people, meId: now.meId, scope, asker });
    if (!notices.length || !scope.account) return;
    const api = messages.at({ account: scope.account, org: scope.orgId });
    const where = scope.projectId ? { kind: "project" as const, id: bare(scope.projectId) } : { kind: "workspace" as const, id: bare(scope.workspaceId) };
    const missed = (text: string) => { if (!gone.current) mini.ui.toast(text); };
    const send = async (notice: FollowNotice) => {
      const words = "asker" in h ? `${listNames(notice.people.map((p) => p.name))} could not be told about “${h.task.title}”.` : missedWords(notice);
      try {
        const { id } = await api.create({ kind: "channel", title: notice.channel, scope: where, members: [], open: true, from });
        let to = handles.current.get(id);
        if (!to) {
          to = api.open(id);
          handles.current.set(id, to);
          // One that waited for a connection and was refused in the end.
          to.subscribe("error", (e) => { const text = waiting.current.get(e.clientId); waiting.current.delete(e.clientId); if (text) missed(text); });
        }
        const sent = await to.send({ body: notice.body, from });
        if ("pending" in sent && sent.pending) waiting.current.set(sent.clientId, words);
      } catch { missed(words); }
    };
    for (const notice of notices) sending.current = sending.current.then(() => send(notice));
  }, []);

  const reaches = (person: string): boolean => writable && !!messagesApi() && !!userAddress(person) && person !== meId && people.some((p) => p.id === person);

  const follow = useCallback((task: string, follows: boolean) => {
    const room = here.current, person = live.current.meId, entry = followOf(task, person, Date.now());
    if (!room || !entry) return;
    void (follows ? room.update(followKey(task, person), entry) : room.remove(followKey(task, person))).catch((e: unknown) => {
      mini.ui.toastError((e as { collabCode?: unknown } | null)?.collabCode === "collab_too_large" ? "This board keeps no more followers. Stop following a task first."
        : follows ? "This task could not be followed. Check your connection and try again." : "You still follow this task. Check your connection and try again.");
    });
  }, []);
  const forget = useCallback((task: string) => {
    const room = here.current, ids = room && !room.readOnly ? (live.current.by.get(task) ?? []).map((f) => followKey(task, f.person)) : [];
    if (room && ids.length) void room.batch(ids.map((id) => ({ op: "del" as const, id }))).catch(() => {});
  }, []);
  useTidyWork({ on: canWrite && writable, tasks, isGone, forget, read: () => { const room = here.current; return room && { links: live.current.by, same: () => here.current === room }; } });

  // The same map while it holds the same tasks, so that a refresh of the board redraws no card for it.
  const ids = tasks.flatMap((t) => (by.get(t.id)?.some((f) => f.person === meId) ? [t.id] : [])).sort().join("\n");
  const mine = useMemo(() => (ids ? new Map(ids.split("\n").map((id) => [id, "You follow this"] as const)) : NOBODY), [ids]);
  return {
    by, mine, only: picked && mine.size ? mine : null, can: writable && !!meId && !!messagesApi(), open: writable,
    toggleOnly: () => setPicked((v) => !(v && mine.size)), clear: () => setPicked(false), follow, hear, reaches, forget,
  };
}

const missedWords = (n: FollowNotice): string =>
  n.asker ? `Saved, but ${listNames(n.people.map((p) => p.name))}, who asked for this, could not be told.` : `Saved, but ${listNames(n.people.map((p) => p.name))}, who ${n.people.length > 1 ? "follow" : "follows"} this task, could not be told.`;

/** In an open task's line of facts: Follow or Following, and who else does. Nothing for someone who cannot follow and sees nobody who does. */
export function FollowTask({ follows, taskId, people, meId }: { follows: Follows; taskId: string; people: readonly Person[]; meId: string }) {
  const list = follows.by.get(taskId) ?? [], on = follows.mine.has(taskId), words = followWords(list, people, meId);
  const others = list.some((f) => f.person !== meId) ? words : "";
  if (!follows.can && !words) return null;
  return (
    <span class="follow">
      {follows.can && <Button size="sm" kind="ghost" icon="bell" pressed={on} label={on ? "Following this task" : "Follow this task"}
        title={on ? "You are told when it moves, is finished, changes hands or date, or gets a comment" : "Be told when it moves, is finished, changes hands or date, or gets a comment"} onClick={() => follows.follow(taskId, !on)}>{on ? "Following" : "Follow"}</Button>}
      {(others || !follows.can) && <span class="follow-who" title={words}>{words}</span>}
    </span>
  );
}

export function FollowMark({ taskId }: { taskId: string }) {
  const words = useContext(FollowBy).get(taskId);
  return words ? <span class="follow-mark" title={words}><Icon name="bell" size={12} /><span class="sr-only">{words}</span></span> : null;
}

/** The chip among the quick filters, only while this person follows something here. */
export function FollowChip({ follows, tasks, pending }: { follows: Follows; tasks: readonly Task[]; pending: boolean }) {
  if (!follows.mine.size) return null;
  const count = tasks.reduce((n, t) => n + (follows.mine.has(t.id) ? 1 : 0), 0);
  return <Chip pressed={!!follows.only} title="Tasks you follow" count={pending || !count ? undefined : count} onClick={follows.toggleOnly}>Following</Chip>;
}
