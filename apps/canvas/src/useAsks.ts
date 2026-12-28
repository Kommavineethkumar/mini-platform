// Asking a teammate to look (asks.ts), wired to the board: the people who can be asked, writing the ask into its thread, telling
// the person, and the way from their notice back to the thread.
//
// Telling goes through the board's own chat, as a mention there does: the Portal puts one row in that person's inbox. It is sent
// only after the comments room has the thread, so nobody is called to a question that is not there, and under an id the thread
// keeps (`ask.note`), so its line in the chat opens the thread and the Portal never tells anyone twice of one ask. A notice that
// did not go is said on the thread, with a button to send it.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { CollabConflictError, isCollabPermissionError } from "@mini/sdk";
import type { CollabScope } from "@mini/types";
import { askable, askedIn, askState, forMe, mayAskAgain, noticeOf, readMembers, type Askable, type AskPerson } from "./asks";
import { botLabel, type BoardBot } from "./boardBots";
import { bareId, channelScope } from "./chat";
import { EARLIER_MAX, type Ask, type Author, type ReplyId, type Thread, type ThreadId, type ThreadView } from "./feedback";
import type { ShapeId } from "./model";
import type { CanvasChat, FeedbackRoom } from "./panelHooks";
import type { PortalRequest } from "./workshopIo";

/** How long the list of people may take before it counts as failed. */
const PEOPLE_MS = 15_000;
/** The chat's page and the asker's clock may differ by this much before a missing notice counts as not sent. */
const CLOCK_MS = 5 * 60_000;

export type Told = "sending" | "queued" | "not" | null;
export interface Asks {
  me: string;
  /** Null until they were asked for; `load` asks, or asks again after a failure. */
  people: readonly Askable[] | "loading" | "failed" | null;
  load(): void;
  /** Whom this text asks, among the people here. */
  find(text: string): { who: Askable; others: Askable[] } | null;
  /** Asking needs the connection: the ask and its notice go now or not at all. */
  online: boolean;
  /** The board's chat can carry the notice. */
  canTell: boolean;
  /** The ask a comment starts, and word that a comment or a reply with one is on its way to the room. */
  start(who: Askable, after?: ReplyId): Ask;
  thread(id: ThreadId): void;
  reply(id: ReplyId, thread: ThreadId, who: Askable): void;
  onIt(v: ThreadView): Promise<void>;
  /** For the one who asked: what became of the notice, when it is not simply there. */
  told(v: ThreadView): Told;
  tell(v: ThreadView): Promise<void>;
  /**
   * Asks the one a thread waits for once more, in this person's name, with a new notice. "told": they have it. "not": the thread says so,
   * and the notice did not go. "changed": it was answered, closed or asked again meanwhile, and nobody was told.
   */
  again(id: ThreadId): Promise<"told" | "not" | "changed" | "offline">;
  /** The threads that wait for me. */
  mine: ReadonlySet<ThreadId>;
  /** What a line of the chat opens, when it told someone of a thread. */
  opener(clientId: string | undefined): (() => void) | null;
  /** Bring a thread into view, its frame beside it. */
  open(id: ThreadId, reply?: boolean): void;
  /** The thread to show, for the panel to go to once. `reply`: with its answer box open. */
  shown: { thread: ThreadId; n: number; reply?: boolean } | null;
  problem: string | null;
}

const uuid = (): string => crypto.randomUUID();
const confirmed = (e: { seq: number; pending?: true } | undefined): boolean => !!e && !e.pending && Number.isSafeInteger(e.seq) && e.seq > 0;
const refusal = (e: unknown, what: string): string => (isCollabPermissionError(e) ? `Your access to this board is view only, so ${what}.` : `Mini could not reach the board, so ${what}. Try again.`);
const wait = (ms: number): Promise<never> => new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ms));

