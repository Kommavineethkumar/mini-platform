// Lightweight room/channel hooks kept out of the lazy side-panel chunks so App can track unread counts,
// open thread badges, and room lifecycles without eagerly bundling ChatPanel, FeedbackPanel, or WorkshopPanel.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { CollabRoom, ConversationHandle, MessageSendReceipt, MiniCollab, MiniMessages } from "@mini/sdk";
import { userAddress, type Address, type ChatMessage, type CollabScope, type Conversation } from "@mini/types";
import { mergeOlder, oldestSeq, olderPage } from "@mini/sdk/conversations";
import { isChatReadOnly, openCanvasChannel, upsert } from "./chat";
import type { CanvasRoom } from "./collab";
import { FEEDBACK_ROOM, validNote, type Note } from "./feedback";
import { besideBoard } from "./teamBoards";
import { WORKSHOP_ROOM, validEntry, type WorkshopEntry } from "./workshop";

type Peer = { id: string; name: string };
type Refusals = Awaited<ReturnType<NonNullable<ConversationHandle["refusals"]>>>;
const explain = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface CanvasChat {
  identity: string;
  status: "off" | "loading" | "ready" | "outside" | "error";
  error: string | null;
  conversation: Conversation | null;
  canWrite: boolean;
  items: ChatMessage[];
  /** clientId → why the portal refused that send. */
  failed: Record<string, string>;
  refusals: Refusals;
  dismissRefusal(clientId: string): Promise<boolean>;
  names: Partial<Record<Address, string>>;
  me: Address | null;
  unread: number;
  send(body: string, attemptId?: string): Promise<"confirmed" | "read_only" | undefined>;
  readSendReceipt(attemptId: string, conversation: string, author: Address): Promise<MessageSendReceipt | undefined>;
  markRead(): void;
  retryHistory?: () => void;
  /** Reads further back until what is held goes back to this moment, for an answer to something asked then. A few pages at the most. */
  reach?(at: number): void;
}
/** How far back an answer is looked for: enough for weeks of a busy chat, and an end to the reading. */
const REACH_PAGES = 8;

export function useCanvasChat(api: MiniMessages | undefined, scope: CollabScope | undefined, room: string, peers: readonly Peer[], online = true): CanvasChat {
  const [status, setStatus] = useState<CanvasChat["status"]>("off");
  const [error, setError] = useState<string | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const [items, setItems] = useState<ChatMessage[]>([]);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [refusals, setRefusals] = useState<Refusals>([]);
  const [readSeq, setReadSeq] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const identity = JSON.stringify([scope?.key, scope?.self?.id, scope?.role, room]);
  const account = scope?.account, org = scope?.orgId;
  const scopedApi = useMemo(() => api && account ? api.at({ account, org }) : undefined, [api, account, org]);
  const session = useMemo(() => ({
    handle: null as ConversationHandle | null, asked: new Set<string>(), marking: new Set<number>(), refusalRead: 0,
    reached: Infinity, reaching: false,
    retryHistory: undefined as (() => void) | undefined,
  }), [scopedApi, identity, attempt]);
  const active = useRef(session);
  active.current = session;
  const [loaded, setLoaded] = useState<typeof session>();
  const me = scope?.self ? userAddress(scope.self.id) : null;
  const team = !!api && !!scope && scope.kind !== "personal";

  useEffect(() => {
    if (!team || !scopedApi || !scope || !me) return;
    let live = true;
    const current = () => live && active.current === session;
    setLoaded(session); setStatus("loading"); setError(null); setItems([]); setFailed({}); setRefusals([]); setConversation(null);
    setCanWrite(false); setReadSeq(0);
    const offs: (() => void)[] = [];
    void (async () => {
      try {
        const ch = await openCanvasChannel(scopedApi, scope, room, me);
        if (!current()) return;
        if (!ch?.conversation) { setStatus("outside"); return; }
        if (!ch.conversation.mine.some(reader => reader.address === me)) {
          throw new Error("Chat is not available for this Canvas profile.");
        }
        const h = scopedApi.open(ch.conversation.id);
        const ownRoom = (m: ChatMessage) => m.conversation === h.id && (!m.pending || m.from === me);
        session.handle = h;
        const refreshRefusals = async (newRefusal?: string) => {
          if (!h.refusals) return;
          const generation = ++session.refusalRead;
          try {
            const rows = await h.refusals(me);
            if (!current() || generation !== session.refusalRead) return;
            const own = rows.filter(row => row.conversation === h.id && row.from === me);
            setRefusals(own);
            if (newRefusal && own.some(row => row.clientId === newRefusal)) setCanWrite(false);
          } catch { /* History remains usable if private receipt storage is unavailable. */ }
        };
        offs.push(h.subscribe("message", (m) => {
          if (current() && ownRoom(m)) setItems((l) => upsert(l, m));
        }));
        offs.push(h.subscribe("error", (f) => {
          if (!current()) return;
          setFailed((x) => ({ ...x, [f.clientId]: f.error.message }));
          if (isChatReadOnly(f.error)) void refreshRefusals(f.clientId);
        }));
        const readHistory = async () => {
          try {
            const history = await h.history();
            if (!current()) return;
            setItems((l) => history.filter(ownRoom).reduce(upsert, l));
            setConversation(ch.conversation);
            setCanWrite(ch.canWrite);
            setReadSeq(ch.conversation.mine.find((x) => x.address === me)?.readSeq ?? 0);
            setStatus("ready");
            void refreshRefusals();
          } catch (e) {
            if (!current()) return;
            // This conversation is already joined. Retry only its read, not the channel open.
            const retry = () => {
              if (!current() || session.retryHistory !== retry) return;
              session.retryHistory = undefined;
              setError(null); setStatus("loading");
              void readHistory();
            };
            session.retryHistory = retry;
            setError(explain(e)); setStatus("error");
          }
        };
        await readHistory();
      } catch (e) { if (current()) { setError(explain(e)); setStatus("error"); } }
    })();
    return () => {
      live = false; for (const off of offs) off(); session.handle?.close(); session.handle = null;
    };
  }, [session, team]);
  useEffect(() => { if (online && status === "error") setAttempt((n) => n + 1); }, [online]);

  const names = useMemo(() => {
    const n: Partial<Record<Address, string>> = { ...(conversation?.names ?? {}) };
    for (const p of peers) { const a = userAddress(p.id); if (a) n[a] ??= p.name; }
    if (me && scope?.self) n[me] = scope.self.name;
    return n;
  }, [conversation, peers, me]);
  // Someone wrote who joined after the channel was read: ask the portal what to call them, once.
  useEffect(() => {
    if (!scopedApi || !conversation || !me || loaded !== session || status !== "ready") return;
    const h = session.handle;
    if (!h) return;
    const unknown = items.find((m) => m.from && !m.notice && !names[m.from] && !session.asked.has(m.from));
    if (!unknown?.from) return;
    session.asked.add(unknown.from);
    scopedApi.get(h.id).then((c) => {
      if (active.current === session && session.handle === h && c.id === h.id && c.mine.some(reader => reader.address === me)) setConversation(c);
    }, () => {});
  }, [items, names, session, loaded, status]);

  if (!team || loaded !== session) return {
    identity, status: team ? "loading" : "off", error: null, conversation: null, canWrite: false,
    items: [], failed: {}, refusals: [], names: {}, me, unread: 0, async send() { return undefined; }, async readSendReceipt() { return undefined; }, async dismissRefusal() { return false; }, markRead() {},
  };
  const latest = items.reduce((s, m) => (m.pending ? s : Math.max(s, m.seq)), 0);
  const unread = items.filter((m) => !m.pending && m.seq > readSeq && m.from !== me).length;
  return {
    identity, status, error, conversation, canWrite, items, failed,
    ...(status === "error" && session.retryHistory ? { retryHistory: session.retryHistory } : {}),
    refusals: refusals.filter(row => !items.some(m => !m.pending && m.clientId === row.clientId)), names, me, unread,
    async dismissRefusal(clientId) {
      const h = session.handle;
      const current = () => active.current === session && session.handle === h;
      if (!h?.dismissRefusal || !me || !current() || status !== "ready" || !refusals.some(row => row.clientId === clientId)) return false;
      const ok = await h.dismissRefusal(me, clientId);
      if (ok && current()) {
        session.refusalRead++;
        setRefusals(rows => rows.filter(row => row.clientId !== clientId));
        setItems(rows => rows.filter(row => !row.pending || row.clientId !== clientId));
      }
      return ok;
    },
    async readSendReceipt(attemptId, conversation, author) {
      const h = session.handle;
      const current = () => active.current === session && session.handle === h;
      if (!h?.sendReceipt || h.id !== conversation || !me || author !== me || !current() || status !== "ready") return;
      const receipt = await h.sendReceipt(attemptId, me);
      return current() ? receipt : undefined;
    },
    async send(body, attemptId) {
      const h = session.handle;
      const current = () => active.current === session && session.handle === h;
      if (!h || !me || !current() || status !== "ready" || !canWrite) return;
      try {
        const m = await h.send({ body, from: me, attemptId, ...(h.refusals ? { retainOnReadOnly: true } : {}) });
        if (current() && m.conversation === h.id) setItems((l) => upsert(l, m));
        if (attemptId && !m.pending && m.clientId === attemptId && m.from === me && m.conversation === h.id) return "confirmed";
      } catch (e) {
        const refused = isChatReadOnly(e);
        if (current()) {
          setError(explain(e));
          if (refused) setCanWrite(false);
        }
        // A promise that already returned a queued/uncertain send never reaches this branch on a later refusal.
        if (refused) return "read_only";
      }
    },
    reach(at) {
      const h = session.handle, from = () => Math.min(...items.map((m) => (m.pending ? Infinity : m.at)));
      if (!h || active.current !== session || status !== "ready" || session.reaching || at >= session.reached || from() <= at) return;
      session.reaching = true;
      void (async () => {
        let list: readonly ChatMessage[] = items, more = true;
        for (let n = 0; n < REACH_PAGES && more; n++) {
          const oldest = oldestSeq(list), page = olderPage(oldest);
          if (!page || Math.min(...list.map((m) => (m.pending ? Infinity : m.at))) <= at) break;
          const got = await h.history(page.since, page.limit), next = mergeOlder(list, got, oldest);
          if (active.current !== session) return;
          ({ list, more } = next);
          setItems((l) => next.list.reduce(upsert, l));
        }
        session.reached = Math.min(session.reached, at);
      })().catch(() => { /* asked again with the next look */ }).finally(() => { session.reaching = false; });
    },
    markRead() {
      const h = session.handle;
      if (!h || !me || active.current !== session || status !== "ready" || latest <= readSeq || session.marking.has(latest)) return;
      session.marking.add(latest);
      void h.markRead({ seq: latest, as: me }).then(() => {
        if (active.current === session && session.handle === h) setReadSeq(seq => Math.max(seq, latest));
      }, () => { /* Keep unread until another open or visibility change can mark it again. */ })
        .finally(() => session.marking.delete(latest));
    },
  };
}