export function useAsks(o: {
  room: FeedbackRoom | null; scope: CollabScope | undefined; views: readonly ThreadView[];
  me: Author; chat: CanvasChat; request: PortalRequest | undefined; bots: readonly BoardBot[];
  frameName(id: ShapeId): string;
  /** The name of the board, when it is not the first one of its place. */
  board?: string | undefined;
  /** Bring this frame into view (null: it is gone) with Comments beside it. */
  go(frame: ShapeId | null): void;
  /** The message of the notice this view was opened from, if any. */
  arrival: { message: string; n: number } | null;
}): Asks | null {
  const { room, scope, chat, me } = o, where = scope && channelScope(scope), on = !!room && !!where && !!o.request;
  const [list, setList] = useState<{ key: string; people: AskPerson[] | "loading" | "failed" } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [shown, setShown] = useState<Asks["shown"]>(null);
  const [, repaint] = useState(0);
  const live = useRef(o);
  live.current = o;
  const key = scope ? `${scope.key}|${me.id}` : "", here = useRef(key);
  here.current = key;
  /** What this window sends and has sent, by the notice's id. */
  const notices = useRef(new Map<string, "sending" | "told" | "not">());
  const coming = useRef(new Map<string, { thread: ThreadId; who: Askable } | null>());
  const due = useRef(new Set<ThreadId>());
  useEffect(() => { coming.current.clear(); due.current.clear(); setProblem(null); setShown(null); }, [room]);

  const load = () => {
    if (!where || !o.request || (list?.key === key && list.people !== "failed")) return;
    setList({ key, people: "loading" });
    const put = (people: AskPerson[] | "failed") => { if (here.current === key) setList({ key, people }); };
    const { request } = o, org = scope?.orgId ? encodeURIComponent(bareId(scope.orgId)) : "";
    // Without the list of guests nobody is left out of it: the Portal still decides what they may write.
    const guests = org ? request<unknown>("GET", `/orgs/${org}/members?role=guest`).catch(() => null) : null;
    Promise.race([Promise.all([request<unknown>("GET", `/${where.kind}s/${encodeURIComponent(where.id)}/members`), guests]), wait(PEOPLE_MS)]).then(([r, only]) => put(readMembers(r, me.id, only) ?? "failed"), () => put("failed"));
  };
  const got = list?.key === key ? list.people : null;
  const bots = o.bots.map(botLabel), botKey = bots.join("\n");
  const people = useMemo(() => (Array.isArray(got) ? askable(got, bots) : got), [got, botKey]);
  const mine = useMemo(() => forMe(o.views, me.id), [o.views, me.id]);
  const chatReady = chat.status === "ready" && chat.canWrite, online = room?.status === "live";

  const begin = (who: Askable, after?: ReplyId): Ask => ({
    to: { id: who.person.id, name: who.person.name }, by: { id: me.id, name: me.name.slice(0, 120) }, at: Date.now(), note: uuid(), ...(after ? { after } : {}),
  });
  /** Changes a thread's ask against the thread as it is now; anything else that changed meanwhile stays. */
  const write = async (id: ThreadId, change: (now: Thread) => Ask | null): Promise<Thread | null> => {
    for (let tries = 0; ; tries++) {
      const cur = room?.get(id);
      if (!room || !cur || cur.value.kind !== "thread" || cur.value.resolved) return null;
      const ask = change(cur.value);
      if (!ask) return null;
      try {
        const saved = await room.update(id, { ...cur.value, ask }, { ifSeq: cur.seq });
        return confirmed(saved) ? (saved.value as Thread) : null;
      } catch (e) {
        if (!(e instanceof CollabConflictError) || tries > 2) throw e;
      }
    }
  };
  const settle = (note: string, is: "sending" | "told" | "not") => { notices.current.set(note, is); repaint((n) => n + 1); };
  /** Sends the notice of a thread's ask, once per id: a second press or a second window finds it under way. */
  const send = async (id: ThreadId, thread: Thread, words: string) => {
    const { chat: line, scope: at, frameName } = live.current, ask = thread.ask;
    if (!ask || ask.by.id !== me.id || notices.current.get(ask.note) === "sending" || notices.current.get(ask.note) === "told") return;
    const label = people && Array.isArray(people) ? people.find((p) => p.person.id === ask.to.id)?.label : undefined;
    const body = noticeOf({ to: ask.to, label: label ?? ask.to.name, board: live.current.board ?? at?.label.project ?? at?.label.workspace ?? "team", frame: frameName(thread.frame), text: words });
    if (!body) { settle(ask.note, "not"); return; }
    settle(ask.note, "sending");
    const out = await line.send(body, ask.note).catch(() => undefined);
    due.current.delete(id);
    settle(ask.note, out === "confirmed" ? "told" : "not");
  };
  const wordsOf = (id: ThreadId, ask: Ask): string => {
    const v = live.current.views.find((x) => x.id === id);
    const at = v && ask.after ? v.replies.findIndex((r) => r.id === ask.after) : -1;
    // A reply's ask points at that reply; a comment's, at none.
    return v ? (at >= 0 ? v.replies[at]?.value.text : undefined) ?? v.value.text : "";
  };

  // The room has what was sent: a reply's ask goes on its thread now, and whoever is asked is told.
  useEffect(() => {
    if (!room) return;
    for (const [id, reply] of [...coming.current]) {
      if (!confirmed(room.get(id))) continue;
      coming.current.delete(id);
      if (!reply) { due.current.add(id as ThreadId); continue; }
      const ask = begin(reply.who, id as ReplyId);
      write(reply.thread, () => ask).then((saved) => {
        if (saved) { due.current.add(reply.thread); repaint((n) => n + 1); }
        else setProblem(`Your reply was posted, but ${reply.who.person.name} was not asked: this thread was closed meanwhile.`);
      }, (e) => setProblem(refusal(e, `your reply was posted but ${reply.who.person.name} was not asked`)));
    }
    if (!chatReady) return;
    for (const id of due.current) {
      const e = room.get(id);
      if (e?.value.kind !== "thread" || !e.value.ask || !confirmed(e)) continue;
      due.current.delete(id);
      void send(id, e.value, wordsOf(id, e.value.ask));
    }
  });

  // An answer from the inbox is a line of the chat, which may be further back than what was read of it when the board opened.
  const since = Math.min(...o.views.filter((v) => { const s = askState(v); return s === "waiting" || s === "on"; }).map((v) => v.value.ask?.at ?? Infinity));
  useEffect(() => { if (chat.status === "ready" && Number.isFinite(since)) chat.reach?.(since); }, [chat.status, since]);

  const open = (id: ThreadId, reply?: boolean) => {
    const v = live.current.views.find((x) => x.id === id);
    if (!v) return;
    live.current.go(v.orphan ? null : v.value.frame);
    setShown((s) => ({ thread: id, n: (s?.n ?? 0) + 1, ...(reply ? { reply } : {}) }));
  };
  const byNote = useMemo(() => new Map(o.views.flatMap((v) => (v.value.ask ? [...(v.value.ask.earlier ?? []), v.value.ask.note].map((n) => [n, v.id] as const) : []))), [o.views]);
  // Opened from the notice in the inbox: once the chat has that line and the board its thread, go straight to the thread.
  const arrived = useRef(0);
  useEffect(() => {
    const a = o.arrival;
    if (!a || arrived.current === a.n || chat.status !== "ready") return;
    const line = chat.items.find((m) => !m.pending && m.id === a.message), id = line?.clientId && byNote.get(line.clientId);
    if (!id) return;
    arrived.current = a.n;
    open(id);
  }, [o.arrival, chat.status, chat.items, byNote]);

  const asks: Asks = {
    me: me.id, people, load, online, canTell: chatReady, mine, shown, problem, open,
    find: (text) => (Array.isArray(people) ? askedIn(text, people, bots) : null),
    start: begin,
    thread(id) { setProblem(null); coming.current.set(id, null); },
    reply(id, thread, who) { setProblem(null); coming.current.set(id, { thread, who }); },
    async onIt(v) {
      setProblem(null);
      try {
        // Asked again, or somebody else asked, since this was drawn: then this press says nothing.
        const saved = await write(v.id, (now) => (now.ask && now.ask.note === v.value.ask?.note && now.ask.to.id === me.id ? { ...now.ask, on: now.ask.on ?? Date.now() } : null));
        if (!saved) setProblem("This thread changed meanwhile. Look at it again.");
      } catch (e) { setProblem(refusal(e, "nobody was told that you are on it")); }
    },
    told(v) {
      const a = v.value.ask;
      if (!a || a.by.id !== me.id || askState(v) !== "waiting" || v.pending) return null;
      const line = chat.items.find((m) => m.clientId === a.note);
      if (line) return line.pending ? (chat.failed[a.note] ? "not" : "queued") : null;
      const is = notices.current.get(a.note);
      if (is) return is === "told" ? null : is;
      if (due.current.has(v.id)) return chat.status === "loading" ? "sending" : "not";
      // Not in what the chat has read so far says nothing, unless that goes back to before they were asked.
      const read = chat.items.filter((m) => !m.pending);
      return chat.status === "ready" && (read.some((m) => !m.pending && m.seq === 1) || !read.length || read.some((m) => m.at < a.at - CLOCK_MS)) ? "not" : null;
    },
    async tell(v) {
      const a = v.value.ask, id = v.id;
      if (!a || !chatReady || notices.current.get(a.note) === "sending") return;
      setProblem(null);
      settle(a.note, "sending");
      try {
        const receipt = chat.conversation && chat.me ? await chat.readSendReceipt(a.note, chat.conversation.id, chat.me) : undefined;
        if (receipt) { settle(a.note, "told"); return; }
        // An id is sent once: a new try is a new id, which the thread has to know first.
        // They hear of it only now, so a working day until it may be asked again starts now too.
        const note = uuid(), saved = await write(id, (now) => (now.ask?.note === a.note ? { ...now.ask, at: Date.now(), note } : null));
        settle(a.note, "not");
        if (saved) await send(id, saved, wordsOf(id, saved.ask ?? a));
        else setProblem("This thread changed meanwhile. Look at it again.");
      } catch (e) { settle(a.note, "not"); setProblem(refusal(e, `${a.to.name} was not told`)); }
    },
    async again(id) {
      const v = live.current.views.find((x) => x.id === id), a = v?.value.ask, state = v && askState(v);
      if (!v || !a || a.to.id === me.id || v.pending || (state !== "waiting" && state !== "on") || !mayAskAgain(a, Date.now())) return "changed";
      if (!chatReady || room?.status !== "live") return "offline";
      const note = uuid();
      let saved: Thread | null;
      try {
        // Under the notice the person saw it with: a teammate who asked again first has given it another.
        saved = await write(id, (now) => (now.ask?.note === a.note ? { to: a.to, by: { id: me.id, name: me.name.slice(0, 120) }, at: Date.now(), note, earlier: [...(a.earlier ?? []), a.note].slice(-EARLIER_MAX), ...(a.after ? { after: a.after } : {}) } : null));
      } catch (e) { if (isCollabPermissionError(e)) return "changed"; return "offline"; }
      if (!saved) return "changed";
      await send(id, saved, wordsOf(id, saved.ask ?? a));
      return notices.current.get(note) === "told" ? "told" : "not";
    },
    opener(clientId) { const id = clientId && byNote.get(clientId); return id ? () => open(id) : null; },
  };
  return on ? asks : null;
}