export type FeedbackRoom = CollabRoom<Note, never>;

export interface FeedbackRoomView {
  room: FeedbackRoom | null;
  error: string | null;
  retry: (() => void) | undefined;
}

export function useFeedbackRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null): FeedbackRoomView {
  const [attempt, setAttempt] = useState(0);
  const request = useMemo(() => ({ retrying: false }), [collab, canvas, attempt]);
  const active = useRef(request);
  active.current = request;
  const [result, setResult] = useState<{ request: typeof request; room: FeedbackRoom | null; error: string | null }>();
  const shown = result?.request === request ? result : undefined;
  useEffect(() => {
    if (!collab || !canvas) return;
    let live = true, opened: FeedbackRoom | null = null;
    const current = () => live && active.current === request;
    collab.room<Note, never>(besideBoard(FEEDBACK_ROOM, canvas.name), { validate: validNote, presenceMs: 0, notifySetConfirmation: true }).then(
      (r) => { if (current()) { opened = r; setResult({ request, room: r, error: null }); } else r.close(); },
      (e) => { if (current()) setResult({ request, room: null, error: `Comments could not be opened: ${explain(e)}` }); },
    );
    return () => { live = false; opened?.close(); };
  }, [collab, canvas, request]);
  const retry = shown?.error ? () => {
    if (active.current !== request || request.retrying) return;
    request.retrying = true;
    setAttempt(n => n + 1);
  } : undefined;
  return { room: shown?.room ?? null, error: shown?.error ?? null, retry };
}

export type WorkshopRoom = CollabRoom<WorkshopEntry, never>;

export interface WorkshopRoomView {
  room: WorkshopRoom | null;
  error: string | null;
  retry: (() => void) | undefined;
}

export function useWorkshopRoom(collab: MiniCollab | undefined, canvas: CanvasRoom | null): WorkshopRoomView {
  const [attempt, setAttempt] = useState(0);
  const source = useMemo(() => collab && canvas && canvas.scope.kind !== "personal"
    ? { collab, canvas, scope: canvas.scope, retrying: false } : null, [collab, canvas, attempt]);
  const active = useRef(source);
  active.current = source;
  const [result, setResult] = useState<{ source: NonNullable<typeof source>; room: WorkshopRoom | null; error: string | null }>();
  const current = () => {
    if (!source || active.current !== source || source.canvas.status === "closed" || source.canvas.status === "access-removed") return false;
    const scope = source.collab.scope();
    return scope.key === source.scope.key && scope.self?.id === source.scope.self?.id && scope.role === source.scope.role;
  };
  useEffect(() => {
    if (!source || !current()) return;
    let live = true, opened: WorkshopRoom | null = null;
    source.collab.room<WorkshopEntry, never>(besideBoard(WORKSHOP_ROOM, source.canvas.name), { validate: validEntry, presenceMs: 0, notifySetConfirmation: true }).then(
      (r) => { if (live && current()) { opened = r; setResult({ source, room: r, error: null }); } else r.close(); },
      (e) => { if (live && current()) setResult({ source, room: null, error: `The workshop could not be opened: ${explain(e)}` }); },
    );
    return () => { live = false; opened?.close(); };
  }, [source]);
  const shown = result?.source === source ? result : undefined;
  const retry = source && shown?.error ? () => {
    if (!current() || source.retrying) return;
    source.retrying = true;
    setAttempt(n => n + 1);
  } : undefined;
  return { room: shown?.room ?? null, error: shown?.error ?? null, retry };
}
