// Inbox: the channels, direct messages and mail the person is in, next to the task board (docs/design/collaboration-framework.md).
// The same screen as the Portal's Messages, over `mini.messages`, for both kinds of workspace: a team's (the org's people and
// bots) and a personal one (the person and their own bots, who mail and message each other). All the pure logic lives in
// `@mini/sdk/conversations`; this file is the screen: list, thread, composer, new conversation, members. Not carried over:
// the Portal's "Open shared artifact" preview.
import { Component, type ComponentChildren, type RefObject } from "preact";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import type { ConversationHandle } from "@mini/sdk";
import { AutoChunkSentinel, Avatar, Badge, Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, Segmented, Sheet, Spinner, TextArea, inShell, useListMotion } from "@mini/kit";
import { addressParts, botAddress, noticeText, userAddress, type Address, type ChatMessage, type Conversation, type ConversationKind, type MailItem, type Message } from "@mini/types";
import {
  KIND_LABEL, PAGE, addressLabel, byRecent, canWrite, conversationTitle, encodeMentions, filterConversations, lastLine, latestSeq,
  mentionPeople, mentionQuery, mergeOlder, oldestSeq, olderPage, readSeqOf, resolveRecipient, rowKey, segments, suggest,
  unreadOf, upsert, whoText, type KindFilter, type Names, type Person,
} from "@mini/sdk/conversations";
import { bare, explain as explainPortal, inOrganisation } from "./core";
import type { Ctx } from "./core";
import { apiFor, viewClient } from "./api";
import { loadBots } from "./bots";
import { ConversationMark, MailHistoryTime, Words, exactMailTime, when } from "./inboxParts";
import { INBOX_LAB, boardLab } from "./labs";
import { backWords, placeOf, type Aside } from "./aside";
import { isTyping, stepIndex } from "./keys";
import { useAsides } from "./useAsides";
import { useHeldSend } from "./useHeldSend";
import { RECENT, answerBody, lineKey, standingOf, type Line, type Standing, type Turn } from "./brief";
import { AttentionTabs, BriefItems, Days, Facts, HeldStrip, KindMenu, LaterButton, MailMark, NothingWaits, TurnChip, WaitingFirst, lastWords, shortWhen, turnWords, useBriefThread, type Attention, type ChipKind, type Waiting } from "./InboxBrief";

type MessagesIdentity = Awaited<ReturnType<typeof mini.messages.me>>;
type InboxRow = MailItem & { acknowledgedRead?: number };

// Who a channel is shared with, in words; organisation-wide channels say nothing extra.
const SCOPE_WORDS = { workspace: "Everyone in the workspace", project: "Project members" } as const;

const sameInboxConversation = (a: Conversation, b: Conversation) =>
  a.id === b.id && a.org === b.org && a.kind === b.kind &&
  a.scope.kind === b.scope.kind && a.scope.id === b.scope.id &&
  (a.scope.kind !== "project" || (b.scope.kind === "project" && a.scope.workspaceId === b.scope.workspaceId));

/** Words for a failure; a missing grant says which one, since Messages needs a capability the board's others do not. */
const say = (e: unknown): string => {
  const code = (e as { code?: string } | null)?.code;
  if (code === "capability_not_granted" || code === "capability_not_declared") return "This app is not allowed to use your messages. Update or reinstall it from the Library and allow Team messages when it asks, then try again.";
  return explainPortal(e);
};
const NARROW = 720;
/** Conversations whose last line is fetched for the list (channels and DMs; mail comes with it). */
const PREVIEWS = 30;

/** Match the saved message for members already named in this Inbox. Keep other excerpt text as supplied. */
function mailPreview(text: string, members: readonly Address[], localNames: ReadonlyMap<Address, string>): string {
  if (!text.includes("@{")) return text;
  return segments(text).map(part => {
    if (!("mention" in part)) return part.text;
    const name = members.includes(part.mention) ? localNames.get(part.mention) : undefined;
    return name ? `@${name}` : `@{${part.mention}}`;
  }).join("");
}

/** Width of an element, kept current with a ResizeObserver (0 until measured): the view can open in a narrow pane. */
function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [w, setW] = useState(0);
  const obs = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    obs.current?.disconnect();
    obs.current = null;
    if (!el) return;
    setW(el.getBoundingClientRect().width);
    if (typeof ResizeObserver === "undefined") return;
    obs.current = new ResizeObserver((entries) => { const e = entries[0]; if (e) setW(Math.round(e.contentRect.width)); });
    obs.current.observe(el);
  }, []);
  useEffect(() => () => obs.current?.disconnect(), []);
  return [ref, w];
}

/** Labs: conversations as briefs (InboxBrief.tsx), followed live. */
function useBriefLab(): boolean {
  const read = (settings: unknown) => boardLab(settings, INBOX_LAB);
  const [on, setOn] = useState(() => { try { return read(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setOn(read(s))), []);
  return on;
}

// ---------------------------------------------------------------- who is who

interface Directory { people: Person[]; outside: boolean; admin: boolean; orgName: string }

/**
 * People to mention, message and mail. A team workspace: the people of this board's workspace and the org's bots, and whether
 * the org exchanges mail outside it (the same read the Portal makes). A personal one: the person's own bots, and no outside.
 */
function useDirectory(ctx: Ctx, id: MessagesIdentity): Directory {
  const [dir, setDir] = useState<Directory>({ people: [], outside: false, admin: id.personal, orgName: id.personal ? "this workspace" : "your organisation" });
  useEffect(() => {
    let live = true;
    const team = !id.personal && inOrganisation(ctx);
    const out: Directory = { people: [], outside: false, admin: id.personal, orgName: id.personal ? "this workspace" : "your organisation" };
    const set = () => { if (live) setDir({ ...out, people: [...out.people] }); };
    const add = (p: Person) => { if (!out.people.some((x) => x.address === p.address)) out.people.push(p); };
    if (!team) {
      void loadBots().then((bots) => {
        for (const b of bots) { const a = botAddress(id.self.id, b.id); if (a) add({ address: a, name: b.title }); }
        set();
      });
      return () => { live = false; };
    }
    const api = apiFor(ctx);
    void Promise.all([
      api.board().then((b) => {
        for (const p of b.people) { const a = userAddress(p.id); if (a) add({ address: a, name: p.name || p.email, email: p.email || undefined }); }
        out.admin = b.people.some((p) => p.id === id.self.id && (p.role === "admin" || p.role === "owner"));
      }, () => {}),
      api.botMembers().then((bots) => { for (const b of bots) add({ address: b.address, name: b.name }); }, () => {}),
      // mail reaches other portals only when the org exchanges it outside (the Portal's own check; a portal without it says no)
      viewClient(ctx.account ?? "").request<{ portal?: { enabled?: boolean }; policy?: { enabled?: boolean; allow?: unknown } }>("GET", `/orgs/${encodeURIComponent(bare(id.org))}/federation`)
        .then((f) => { out.outside = !!f?.portal?.enabled && !!f.policy?.enabled && Array.isArray(f.policy.allow) && f.policy.allow.length > 0; }, () => {}),
    ]).then(set);
    return () => { live = false; };
  }, [ctx.account, ctx.org, ctx.workspace, id.personal, id.self.id, id.org]);
  return dir;
}

// ---------------------------------------------------------------- the screen

export function Inbox({ ctx }: { ctx: Ctx }) {
  // Retire the old identity before rendering anything under a new requested scope.
  return <ScopedInbox key={JSON.stringify([ctx.account, ctx.org, ctx.workspace, ctx.project])} ctx={ctx} />;
}

function ScopedInbox({ ctx }: { ctx: Ctx }) {
  const [id, setId] = useState<MessagesIdentity | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setError("");
    mini.messages.me().then((i) => { if (!live) return; if (userAddress(i.self.id)) setId(i); else setError("Mini sent an identity this app cannot read."); }, (e) => { if (live) setError(say(e)); });
    return () => { live = false; };
  }, [attempt, ctx.account, ctx.org, ctx.workspace]);
  useEffect(() => { try { mini.ui?.setTitle?.("Inbox", "Board"); } catch { /* not hosted */ } }, []);

  const me = id ? userAddress(id.self.id) : null;
  if (!id || !me) {
    return (
      <div class="tb mini-root center compact">
        {error
          ? <Empty icon="mail" title="Inbox is not available" sub={error} action={<Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>} />
          : <p class="tb-in-note"><Spinner /> Loading your inbox</p>}
      </div>
    );
  }
  return <InboxBody key={JSON.stringify([id.account, id.org, me])} ctx={ctx} id={id} me={me} />;
}

type ThreadDraft = { draft: string; subject: string; picked: Person[] };
const emptyThreadDraft: ThreadDraft = { draft: "", subject: "", picked: [] };

/** Local to this mounted, verified Inbox. Never persisted or shared across accounts. */
function threadDrafts(paint: () => void) {
  const drafts = new Map<string, ThreadDraft>();
  const sending = new Set<string>();
  let live = true;
  const get = (cid: string) => drafts.get(cid) ?? emptyThreadDraft;
  const replace = (cid: string, next: ThreadDraft) => {
    if (!live) return;
    drafts.set(cid, next);
    paint();
  };
  return {
    get, replace,
    unsentIds: () => new Set([...drafts].filter(([cid, draft]) =>
      !sending.has(cid) && (draft.draft.trim() || draft.subject.trim())).map(([cid]) => cid)),
    isSending: (cid: string) => sending.has(cid),
    begin: (cid: string, reviewed: ThreadDraft) => {
      if (!live || sending.has(cid) || get(cid) !== reviewed) return false;
      sending.add(cid);
      paint();
      return true;
    },
    finish: (cid: string, reviewed: ThreadDraft, sent: boolean) => {
      if (!live) return;
      sending.delete(cid);
      if (sent && get(cid) === reviewed) drafts.delete(cid);
      paint();
    },
    forget: (cid: string) => { if (live && drafts.delete(cid)) paint(); },
    close: () => { live = false; drafts.clear(); sending.clear(); },
  };
}
type Drafts = ReturnType<typeof threadDrafts>;

type InboxRowsProps = { list: RefObject<HTMLUListElement>; ids: readonly string[]; children: ComponentChildren };
type FocusedInboxRow = { row: HTMLButtonElement; id: string; visible: boolean };
type InboxListPosition = { id: string; revision: number; ids: readonly string[]; top: number };

class InboxRows extends Component<InboxRowsProps> {
  private get rows() { return this.props.list; }

  getSnapshotBeforeUpdate(previous: Readonly<InboxRowsProps>): FocusedInboxRow | null {
    const list = this.rows.current;
    const doc = list?.ownerDocument;
    const row = doc?.activeElement;
    if (!list || !doc?.hasFocus() || !(row instanceof HTMLButtonElement) || !list.contains(row)) return null;
    const id = row.dataset.conversation;
    const { ids } = this.props;
    if (!id || !previous.ids.includes(id) || ids.length !== previous.ids.length || !ids.some((next, i) => next !== previous.ids[i])) return null;
    const old = new Set(previous.ids);
    if (ids.some(next => !old.delete(next))) return null;
    const bounds = row.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    return { row, id, visible: bounds.bottom > viewport.top && bounds.top < viewport.bottom };
  }

  componentDidUpdate(_previous: Readonly<InboxRowsProps>, _state: unknown, focused: FocusedInboxRow | null) {
    // Preact can move the same keyed DOM button, which blurs it even though it survives.
    const list = this.rows.current;
    const doc = list?.ownerDocument;
    if (focused && list && doc?.hasFocus() && doc.activeElement === doc.body &&
        focused.row.isConnected && list.contains(focused.row) && focused.row.dataset.conversation === focused.id) {
      const bounds = focused.row.getBoundingClientRect();
      const viewport = list.getBoundingClientRect();
      const movedOutside = bounds.bottom <= viewport.top || bounds.top >= viewport.bottom;
      // Keep a previously visible keyboard target visible. Don't undo deliberate scrolling away.
      focused.row.focus({ preventScroll: !(focused.visible && movedOutside) });
    }
  }

  render() {
    return <ul ref={this.rows} class="tb-in-rows">{this.props.children}</ul>;
  }
}

function InboxBody({ ctx, id, me }: { ctx: Ctx; id: MessagesIdentity; me: Address }) {
  const [draftRevision, paintDrafts] = useState(0);
  const [drafts] = useState(() => threadDrafts(() => paintDrafts(n => n + 1)));
  useLayoutEffect(() => () => drafts.close(), [drafts]);
  const msgs = mini.messages;
  const brief = useBriefLab();
  const dir = useDirectory(ctx, id);
  const localNames = useMemo(() => {
    const scoped = new Map(dir.people.map(person => [person.address, person.name]));
    scoped.set(me, id.self.name || "You");
    return scoped;
  }, [dir.people, me, id.self.name]);

  const [convs, setConvs] = useState<InboxRow[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<{ source: "conversations" | "mail-previews"; message: string } | null>(null);
  const [extraNames, setExtraNames] = useState<Names>({});
  const names = useMemo(() => {
    const n: Names = { ...extraNames };
    for (const p of dir.people) n[p.address] ??= p.name;
    n[me] = id.self.name || "You";
    return n;
  }, [dir.people, extraNames, me, id.self.name]);
  const learn = useCallback((more: Names | undefined) => { if (more && Object.keys(more).length) setExtraNames((n) => ({ ...n, ...more })); }, []);

  const listRead = useRef(0);
  useLayoutEffect(() => () => { listRead.current++; }, [msgs]);
  const load = useCallback(async () => {
    const ticket = ++listRead.current;
    try {
      const [list, mail] = await Promise.all([msgs.conversations(), msgs.mail.inbox().then(
        rows => ({ rows, error: "" }),
        e => ({ rows: null, error: `Could not load mail previews: ${say(e)}` }),
      )]);
      if (listRead.current !== ticket) return;
      setConvs(previous => {
        const last = new Map((mail.rows ?? previous).filter(c => c.kind === "mail").map(c => [c.id, c.last]));
        const alreadyShown = new Map(previous.map(c => [c.id, c]));
        return list.map(c => {
          const preview = (c as MailItem).last ?? last.get(c.id);
          const prior = alreadyShown.get(c.id);
          const held = prior && sameInboxConversation(prior, c) ? prior : undefined;
          const acknowledgedRead = c.members.includes(me) && c.mine.filter(reader => reader.address === me).length === 1
            ? held?.acknowledgedRead : undefined;
          // Use the returned rows and members, but do not roll back a newer live message for that same conversation.
          if (held && held.head > c.head) {
            const mine = c.mine.map(reader => {
              const known = held.mine.find(other => other.address === reader.address);
              if (!known) return reader;
              if (known.readSeq >= reader.readSeq) return known;
              return { ...reader, unread: Math.max(0, known.unread - (reader.readSeq - known.readSeq)) };
            });
            const newest = [held.last, preview].find(item => item?.seq === held.head);
            return { ...c, acknowledgedRead, head: held.head, lastAt: held.lastAt, mine, unread: Math.max(0, ...mine.map(row => row.unread)), last: newest };
          }
          // A delayed list can report an older cursor without an older message head.
          const through = acknowledgedRead !== undefined && held?.head === c.head ? Math.min(acknowledgedRead, c.head) : undefined;
          const mine = through !== undefined && through > readSeqOf(c, me)
            ? c.mine.map(reader => reader.address === me ? { ...reader, readSeq: through, unread: c.head - through } : reader)
            : c.mine;
          // A mailbox response or cached excerpt can lag the conversation's confirmed head.
          return { ...c, acknowledgedRead, mine, unread: mine === c.mine ? c.unread : Math.max(0, ...mine.map(row => row.unread)),
            last: preview?.seq === c.head ? preview : undefined };
        }).sort(byRecent);
      });
      setState("ready");
      setError(mail.error ? { source: "mail-previews", message: mail.error } : null);
    } catch (e) {
      if (listRead.current !== ticket) return;
      setError({ source: "conversations", message: say(e) }); setState((x) => (x === "ready" ? x : "error"));
    }
  }, [msgs, me]);
  useEffect(() => { setState("loading"); void load(); }, [load]);
  const refreshRetry = useRef(false);
  const [retryingRefresh, setRetryingRefresh] = useState(false);
  const retryRefresh = async () => {
    if (refreshRetry.current) return;
    refreshRetry.current = true;
    setRetryingRefresh(true);
    try { await load(); }
    finally { refreshRetry.current = false; setRetryingRefresh(false); }
  };


  // The last line of each channel and DM, fetched again only when its head moves.
  const [previews, setPreviews] = useState<Record<string, Message | undefined>>({});
  // Labs: the last few messages of each, for whose turn it is. Kept beside the last line and fetched with it.
  const [recents, setRecents] = useState<Record<string, Message[]>>({});
  const previewScope = useMemo(() => ({ open: true, heads: new Map<string, number>(), fetched: new Map<string, number>() }), [msgs]);
  const fetched = previewScope.fetched;
  // Turned on while the Inbox is open: what is known of each last line is not enough, so it is read again.
  useLayoutEffect(() => { if (brief) fetched.clear(); }, [brief, fetched]);
  useLayoutEffect(() => {
    previewScope.open = true;
    return () => { previewScope.open = false; };
  }, [previewScope]);
  useLayoutEffect(() => { previewScope.heads = new Map(convs.map(c => [c.id, c.head])); }, [convs, previewScope]);
  useEffect(() => {
    let live = true;
    // A mail's own excerpt is cut short and one message is not enough to say whose turn it is, so Labs reads a few.
    const few = brief ? RECENT : 1;
    const todo = convs.filter((c) => (brief || c.kind !== "mail") && c.head > 0 && fetched.get(c.id) !== c.head).slice(0, PREVIEWS);
    void (async () => {
      for (let i = 0; i < todo.length && live; i += 4) {
        const replies = await Promise.all(todo.slice(i, i + 4).map(async (c) => {
          fetched.set(c.id, c.head);
          const h = msgs.open(c.id);
          try {
            const page = (await h.history(Math.max(0, c.head - few), few)).filter((m): m is Message => !m.pending);
            return { c, page, latest: page.at(-1) };
          } catch {
            if (fetched.get(c.id) === c.head) fetched.delete(c.id);
          } finally { h.close(); }
        }));
        // A refresh may end this loop while unchanged previews are still in flight.
        // Validate the heads after the slowest reply, just before publishing the batch.
        if (!previewScope.open) return;
        const batch: Record<string, Message> = {};
        const pages: Record<string, Message[]> = {};
        for (const reply of replies) {
          if (!reply) continue;
          const { c, latest } = reply;
          if (fetched.get(c.id) !== c.head) continue;
          if (previewScope.heads.get(c.id) !== c.head || latest?.seq !== c.head) { fetched.delete(c.id); continue; }
          batch[c.id] = latest;
          pages[c.id] = reply.page;
        }
        if (Object.keys(batch).length) { setPreviews((p) => ({ ...p, ...batch })); if (brief) setRecents((p) => ({ ...p, ...pages })); }
      }
    })();
    return () => { live = false; };
  }, [convs, msgs, previewScope, fetched, brief]);

  const [openId, setOpenId] = useState<string | null>(null);
  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  const convsRef = useRef(convs);
  convsRef.current = convs;
  const navigation = useMemo(() => ({ open: true, revision: 0 }), [msgs]);
  useLayoutEffect(() => {
    navigation.open = true;
    return () => { navigation.open = false; };
  }, [navigation]);
  /** Labs: the question pressed on the way in, so the conversation opens at it and not at its end. */
  const landing = useRef<{ id: string; message: string; line?: { start: number } }>();
  const chooseConversation = (id: string | null) => { if (landing.current?.id !== id) landing.current = undefined; navigation.revision++; openIdRef.current = id; setOpenId(id); };

  // Live: a message anywhere in the org moves its conversation up and recounts what is unread.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => { if (timer) clearTimeout(timer); timer = setTimeout(() => { timer = null; void load(); }, 400); };
    const ours = (e: Record<string, unknown>) => (!e.account || e.account === id.account) && (typeof e.orgId !== "string" || !e.orgId || bare(e.orgId) === bare(id.org));
    const offs: (() => void)[] = [];
    try {
      offs.push(mini.on("portal.message.created", (e) => {
        if (!ours(e)) return;
        const d = (e.data ?? {}) as { conversation?: string; seq?: number; message?: Message };
        const cid = d.conversation;
        const m = d.message;
        const seq = m?.seq ?? (Number(d.seq) || 0);
        const known = convsRef.current.find((c) => c.id === cid);
        if (m && cid && seq <= Math.max(known?.head ?? 0, fetched.get(cid) ?? 0)) return;
        setConvs((list) => {
          const at = list.findIndex((c) => c.id === cid);
          const c = list[at];
          if (!c) return list;
          const head = Math.max(c.head, seq);
          const mine = m
            ? c.mine.map((x) => {
              if (x.address !== me) return x;
              if (m.from === me) return { ...x, readSeq: Math.max(x.readSeq, head), unread: 0 };
              return { ...x, unread: x.unread + Math.max(0, head - Math.max(c.head, x.readSeq)) };
            })
            : c.mine;
          const next = { ...c, head, mine, lastAt: m?.at ?? Date.now(), ...(c.kind === "mail" && m && !m.notice ? { last: { id: m.id, seq: m.seq, from: m.from, at: m.at, preview: m.body.slice(0, 140), subject: m.subject ?? c.last?.subject } } : {}) };
          return [next, ...list.filter((_, i) => i !== at)].sort(byRecent);
        });
        if (m && cid) { fetched.set(cid, m.seq); setPreviews((p) => ({ ...p, [cid]: m })); setRecents((p) => (p[cid] ? { ...p, [cid]: [...p[cid].filter((x) => x.seq < m.seq), m].slice(-RECENT) } : p)); }
        // Only trigger a full HTTP list+inbox refetch when the conversation is new or lacked an inline payload.
        if (!known || !m) soon();
      }));
      offs.push(mini.on("portal.resync", (e) => { if (ours(e)) soon(); }));
    } catch { /* no host events: the list refreshes when it is opened again */ }
    return () => { if (timer) clearTimeout(timer); for (const off of offs) off(); };
  }, [id.account, id.org, load, fetched, me]);

  // Sends that waited offline go out again when the view comes back.
  useEffect(() => {
    const off = mini.on("visibility", (v) => { if (v) { void msgs.flush().catch(() => {}); void load(); } });
    return off;
  }, [msgs, load]);

  const readReturn = useRef<{ conversation: Conversation; seq: number; row: HTMLButtonElement; list: HTMLElement; revision: number }>();
  const unreadMode = useRef(false);
  const markedRead = useCallback((conversation: Conversation, seq: number) => {
    if (!navigation.open) return;
    const list = listRef.current;
    const doc = list?.ownerDocument;
    const row = doc?.activeElement;
    if (unreadMode.current && list && row instanceof HTMLButtonElement && list.contains(row) &&
        row.dataset.conversation === conversation.id && row.hasAttribute("data-unread") &&
        doc?.hasFocus() && row.matches(":focus-visible")) {
      readReturn.current = { conversation, seq, row, list, revision: navigation.revision };
    }
    setConvs(list => list.map(c => {
      if (!sameInboxConversation(c, conversation) || !c.members.includes(me) ||
          c.mine.filter(reader => reader.address === me).length !== 1) return c;
      return { ...c, acknowledgedRead: Math.max(c.acknowledgedRead ?? 0, seq), mine: c.mine.map(reader => {
        if (reader.address !== me) return reader;
        const readSeq = Math.max(reader.readSeq, seq);
        return { ...reader, readSeq, unread: Math.max(0, c.head - readSeq) };
      }) };
    }));
  }, [me, navigation]);

  const [kind, setKind] = useState<KindFilter>("all");
  const [q, setQ] = useState("");
  const [attention, setAttention] = useState<Attention>("all");
  useEffect(() => { if (!brief) setAttention(a => (a === "yours" || a === "theirs" ? "all" : a)); }, [brief]);
  const unreadOnly = attention === "unread";
  unreadMode.current = unreadOnly;
  const draftsOnly = attention === "drafts";
  const toggleAttention = (next: "unread" | "drafts") => setAttention(current => current === next ? "all" : next);
  const draftRows = useMemo(() => {
    // The list gets exact IDs only. Neither message text nor mail subjects become list previews or search data.
    if (!draftRevision || state !== "ready" || error?.source === "conversations") return new Set<string>();
    const ids = drafts.unsentIds();
    return new Set(convs.filter(c => ids.has(c.id) && canWrite(c, me)).map(c => c.id));
  }, [drafts, draftRevision, convs, state, error?.source, me]);
  // Labs: whose turn each conversation is on. One whose last messages are not here yet says nothing.
  const standings = useMemo(() => {
    const out = new Map<string, Standing>();
    if (brief) for (const c of convs) {
      const recent = recents[c.id];
      if (recent?.at(-1)?.seq === c.head) out.set(c.id, standingOf(c, recent, me, names));
    }
    return out;
  }, [brief, convs, recents, me, names]);
  // Labs: what was put aside, for later or as done. It is out of every tab but its own until its day comes or someone writes.
  const asides = useAsides(brief, `${id.account}/${id.org}/${me}`, ctx.workspace, () => mini.ui.toast("This device could not keep that. It lasts only until the Inbox closes."));
  const { inside, away, due } = useMemo(() => {
    const inside: InboxRow[] = [], away = new Map<string, Aside>(), due = new Set<string>();
    for (const c of convs) {
      const aside = asides.all.get(c.id), place = placeOf(aside, c.head, recents[c.id], me, asides.now);
      if (aside && place === "away") { away.set(c.id, aside); continue; }
      if (place === "due") due.add(c.id);
      inside.push(c);
    }
    // One whose day has come is as new as that moment.
    const at = (c: InboxRow) => (due.has(c.id) ? Math.max(c.lastAt, asides.all.get(c.id)?.until ?? 0) : c.lastAt);
    if (due.size) inside.sort((a, b) => at(b) - at(a));
    return { inside, away, due };
  }, [convs, recents, asides.all, asides.now, me]);
  const [place, setPlace] = useState<"in" | "later" | "done">("in");
  useEffect(() => { if (!brief) setPlace("in"); }, [brief]);
  const laterCount = [...away.values()].filter(a => a.how === "later").length;
  const waiting = useMemo<Waiting[]>(() => inside.flatMap(c => {
    const ask = standings.get(c.id)?.ask;
    return ask ? [{ c, title: conversationTitle(c, names, me), ask }] : [];
  }), [inside, standings, names, me]);
  // Unread uses the same current person's count as the row badge, not the unread totals of their bots.
  const shown = useMemo(() => {
    const matching = place !== "in" ? convs.filter(c => away.get(c.id)?.how === place)
      : draftsOnly ? convs.filter(c => draftRows.has(c.id))
      : unreadOnly ? inside.filter(c => unreadOf(c, me) > 0)
      : attention === "yours" || attention === "theirs" ? inside.filter(c => standings.get(c.id)?.turn === attention)
      // A search looks everywhere, so nothing put aside is ever lost.
      : q.trim() ? convs : inside;
    return filterConversations(matching, kind, q, names, me);
  }, [convs, kind, q, names, me, unreadOnly, draftsOnly, draftRows, attention, standings, place, inside, away]);
  const counts: Record<Attention, number> = { all: inside.length, yours: waiting.length, theirs: inside.filter(c => standings.get(c.id)?.turn === "theirs").length,
    unread: brief ? inside.filter(c => unreadOf(c, me) > 0).length : 0, drafts: draftRows.size };
  const shownIds = useMemo(() => shown.map(c => c.id), [shown]);
  const rowsRef = useRef<HTMLUListElement>(null);
  // Reading the last unread message takes a conversation out of Unread; sending one takes it to the top.
  useListMotion(rowsRef, shownIds, { view: JSON.stringify([kind, attention, q.trim(), ...(place === "in" ? [] : [place])]) });
  const [creating, setCreating] = useState<ConversationKind | null>(null);
  const [rootRef, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < NARROW;
  const open = convs.find((c) => c.id === openId);
  const listRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    const origin = readReturn.current;
    readReturn.current = undefined;
    if (!origin || !unreadOnly || creating || !navigation.open || navigation.revision !== origin.revision ||
        origin.row.isConnected || listRef.current !== origin.list) return;
    const doc = origin.list.ownerDocument;
    const search = searchRef.current;
    const confirmed = convs.find(row => sameInboxConversation(row, origin.conversation));
    // The confirmed read removed this exact keyboard target from Unread; don't open another message or steal newer focus.
    if (confirmed?.acknowledgedRead === origin.seq && unreadOf(confirmed, me) === 0 &&
        search?.isConnected && origin.list.contains(search) && doc.hasFocus() && doc.activeElement === doc.body) {
      search.focus({ preventScroll: true });
    }
  }, [convs, unreadOnly, creating, navigation, me]);
  const filtersActive = attention !== "all" || place !== "in" || kind !== "all" || !!q.trim();
  const canClearFilters = !error && filtersActive && convs.length > 0;
  const filterEmpty = draftsOnly
    ? (kind !== "all" || q.trim() ? "No local drafts match these filters." : "No drafts in this open Inbox.")
    : unreadOnly
    ? (kind !== "all" || q.trim() ? "No unread items in the loaded conversations matching these filters." : "No unread in the loaded conversations.")
    : place === "later" ? "Nothing here comes back later."
    : place === "done" ? "Nothing here is done."
    : away.size && !filtersActive ? "Nothing left here."
    : attention === "yours" ? "Nothing waits for your reply here."
    : attention === "theirs" ? "You are not waiting for anyone here."
    : "Nothing matches.";
  const toggleDrafts = (event: MouseEvent) => {
    const search = searchRef.current;
    const doc = search?.ownerDocument;
    // With no local draft rows, turning this mode off removes its button.
    if (draftsOnly && !draftRows.size && event.detail === 0 && search?.isConnected &&
        doc?.activeElement === event.currentTarget && doc.hasFocus()) search.focus();
    toggleAttention("drafts");
  };
  const clearFilters = (event: MouseEvent) => {
    const field = searchRef.current;
    if (field && event.detail === 0 && field.ownerDocument.activeElement === event.currentTarget && field.ownerDocument.hasFocus()) field.focus();
    setQ("");
    setKind("all");
    setAttention("all");
    setPlace("in");
  };
  const listPosition = useRef<InboxListPosition>();
  const forwardFocus = useRef<{ id: string; revision: number; origin: HTMLButtonElement; root: HTMLElement }>();
  const openFromRow = (cid: string, event: MouseEvent) => {
    const origin = event.currentTarget;
    const root = origin instanceof HTMLButtonElement ? origin.closest<HTMLElement>(".tb-in") : null;
    const scroller = narrow && root && origin instanceof HTMLButtonElement ? origin.closest<HTMLElement>(".tb-in-rows") : null;
    listPosition.current = scroller && scroller.scrollTop > 0
      ? { id: cid, revision: navigation.revision + 1, ids: shownIds, top: scroller.scrollTop }
      : undefined;
    forwardFocus.current = narrow && event.detail === 0 && origin instanceof HTMLButtonElement && root
      && origin.ownerDocument.hasFocus() && origin.ownerDocument.activeElement === origin
      ? { id: cid, revision: navigation.revision + 1, origin, root }
      : undefined;
    chooseConversation(cid);
  };
  useLayoutEffect(() => {
    const request = forwardFocus.current;
    forwardFocus.current = undefined;
    if (!narrow) listPosition.current = undefined;
    if (!request || !narrow || request.id !== openId || creating || !navigation.open
      || request.revision !== navigation.revision || request.origin.isConnected || !request.root.isConnected) return;
    // The narrow list disappeared. Hand focus to the exact new thread, not its composer.
    const doc = request.root.ownerDocument;
    if (doc.hasFocus() && doc.activeElement === doc.body) {
      request.root.querySelector<HTMLElement>(".tb-in-thread > .tb-in-log")?.focus({ preventScroll: true });
    }
  }, [navigation, narrow, openId, creating]);

  const openQuestion = (cid: string, event: MouseEvent) => {
    const ask = standings.get(cid)?.ask;
    landing.current = ask ? { id: cid, message: ask.message, line: ask.line } : undefined;
    openFromRow(cid, event);
  };
  // Labs: puts one aside and goes back to what is left, with the way back for a few seconds.
  const [undone, setUndone] = useState<{ id: string; words: string; was: Aside | null }>();
  useEffect(() => {
    if (!undone) return;
    const t = setTimeout(() => setUndone(undefined), 8_000);
    return () => clearTimeout(t);
  }, [undone]);
  const putAside = (c: InboxRow, how: "done" | "later", until?: number) => {
    const aside: Aside = { how, seq: c.head, at: Date.now(), ...(until === undefined ? {} : { until }) };
    const title = conversationTitle(c, names, me);
    setUndone({ id: c.id, was: asides.all.get(c.id) ?? null, words: how === "done" ? `Done: ${title}` : `${backWords(aside, Date.now())}: ${title}` });
    asides.put(c.id, aside);
    // The keyboard goes on to the row that takes its place, so a list is cleared key by key.
    const at = shownIds.indexOf(c.id);
    onward.current = shownIds[at + 1] ?? shownIds[at - 1];
    if (openIdRef.current === c.id) chooseConversation(null);
  };
  const onward = useRef<string>();
  useLayoutEffect(() => {
    const to = onward.current, doc = listRef.current?.ownerDocument;
    onward.current = undefined;
    if (to && doc?.hasFocus() && (doc.activeElement === doc.body || !doc.activeElement?.isConnected)) rowAt(to)?.focus({ preventScroll: false });
  }, [shownIds, openId]);
  const rowAt = (cid: string) => [...(listRef.current?.querySelectorAll<HTMLButtonElement>("button[data-conversation]") ?? [])].find(b => b.dataset.conversation === cid);
  // Labs: single keys, each doing what a button on screen does. They stay out of fields, menus and dialogs.
  const onKey = useRef<(e: KeyboardEvent) => void>();
  onKey.current = (e) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.isComposing || e.repeat && e.key !== "j" && e.key !== "k") return;
    const at = e.target as HTMLElement | null;
    if (isTyping(at) || creating || document.querySelector('[role="menu"], [role="dialog"]')) return;
    const root = document.querySelector<HTMLElement>(".tb-in[data-brief]");
    const focused = at?.closest<HTMLElement>("button[data-conversation]")?.dataset.conversation;
    const press = (selector: string) => { const b = root?.querySelector<HTMLButtonElement>(selector); b?.click(); return !!b; };
    const done = () => {
      const c = convs.find(x => x.id === (focused ?? openId));
      if (!c || away.get(c.id)?.how === "done") return false;
      putAside(c, "done");
      return true;
    };
    const step = (dir: 1 | -1) => {
      const next = shownIds[stepIndex(shownIds.length, shownIds.indexOf(focused ?? openId ?? ""), dir)];
      const row = next && rowAt(next);
      if (row) row.focus();
      return !!row;
    };
    const reply = () => { const box = root?.querySelector<HTMLTextAreaElement>(".tb-in-input textarea"); box?.focus(); return !!box; };
    const did = e.key === "j" ? step(1) : e.key === "k" ? step(-1) : e.key === "e" ? done() : e.key === "l" ? press(".tb-br-later button")
      : e.key === "r" ? reply() : e.key === "z" ? press(".tb-br-held button") || press(".tb-br-undo button") : false;
    if (did) e.preventDefault();
  };
  useEffect(() => {
    if (!brief) return;
    const press = (e: KeyboardEvent) => onKey.current?.(e);
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [brief]);
  const putBack = (c: InboxRow) => { setUndone(undefined); asides.put(c.id, null); };
  const undoAside = () => { if (undone) { asides.put(undone.id, undone.was); setUndone(undefined); } };

  const backReturn = useRef<{ id: string; revision: number; keyboard: boolean; position?: InboxListPosition }>();
  const backToList = (cid: string, keyboard: boolean) => {
    if (!navigation.open || openIdRef.current !== cid) return;
    const remembered = listPosition.current;
    listPosition.current = undefined;
    const position = remembered?.id === cid && remembered.revision === navigation.revision ? remembered : undefined;
    backReturn.current = keyboard || position ? { id: cid, revision: navigation.revision + 1, keyboard, position } : undefined;
    chooseConversation(null);
  };
  useLayoutEffect(() => {
    const request = backReturn.current;
    backReturn.current = undefined;
    const list = listRef.current;
    if (!request || !narrow || openId || creating || !navigation.open || request.revision !== navigation.revision || !list) return;
    const document = list.ownerDocument;
    const active = document.activeElement;
    if (active?.isConnected && active !== document.body) return;
    const { position } = request;
    // The narrow list is a new element. Restore only an explicit return to the same ordered rows in this Inbox.
    if (position && document.hasFocus() && shownIds.length === position.ids.length &&
        shownIds.every((id, index) => id === position.ids[index])) {
      const scroller = list.querySelector<HTMLElement>(".tb-in-rows");
      if (scroller) scroller.scrollTop = position.top;
    }
    if (!request.keyboard) return;
    const row = [...list.querySelectorAll<HTMLButtonElement>("button[data-conversation]")]
      .find(button => button.dataset.conversation === request.id);
    (row ?? list.querySelector<HTMLInputElement>('input[type="search"]'))?.focus();
  }, [navigation, narrow, openId, creating, shownIds]);

  const opened = (c: Conversation, navigate = true) => {
    if (!navigation.open) return;
    learn(c.names);
    setConvs((list) => (list.some((x) => x.id === c.id) ? list : [c as MailItem, ...list]));
    if (navigate) chooseConversation(c.id);
    void load();
  };
  const dm = async (a: Address) => {
    if (a === me || !navigation.open) return;
    const ticket = ++navigation.revision;
    const current = () => navigation.open && navigation.revision === ticket;
    try { opened(await msgs.create({ kind: "dm", members: [a] }), current()); }
    catch (e) { if (current()) mini.ui.toast(say(e)); }
  };

  const currentYear = new Date().getFullYear();
  // With no conversation at all there is nothing to pick on the left or search for: the one empty state has the window to itself.
  const nothingYet = state === "ready" && !convs.length && !error && !openId && !draftsOnly && !unreadOnly;
  const list = (
    <section ref={listRef} class="tb-in-list" aria-label="Conversations">
      <div class="tb-in-list-head">
        <h1 class={inShell() ? "sr-only" : "tb-in-h1"}>Inbox</h1>
        {brief && convs.length > 0
          ? <p class="tb-br-sum ell">{inside.length} conversation{inside.length === 1 ? "" : "s"}{waiting.length ? ` · ${waiting.length} for you` : ""}</p>
          : <span class="grow" />}
        <IconButton icon="kanban" label="Open the board" onClick={() => mini.ui.openView({ view: "main" })} />
        <Button size="sm" icon="plus" title="New conversation" onClick={() => setCreating("dm")}>New</Button>
      </div>
      <search class="tb-in-tools" hidden={nothingYet && !q}>
        <div class="tb-in-search-row">
          <input ref={searchRef} class="inp" type="search" aria-label="Search conversations by title or member" placeholder="Search" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
          {brief && (kind !== "all" || place !== "in" || away.size > 0 || new Set(convs.map((c) => c.kind)).size > 1) && <KindMenu value={kind} onChange={(k) => { setPlace("in"); setKind(k); }}
            place={place} later={laterCount} done={away.size - laterCount} onPlace={(p) => { setAttention("all"); setKind("all"); setPlace(p); }} />}
          {!brief && (convs.length > 0 || unreadOnly) && <Button size="sm" pressed={unreadOnly} onClick={() => toggleAttention("unread")}>Unread</Button>}
          {!brief && (draftRows.size > 0 || draftsOnly) && <Button size="sm" pressed={draftsOnly} title="Drafts in this open Inbox" onClick={toggleDrafts}>Drafts</Button>}
        </div>
        {brief && convs.length > 0 && (place === "in" ? <AttentionTabs value={attention} counts={counts} onChange={setAttention} />
          : <div class="tb-br-place"><b>{place === "later" ? "Comes back later" : "Done"}</b><Button size="sm" onClick={() => setPlace("in")}>Back to Inbox</Button></div>)}
        {!brief && (kind !== "all" || new Set(convs.map((c) => c.kind)).size > 1) && <Segmented<KindFilter> label="Show" value={kind} onChange={setKind} items={[{ value: "all", label: "All" }, { value: "channel", label: "Channels" }, { value: "dm", label: "Direct" }, { value: "mail", label: "Mail" }]} />}
      </search>
      {state === "loading" && <p class="tb-in-note"><Spinner /> Loading your conversations</p>}
      {state === "error" && <div class="tb-in-note"><ErrorNote error={error?.message ?? ""} /><Button size="sm" onClick={() => { setState("loading"); void load(); }}>Try again</Button></div>}
      {state === "ready" && error && <div class="tb-in-note"><ErrorNote error={error.message} />
        <Button size="sm" disabled={retryingRefresh} onClick={() => void retryRefresh()}>{retryingRefresh ? "Retrying…" : "Try again"}</Button>
      </div>}
      {state === "ready" && !shown.length && (
        error?.source === "conversations"
          ? <p class="tb-in-note">The current conversation list can’t be confirmed.</p>
          : draftsOnly || unreadOnly || convs.length
          ? <div class="tb-in-note">
            <span role="status">{filterEmpty}</span>
            {canClearFilters && <Button size="sm" onClick={clearFilters}>Clear filters</Button>}
          </div>
          : <Empty icon="mail" title="No conversations yet" sub={id.personal ? "Message one of your bots, start a channel or send mail." : "Message someone on your team, start a channel or send mail."} action={<Button kind="primary" onClick={() => setCreating("dm")}>New conversation</Button>} />
      )}
      {state === "ready" && shown.length > 0 && (
        <InboxRows list={rowsRef} ids={shownIds}>
          {shown.map((c) => {
            const unread = unreadOf(c, me);
            const localDraft = draftRows.has(c.id);
            const title = conversationTitle(c, names, me);
            const preview = previews[c.id];
            const line = brief && preview?.seq === c.head ? lastLine(lastWords(preview), names, me)
              : c.kind === "mail" && c.last && c.last.seq === c.head ? `${whoText(c.last.from, names, me)}: ${mailPreview(c.last.preview, c.members, localNames)}`
              : lastLine(preview?.seq === c.head ? preview : undefined, names, me);
            const remote = c.members.some((a) => addressParts(a)?.host);
            const turn = standings.get(c.id)?.turn ?? undefined;
            const aside = away.get(c.id);
            const chip: ChipKind | undefined = aside ? aside.how : due.has(c.id) ? "due" : turn;
            const turnLabel = aside ? backWords(aside, asides.now) : due.has(c.id) ? "Back now" : turn ? turnWords(turn, c, names, me) : "";
            const words = (c.kind === "dm" && line.startsWith(`${title}: `) ? line.slice(title.length + 2) : line) || (c.head > 0 ? " " : "No messages yet");
            const archiveTime = c.kind === "mail" && c.head > 0 ? archivedInboxTime(c.lastAt, currentYear) : null;
            return (
              <li key={c.id} data-flip-key={c.id}>
                <button type="button" class="tb-in-row" data-conversation={c.id} aria-current={c.id === openId ? "true" : undefined} data-unread={unread ? "" : undefined} onClick={event => openFromRow(c.id, event)}
                  aria-label={`${KIND_LABEL[c.kind]}: ${title}${unread ? `, ${unread} unread` : ""}${localDraft ? ". Local draft" : ""}${turnLabel ? `. ${turnLabel}` : ""}${archiveTime ? `. ${archiveTime.exact}` : ""}${line ? `. ${line}` : ""}`}>
                  {brief && c.kind === "mail" && preview?.seq === c.head && !preview.notice ? <MailMark from={preview.from} names={names} me={me} /> : <ConversationMark kind={c.kind} title={title} />}
                  <span class="tb-in-main">
                    <span class="tb-in-top">
                      <span class="tb-in-title ell">{c.kind === "channel" ? `# ${title}` : title}</span>
                      {localDraft && <Badge>Draft</Badge>}
                      {remote && <Icon name="globe" size={11} color="var(--muted)" />}
                      {archiveTime
                        ? <time class="tb-in-time num" dateTime={archiveTime.iso} title={archiveTime.exact}>{archiveTime.label}</time>
                        : <span class="tb-in-time num">{c.head > 0 ? (brief ? shortWhen : when)(c.lastAt) : ""}</span>}
                    </span>
                    {chip ? <span class="tb-br-sub"><TurnChip turn={chip}>{turnLabel}</TurnChip><span class="tb-in-line ell">{words}</span></span>
                      : <span class="tb-in-line ell">{words}</span>}
                  </span>
                  {unread > 0 && <Badge kind="progress">{unread}</Badge>}
                </button>
              </li>
            );
          })}
        </InboxRows>
      )}
      {brief && undone && <div class="tb-br-undo" role="status"><span class="ell">{undone.words}</span><Button size="sm" onClick={undoAside}>Undo</Button></div>}
    </section>
  );

  const thread = openId ? (
    <Thread key={openId} land={landing.current?.id === openId ? landing.current : undefined}
      aside={brief && open ? { is: away.get(openId), put: (how, until) => putAside(open, how, until), back: () => putBack(open) } : undefined} cid={openId} brief={brief} turn={standings.get(openId)?.turn ?? null} drafts={drafts} summary={open} msgs={msgs} me={me} names={names} learn={learn} directory={dir}
      onRead={markedRead} onBack={narrow ? keyboard => backToList(openId, keyboard) : undefined} onDm={dm}
      onLeft={() => {
        if (!navigation.open) return;
        drafts.forget(openId);
        if (openIdRef.current === openId) chooseConversation(null);
        void load();
      }} onChanged={load} />
  ) : (
    <div class="tb-in-thread tb-in-thread-empty">{state === "ready" && (waiting.length > 0 ? <WaitingFirst rows={waiting} names={names} me={me} onOpen={openQuestion} />
      : brief && convs.length > 0 ? <NothingWaits rows={convs.flatMap(c => { const aside = away.get(c.id); return aside?.how === "later" ? [{ c, title: conversationTitle(c, names, me), back: backWords(aside, asides.now), until: aside.until }] : []; })}
        theirs={counts.theirs} onOpen={openFromRow} onTheirs={() => { setPlace("in"); setKind("all"); setQ(""); setAttention("theirs"); }} />
      : <Empty icon="mail" title="Pick a conversation" sub="Choose a conversation on the left, or start one with New." />)}</div>
  );

  return (
    <div ref={rootRef} class="tb mini-root tb-in" data-brief={brief ? "" : undefined} data-narrow={narrow || nothingYet ? "" : undefined}>
      {narrow ? (openId ? thread : list) : <>{list}{nothingYet ? null : thread}</>}
      {creating && <NewConversation initial={creating} ctx={ctx} msgs={msgs} me={me} directory={dir} onClose={() => setCreating(null)}
        onOpened={(c) => { setCreating(null); opened(c); }} onQueued={() => { setCreating(null); mini.ui.toast("Your mail waits to be sent. It goes out once the portal can be reached."); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- one thread

type Msgs = typeof mini.messages;

interface ThreadAside { is?: Aside; put: (how: "done" | "later", until?: number) => void; back: () => void }

function Thread({ cid, land, aside, brief, turn, drafts, summary, msgs, me, names, learn, directory, onRead, onBack, onDm, onLeft, onChanged }: {
  cid: string; land?: { message: string; line?: { start: number } }; aside?: ThreadAside; brief: boolean; turn: Turn | null; drafts: Drafts; summary?: MailItem; msgs: Msgs; me: Address; names: Names; learn: (n?: Names) => void; directory: Directory;
  onRead: (conversation: Conversation, seq: number) => void; onBack?: (keyboard: boolean) => void; onDm: (a: Address) => void; onLeft: () => void; onChanged: () => void;
}) {
  const [conv, setConv] = useState<Conversation | null>(summary ?? null);
  const [items, paintItems] = useState<ChatMessage[]>([]);
  const held = useRef<ChatMessage[]>([]);
  // An older page must merge with messages received since the last render too.
  const updateItems = useCallback((update: (current: ChatMessage[]) => ChatMessage[]) => {
    held.current = update(held.current);
    paintItems(held.current);
  }, []);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const [older, setOlder] = useState(false);
  const [olderError, setOlderError] = useState("");
  const olderPaused = useRef(false);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [readSeq, setReadSeq] = useState(summary ? readSeqOf(summary, me) : 0);
  const [membersOpen, setMembersOpen] = useState(false);
  const handle = useRef<ConversationHandle | null>(null);
  const olderFlight = useRef<{ handle: ConversationHandle }>();
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const [followingLatest, setFollowingLatest] = useState(true);
  const nearLatest = (el: HTMLDivElement) => el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    const h = msgs.open(cid);
    handle.current = h;
    setStatus("loading"); setError(""); updateItems(() => []); setOlder(false); setOlderError(""); olderPaused.current = false;
    const offs = [
      h.subscribe("message", (m) => updateItems((l) => upsert(l, m))),
      h.subscribe("error", (f) => setFailed((x) => ({ ...x, [f.clientId]: f.error.message }))),
    ];
    void (async () => {
      try {
        const [c, page] = await Promise.all([msgs.get(cid), h.history(undefined, PAGE)]);
        if (!live) return;
        if (c.id !== cid) throw new Error("Mini did not confirm the requested conversation.");
        learn(c.names);
        setConv(c);
        setReadSeq(readSeqOf(c, me));
        updateItems((l) => page.reduce(upsert, l));
        setMore(oldestSeq(page) > 1 && Number.isFinite(oldestSeq(page)));
        setStatus("ready");
      } catch (e) { if (live) { setError(say(e)); setStatus("error"); } }
    })();
    return () => { live = false; handle.current = null; for (const off of offs) off(); h.close(); };
  }, [cid, msgs, attempt, updateItems]);

  const loadOlder = async () => {
    const h = handle.current;
    if (!h || olderFlight.current?.handle === h) return;
    const p = olderPage(oldestSeq(held.current));
    if (!p) { setMore(false); return; }
    const flight = { handle: h };
    olderFlight.current = flight;
    setOlder(true);
    try {
      const page = await h.history(p.since, p.limit);
      if (handle.current !== h || olderFlight.current !== flight) return;
      const el = log.current;
      const top = el?.scrollTop ?? 0, before = el ? el.scrollHeight - top : 0;
      const r = mergeOlder(held.current, page, oldestSeq(held.current));
      olderPaused.current = false;
      setOlderError("");
      updateItems(() => r.list);
      setMore(r.more);
      requestAnimationFrame(() => {
        // Don't pull the reader back if the viewport moved after this page arrived.
        if (el && log.current === el && handle.current === h && el.scrollTop === top) el.scrollTop = el.scrollHeight - before;
      });
    } catch (e) {
      if (handle.current === h && olderFlight.current === flight) {
        olderPaused.current = true;
        setOlderError(say(e));
      }
    }
    finally {
      if (olderFlight.current === flight) {
        olderFlight.current = undefined;
        if (handle.current === h) setOlder(false);
      }
    }
  };

  // Keep the newest in view while the reader is at the bottom.
  useEffect(() => {
    const el = log.current;
    if (el && stick.current) {
      el.scrollTop = el.scrollHeight;
      setFollowingLatest(nearLatest(el));
    }
  }, [items.length, status]);

  const member = !!conv && canWrite(conv, me);
  // A visible message is not yet a confirmed read mark.
  const latest = latestSeq(items);
  const readMark = useRef<{ handle: ConversationHandle; confirmed: number; busy: boolean; refused: boolean }>();
  const [readMarkFailed, setReadMarkFailed] = useState(false);
  const mark = async (retry = false, focusFrom?: HTMLButtonElement) => {
    const h = handle.current;
    const el = log.current;
    if (!h || !el || !stick.current || !nearLatest(el) || !conv || !member || status !== "ready" ||
        latest <= readSeq || document.visibilityState === "hidden") return;
    let scope = readMark.current;
    if (scope?.handle !== h) {
      scope = { handle: h, confirmed: 0, busy: false, refused: false };
      readMark.current = scope;
    }
    if (scope.busy || latest <= scope.confirmed || (!retry && scope.refused)) return;
    const seq = latest;
    scope.busy = true;
    // A started Retry hides its failure control; keep deliberate keyboard focus in the current log.
    if (focusFrom?.isConnected && el.isConnected && focusFrom.ownerDocument === el.ownerDocument &&
        focusFrom.ownerDocument.hasFocus() && focusFrom.ownerDocument.activeElement === focusFrom) {
      el.focus({ preventScroll: true });
    }
    setReadMarkFailed(false);
    try {
      await h.markRead({ seq });
      scope.confirmed = seq;
      scope.refused = false;
      // The original row can settle after a thread switch; only update thread-local state for this open handle.
      onRead(conv, seq);
      if (handle.current === h) setReadSeq(current => Math.max(seq, current));
    } catch {
      scope.refused = true;
      if (handle.current === h) setReadMarkFailed(true);
    } finally { scope.busy = false; }
  };
  useEffect(() => {
    const visible = () => { void mark(); };
    visible();
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [latest, readSeq, member, status]);

  const onScroll = () => {
    const el = log.current;
    if (!el) return;
    stick.current = nearLatest(el);
    setFollowingLatest(stick.current);
    if (stick.current) void mark();
  };

  /** Sends in the conversation as it is now, also when the reader has left it since. */
  const deliver = async (h: ConversationHandle, m: { body: string; subject?: string; replyTo?: string }) => {
    try {
      const sent = await h.send(m);
      if (handle.current === h) updateItems((l) => upsert(l, sent));
      return true;
    } catch (e) { if (handle.current === h || brief) mini.ui.toast(say(e)); return false; }
  };
  const later = useHeldSend(brief);
  const send = async (body: string, subject?: string, written?: ThreadDraft) => {
    const h = handle.current;
    if (!h) return false;
    stick.current = true;
    const m = { body, ...(subject ? { subject } : {}) };
    if (!brief || !written) return deliver(h, m);
    later.hold({ conversation: cid, from: me, ...m }, () => deliver(h, m), () => {
      const now = drafts.get(cid);
      drafts.replace(cid, now.draft.trim() ? { ...now, draft: `${written.draft}\n\n${now.draft}`, picked: [...written.picked, ...now.picked] } : written);
    });
    return true;
  };

  /** Labs: an answer to one line of a message. The reader stays at that line, so the log does not go to its end. */
  const answer = async (m: Message, line: Line, words: string) => {
    const h = handle.current;
    if (!h) return false;
    stick.current = false;
    const said = { body: answerBody(line.text, words, names), replyTo: m.id };
    later.hold({ conversation: cid, from: me, ...said }, () => deliver(h, said), () => {
      if (handle.current !== h) { const now = drafts.get(cid); drafts.replace(cid, { ...now, draft: [words, now.draft].filter(Boolean).join("\n\n") }); return; }
      b.typed.set(lineKey(m.id, line), words);
      b.answer(lineKey(m.id, line));
    });
    return true;
  };
  const shownItems = useMemo(() => (later.held ? [...items, later.held.message] : items), [items, later.held]);
  const b = useBriefThread({ on: brief && status === "ready", items: shownItems, names, log, readSeq: summary ? readSeqOf(summary, me) : readSeq, ready: status === "ready" });

  // Opened by pressing a question: it opens there. The end of the conversation, and so its read mark, is still the reader's to reach.
  const landed = useRef(!land);
  useEffect(() => {
    if (landed.current || status !== "ready" || !land || !items.length) return;
    landed.current = true;
    if (!items.some(m => !m.pending && m.id === land.message)) return;
    stick.current = false;
    b.go(land.message, land.line);
  }, [status, items.length]);

  const title = conv ? conversationTitle(conv as MailItem, names, me) : "";
  const kind = conv?.kind;
  const people = useMemo(() => mentionPeople(conv?.members ?? [], names, directory.people, me), [conv?.members, names, directory.people, me]);
  const bots = conv ? conv.mine.filter((x) => x.address !== me).map((x) => whoText(x.address, names)) : [];

  return (
    <section class="tb-in-thread mini-settle-sm" aria-label={title ? `${conv ? KIND_LABEL[conv.kind] : ""}: ${title}` : "Conversation"}>
      <header class="tb-in-thread-head">
        {onBack && <IconButton icon="left" label="All conversations"
          onClick={event => {
            const button = event.currentTarget;
            onBack(event.detail === 0 && button instanceof HTMLElement && button.ownerDocument.activeElement === button);
          }} />}
        <ConversationMark kind={kind ?? "channel"} title={title} />
        <div class="tb-in-thread-title">
          <h2 class="ell">{kind === "channel" ? `# ${title}` : title || " "}</h2>
          {conv && <span class="tb-in-thread-sub muted ell">{kind === "dm" ? KIND_LABEL.dm : `${conv.members.length} member${conv.members.length === 1 ? "" : "s"}`}{conv.scope.kind !== "org" ? ` · ${SCOPE_WORDS[conv.scope.kind]}` : ""}</span>}
        </div>
        {aside && status === "ready" && <>
          <LaterButton days={b.brief.days} aside={aside.is} onPick={(until) => aside.put("later", until)} onBack={aside.back} />
          <IconButton icon="check" label={aside.is?.how === "done" ? "Put it back in the Inbox" : "Done"} shortcut="E" pressed={aside.is?.how === "done"} onClick={() => (aside.is?.how === "done" ? aside.back() : aside.put("done"))} />
        </>}
        {conv && kind !== "dm" && (onBack
          ? <IconButton icon="users" label={`Members (${conv.members.length})`} onClick={() => setMembersOpen(true)} haspopup="dialog" />
          : <Button size="sm" icon="users" onClick={() => setMembersOpen(true)} haspopup="dialog">Members</Button>)}
      </header>
      {brief && conv && status === "ready" && <Facts b={b} turn={turn} conv={conv} names={names} me={me} />}
      {status === "error" && <div class="tb-in-note"><ErrorNote error={error} /><Button size="sm" onClick={event => {
        const button = event.currentTarget;
        const thread = log.current;
        // The failure control is removed during Retry. Keep a deliberate keyboard retry in this thread.
        if (event.detail === 0 && button instanceof HTMLButtonElement && thread?.isConnected &&
            button.ownerDocument === thread.ownerDocument && button.ownerDocument.hasFocus() &&
            button.ownerDocument.activeElement === button) thread.focus({ preventScroll: true });
        setAttempt(n => n + 1);
      }}>Try again</Button></div>}
      {status === "ready" && member && readMarkFailed && <div class="tb-in-note" role="status">
        Portal did not mark this conversation as read. {!followingLatest && "Scroll to the latest message to retry. "}<Button size="sm" disabled={!followingLatest} onClick={event => {
          const button = event.currentTarget;
          void mark(true, event.detail === 0 && button instanceof HTMLButtonElement ? button : undefined);
        }}>Retry read mark</Button>
      </div>}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region takes keyboard focus so its messages can be scrolled without a pointer */}
      <div ref={log} class="tb-in-log" role="log" aria-label={`Messages${title ? ` in ${title}` : ""}`} aria-busy={status === "loading" || older} onScroll={onScroll} tabIndex={0}>
        {status === "loading" && <p class="tb-in-note"><Spinner /> Loading messages</p>}
        {status === "ready" && more && (
          <div class="tb-in-more">
            <AutoChunkSentinel enabled={!older && !olderError} root={log.current} rootMargin="320px 0px"
              onReach={() => { if (!olderPaused.current) void loadOlder(); }} />
            {olderError && <ErrorNote error={olderError} />}
            <Button size="sm" disabled={older} onClick={event => {
              const button = event.currentTarget;
              // The focused button is disabled during loading and may disappear at the oldest page.
              if (event.detail === 0 && button instanceof HTMLButtonElement && button.ownerDocument.activeElement === button) {
                log.current?.focus({ preventScroll: true });
              }
              void loadOlder();
            }}>
              {older ? "Loading…" : olderError ? "Retry earlier messages" : "Show earlier messages"}
            </Button>
          </div>
        )}
        {status === "ready" && !items.length && <p class="tb-in-note">No messages yet. {member ? "Write the first one below." : ""}</p>}
        {brief ? <BriefItems b={b} items={shownItems} conv={conv} title={title} me={me} names={names} failed={failed} canAnswer={member} onDm={onDm} onAnswer={answer} /> : <ol class="tb-in-items">
          {items.map((m, i) => <Row key={rowKey(m)} m={m} follows={kind !== "mail" && followsOn(items[i - 1], m)} me={me} names={names} kind={kind} failed={m.pending ? failed[m.clientId] : undefined} onDm={onDm} />)}
        </ol>}
      </div>
      {brief && later.held && <HeldStrip held={later.held} onUndo={() => { later.undo(); }} />}
      {brief && <Days b={b} names={names} me={me} />}
      {status === "ready" && conv && (member
        ? <Composer key={cid} brief={brief} cid={cid} drafts={drafts} kind={conv.kind} subject={conv.kind === "mail" ? title : undefined} people={people} onSend={send} />
        : <p class="tb-in-note tb-in-readonly" role="note">{bots.length ? `You read this through ${bots.join(", ")}; it answers from the Agent. ` : ""}You are not a member, so you cannot write here.</p>)}
      {membersOpen && conv && <MembersPanel conv={conv} msgs={msgs} me={me} self={me.slice(5)} names={names} directory={directory}
        onClose={() => setMembersOpen(false)} onChanged={(c) => { learn(c.names); setConv(c); onChanged(); }} onLeft={() => { setMembersOpen(false); onLeft(); }} />}
    </section>
  );
}

const archivedMailInboxTime = new Intl.DateTimeFormat(undefined, {
  day: "numeric", month: "numeric", year: "numeric", hour: "numeric", minute: "2-digit",
});

function archivedInboxTime(at: number, currentYear: number) {
  const date = new Date(at);
  if (!Number.isFinite(at) || !Number.isFinite(date.getTime()) || date.getFullYear() === currentYear) return null;
  return { iso: date.toISOString(), exact: exactMailTime.format(date), label: archivedMailInboxTime.format(date) };
}

const RUN_MS = 5 * 60_000;
/** Whether a message carries straight on from the one above: same writer, a few minutes apart, so its name need not be said again. */
export function followsOn(before: ChatMessage | undefined, m: ChatMessage): boolean {
  return !!before && !before.notice && !m.notice && !before.pending && !m.pending && !!m.from && before.from === m.from &&
    before.via === m.via && m.at - before.at >= 0 && m.at - before.at < RUN_MS;
}

function Row({ m, me, names, kind, failed, follows, onDm }: { follows: boolean; m: ChatMessage; me: Address; names: Names; kind?: ConversationKind; failed?: string; onDm: (a: Address) => void }) {
  // The portal's own line ("not delivered"): never shown as something a person wrote.
  if (m.notice) {
    return (
      <li class="tb-in-notice" role="note" data-id={m.id}>
        <Icon name="server" size={12} /> <b>Portal</b> <span>{noticeText(m.notice)}</span>
        {kind === "mail" ? <MailHistoryTime at={m.at} /> : <time class="num muted">{when(m.at)}</time>}
      </li>
    );
  }
  const mine = m.from === me;
  const who = m.from ? whoText(m.from, names, me) : "You";
  const host = m.from ? addressLabel(m.from, names).host : null;
  return (
    <li class="tb-in-item" data-follows={follows ? "" : undefined} data-mine={mine ? "" : undefined} data-pending={m.pending ? "" : undefined} data-id={m.pending ? undefined : m.id}>
      {!follows && <span class="tb-in-face" aria-hidden="true">{m.from && addressParts(m.from)?.kind !== "user"
        ? <span class="agent-av"><Icon name="agent" size={14} /></span> : <Avatar name={m.from ? addressLabel(m.from, names).name : who} size={26} />}</span>}
      <div class={follows ? "tb-in-meta sr-only" : "tb-in-meta"}>
        <span class="tb-in-who">{who}</span>
        {host && !mine && <span class="tb-in-host" title="On another portal">@{host}</span>}
        {!m.pending && m.via && <span class="tb-in-via">via {m.via}</span>}
        {m.pending
          ? <span class="tb-in-state" role="status">{failed ? <><Icon name="warn" size={12} /> Not sent: {failed}</> : <><Icon name="clock" size={12} /> Waiting to send</>}</span>
          : kind === "mail" ? <MailHistoryTime at={m.at} /> : <time class="num muted" dateTime={new Date(m.at).toISOString()}>{when(m.at)}</time>}
      </div>
      {kind === "mail" && m.subject && <div class="tb-in-subject">{m.subject}</div>}
      <p class="tb-in-body"><Words text={m.body} names={names} me={me} onDm={onDm} /></p>
    </li>
  );
}

// ---------------------------------------------------------------- composer

function Composer({ cid, brief, drafts, kind, subject: thread, people, onSend }: {
  cid: string; brief?: boolean; drafts: Drafts; kind: ConversationKind; subject?: string; people: Person[]; onSend: (body: string, subject?: string, written?: ThreadDraft) => Promise<boolean>;
}) {
  const reviewed = drafts.get(cid);
  const { draft, subject, picked } = reviewed;
  const edit = (patch: Partial<ThreadDraft>) => {
    if (input.current) drafts.replace(cid, { ...drafts.get(cid), ...patch });
  };
  const [query, setQuery] = useState<{ start: number; query: string } | null>(null);
  const [active, setActive] = useState(0);
  const busy = drafts.isSending(cid);
  const initiatedHere = useRef(false);
  const composing = useRef(new Set<"body" | "subject">());
  const [isComposing, setIsComposing] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const options = query && !isComposing ? suggest(people, query.query) : [];
  const listId = "tb-in-people";

  const beginComposition = (field: "body" | "subject") => {
    composing.current.add(field);
    edit({});
    setIsComposing(true);
  };
  const endComposition = (field: "body" | "subject") => {
    composing.current.delete(field);
    setIsComposing(composing.current.size > 0);
  };
  // Labs: a reply keeps the thread's subject, so the field waits behind a button until someone wants another one.
  const [withSubject, setWithSubject] = useState(!brief || !!subject);
  useEffect(() => { if (!brief) setWithSubject(true); }, [brief]);
  const typeSubject = (value: string) => edit({ subject: value });
  const typed = (el: HTMLTextAreaElement) => {
    edit({ draft: el.value });
    setQuery(mentionQuery(el.value, el.selectionStart ?? el.value.length));
    setActive(0);
  };
  const pick = (p: Person) => {
    const el = input.current;
    if (!el || !query || composing.current.size) return;
    const caret = el.selectionStart ?? draft.length;
    const latest = drafts.get(cid);
    if (latest !== reviewed) return;
    edit({
      draft: `${draft.slice(0, query.start)}@${p.name} ${draft.slice(caret)}`,
      picked: picked.some(y => y.address === p.address) ? picked : [...picked, p],
    });
    setQuery(null);
    const at = query.start + p.name.length + 2;
    setTimeout(() => { if (input.current === el) { el.focus(); el.setSelectionRange(at, at); } }, 0);
  };
  const submit = async (submitter?: HTMLElement | null) => {
    const body = encodeMentions(draft, picked).trim();
    const message = input.current;
    if (!body || !message || composing.current.size || !drafts.begin(cid, reviewed)) return;
    // A reopened composer didn't initiate this reply; its history owns any queued status.
    initiatedHere.current = true;
    // Hand off a focused Send button before it disables, not when a delayed reply arrives.
    if (submitter && message.ownerDocument.activeElement === submitter) message.focus();
    let ok = false;
    try {
      ok = await onSend(body, kind === "mail" && subject.trim() ? subject.trim() : undefined, reviewed);
      if (ok && drafts.get(cid) === reviewed && input.current === message) setQuery(null);
    } finally {
      initiatedHere.current = false;
      drafts.finish(cid, reviewed, ok);
    }
  };
  const onKey = (e: KeyboardEvent) => {
    if (composing.current.size || e.isComposing || e.keyCode === 229) return;
    // Alt/Option+Enter is not the composer's plain Enter action.
    if (e.key === "Enter" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) return;
    if (options.length) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length); return; }
      const chosen = options[active];
      if (chosen && (e.key === "Enter" || e.key === "Tab")) { e.preventDefault(); pick(chosen); return; }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setQuery(null); return; }
    }
    if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void submit(); }
  };
  return (
    <form class="tb-in-compose" onSubmit={(e) => { e.preventDefault(); void submit(e.submitter); }}>
      <span id="tb-in-keys" class="sr-only">Enter sends. Shift+Enter starts a new line.</span>
      {kind === "mail" && withSubject && <input class="inp tb-in-subject-input" aria-label="Subject" placeholder="Subject (optional)" title={thread ? `The thread is "${thread}"` : undefined} value={subject} onInput={e => typeSubject(e.currentTarget.value)} onCompositionStart={() => beginComposition("subject")}
        onCompositionEnd={e => { typeSubject(e.currentTarget.value); endComposition("subject"); }} />}
      <div class="tb-in-compose-row">
        <div class="tb-in-input">
          <textarea ref={input} class="inp" rows={brief ? 1 : 2} aria-label="Message" aria-describedby="tb-in-keys" placeholder="Message, @ to mention" value={draft}
            role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls={listId} aria-haspopup="listbox"
            aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
            onInput={(e) => typed(e.currentTarget)} onCompositionStart={() => beginComposition("body")}
            onCompositionEnd={e => { typed(e.currentTarget); endComposition("body"); }} onKeyDown={onKey} onBlur={() => setQuery(null)} />
          {options.length > 0 && (
            <div id={listId} class="tb-in-people" role="listbox" aria-label="People to mention">
              {options.map((p, i) => (
                <div key={p.address} id={`${listId}-${i}`} class="tb-in-person" role="option" tabIndex={-1} aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(p); }}>
                  {p.name}{p.email && <span class="muted"> {p.email}</span>}
                </div>
              ))}
            </div>
          )}
        </div>
        {kind === "mail" && !withSubject && <Button kind="ghost" title={thread ? `This reply keeps the subject "${thread}"` : undefined}
          onClick={() => { setWithSubject(true); requestAnimationFrame(() => input.current?.closest("form")?.querySelector<HTMLInputElement>(".tb-in-subject-input")?.focus()); }}>Subject</Button>}
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
          <span class="tb-in-state" role="status" style={{ fontSize: "var(--fs-meta)" }}>{busy && initiatedHere.current ? "Sending…" : ""}</span>
          <Button type="submit" kind="primary" icon="send" disabled={!draft.trim() || busy || isComposing}>Send</Button>
        </div>
      </div>
    </form>
  );
}

// ---------------------------------------------------------------- recipients

interface Chip { address: Address; label: string }

/** Chips plus what is being typed; `commit()` turns the typed text into a chip (or an error) before a submit. */
function useRecipients(people: Person[], o: { outside: boolean; remote: boolean; orgName: string; single?: boolean }) {
  const [chips, paintChips] = useState<Chip[]>([]);
  const currentChips = useRef(chips);
  const setChips = (edit: (current: Chip[]) => Chip[]) => {
    const next = edit(currentChips.current);
    currentChips.current = next;
    paintChips(next);
  };
  const [text, paintText] = useState("");
  const currentText = useRef("");
  const composing = useRef(false);
  const setText = (value: string) => { currentText.current = value; paintText(value); setError(""); };
  const [error, setError] = useState("");
  const add = (c: Chip) => { if (composing.current) return; setChips((x) => (x.some((y) => y.address === c.address) ? x : o.single ? [c] : [...x, c])); setText(""); setError(""); };
  const commit = (): Chip[] | null => {
    if (composing.current) return null;
    if (!currentText.current.trim()) return chips;
    const r = resolveRecipient(currentText.current, people, o);
    if ("error" in r) { setError(r.error); return null; }
    const next = chips.some((y) => y.address === r.address) ? chips : o.single ? [r] : [...chips, r];
    setChips(() => next); setText(""); setError("");
    return next;
  };
  // A click can blur and commit the text before the dismissal handler runs.
  const hasDraft = () => currentChips.current.length > 0 || !!currentText.current.trim() || composing.current;
  return { chips, text, error, setText, composing, add, commit, hasDraft, remove: (a: Address) => setChips((x) => x.filter((y) => y.address !== a)), people, o };
}
type Recipients = ReturnType<typeof useRecipients>;

function RecipientPicker({ r, label, id, hint, locked, inputRef }: { r: Recipients; label: string; id: string; hint?: ComponentChildren; locked?: () => boolean; inputRef?: RefObject<HTMLInputElement> }) {
  const canEdit = () => !locked?.();
  const disabled = !canEdit();
  const remove = (event: MouseEvent, address: Address) => {
    if (!canEdit()) return;
    const to = inputRef?.current;
    const doc = to?.ownerDocument;
    // The Mail To field survives when a focused removal button disappears.
    if (event.detail === 0 && to?.isConnected && !to.disabled && doc?.hasFocus() && doc.activeElement === event.currentTarget)
      to.focus({ preventScroll: true });
    r.remove(address);
  };
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const options = !disabled && focused && r.text.trim() ? suggest(r.people.filter((p) => !r.chips.some((c) => c.address === p.address)), r.text) : [];
  const listId = `${id}-list`;
  const labelCounts = new Map<string, number>();
  for (const chip of r.chips) labelCounts.set(chip.label, (labelCounts.get(chip.label) ?? 0) + 1);
  useEffect(() => () => { r.composing.current = false; }, [r.composing]);
  const onKey = (e: KeyboardEvent) => {
    if (!canEdit()) return;
    if (r.composing.current || e.isComposing || e.keyCode === 229) {
      if (e.key === "Escape" || e.key === "Enter") e.stopPropagation();
      return;
    }
    if (options.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) { e.preventDefault(); setActive((a) => (a + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length); return; }
    if (e.key === "Enter" || e.key === "," || e.key === ";") {
      if (!r.text.trim()) return;
      e.preventDefault();
      const p = options[active];
      if (p) r.add({ address: p.address, label: p.name }); else r.commit();
      setActive(0);
      return;
    }
    const lastChip = r.chips[r.chips.length - 1];
    if (e.key === "Backspace" && !r.text && lastChip) r.remove(lastChip.address);
    if (e.key === "Escape" && options.length) { e.preventDefault(); e.stopPropagation(); setFocused(false); }
  };
  return (
    <div class="tb-in-field">
      <label class="lbl" for={id}>{label}</label>
      <div class="tb-in-chips inp" data-error={r.error ? "" : undefined}>
        {r.chips.map(c => {
          const address = addressParts(c.address);
          // Repeat only the exact address already in this chip's tooltip.
          const identity = address && (labelCounts.get(c.label) ?? 0) > 1 ? c.address : undefined;
          const host = address?.host;
          return (
            <span key={c.address} class="tb-in-chip" title={c.address}>
              {c.label}{identity ? <span class="muted ell">· {identity}</span> : host ? <span class="muted">@{host}</span> : null}
              <button type="button" class="tb-in-chip-x" aria-label={`Remove ${c.label}${identity ? ` (${identity})` : ""}`}
                disabled={disabled} onClick={event => remove(event, c.address)}><Icon name="x" size={11} /></button>
            </span>
          );
        })}
        <input ref={inputRef} id={id} value={r.text} disabled={disabled} autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls={listId}
          aria-activedescendant={options.length ? `${listId}-${active}` : undefined} aria-invalid={r.error ? true : undefined} aria-describedby={`${id}-hint`}
          placeholder={r.chips.length && r.o.single ? "" : "Name, email or address"}
          onInput={(e) => { if (canEdit()) { r.setText(e.currentTarget.value); setActive(0); } }} onKeyDown={onKey}
          onCompositionStart={() => { if (canEdit()) r.composing.current = true; }}
          onCompositionEnd={(e) => { if (canEdit()) { r.composing.current = false; r.setText(e.currentTarget.value); setActive(0); } }}
          onFocus={() => { if (canEdit()) setFocused(true); }} onBlur={() => { setFocused(false); if (canEdit()) r.commit(); }} />
      </div>
      {options.length > 0 && (
        <div id={listId} class="tb-in-people tb-in-people-below" role="listbox" aria-label={`${label}: people`}>
          {options.map((p, i) => (
            <div key={p.address} id={`${listId}-${i}`} class="tb-in-person" role="option" tabIndex={-1} aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); if (canEdit()) r.add({ address: p.address, label: p.name }); }}>
              {p.name}{p.email && <span class="muted"> {p.email}</span>}
            </div>
          ))}
        </div>
      )}
      <div id={`${id}-hint`} class="hint">{r.error ? <span role="alert" class="tb-in-error">{r.error}</span> : hint}</div>
    </div>
  );
}

// ---------------------------------------------------------------- new conversation

function NewConversation({ initial, ctx, msgs, me, directory, onClose, onOpened, onQueued }: {
  initial: ConversationKind; ctx: Ctx; msgs: Msgs; me: Address; directory: Directory;
  onClose: () => void; onOpened: (c: Conversation) => void; onQueued: () => void;
}) {
  const [kind, setKind] = useState<ConversationKind>(initial);
  const latestKind = useRef(kind);
  const people = useMemo(() => directory.people.filter((p) => p.address !== me), [directory.people, me]);
  const base = { outside: directory.outside, orgName: directory.orgName };
  const dmTo = useRecipients(people, { ...base, remote: true, single: true });
  const channelMembers = useRecipients(people, { ...base, remote: false });
  const mailTo = useRecipients(people, { ...base, remote: true });
  const mailToInput = useRef<HTMLInputElement>(null);
  const canEscape = () => {
    const input = mailToInput.current;
    // Dialog listens in capture; leave a focused, open Mail To picker its own Escape first.
    return !input?.isConnected || input.ownerDocument.activeElement !== input ||
      (input.getAttribute("aria-expanded") !== "true" && !mailTo.composing.current);
  };
  const [title, setTitle] = useState("");
  const latestTitle = useRef("");
  const titleComposition = useRef(false);
  const [composingTitle, paintTitleComposition] = useState(false);
  const setTitleComposition = (active: boolean) => {
    titleComposition.current = active;
    paintTitleComposition(active);
  };
  const changeTitle = (value: string) => {
    if (!titleComposition.current) latestTitle.current = value;
    setTitle(value);
  };
  const [mailText, paintMailText] = useState({ subject: "", body: "" });
  const latestMail = useRef(mailText);
  type MailField = keyof typeof mailText;
  const mailComposition = useRef(new Set<MailField>());
  const [composingMail, paintMailComposition] = useState(false);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const editMail = (field: MailField, value: string) => {
    if (submitting.current) return;
    if (!mailComposition.current.has(field)) latestMail.current = { ...latestMail.current, [field]: value };
    paintMailText(current => ({ ...current, [field]: value }));
  };
  const beginMailComposition = (field: MailField) => {
    if (submitting.current) return;
    mailComposition.current.add(field);
    paintMailComposition(true);
  };
  const finishMailComposition = (field: MailField, value: string) => {
    if (!mailComposition.current.delete(field)) return;
    paintMailComposition(mailComposition.current.size > 0);
    editMail(field, value);
  };
  const visible = useRef(false);
  const visit = useRef(0);
  const contextKey = () => JSON.stringify([mini.context?.account, mini.context?.org, mini.context?.workspace, mini.context?.project]);
  type SentMail = { conversation: string; visit: number; context: string };
  const [sentMail, setSentMail] = useState<SentMail>();
  const sentReceipt = useRef<SentMail>();
  type MailDiscard = { visit: number; context: string };
  const discardReview = useRef<MailDiscard>();
  const [discard, setDiscard] = useState<MailDiscard>();
  useLayoutEffect(() => {
    visible.current = true;
    let scope = contextKey();
    const off = mini.on("context", () => {
      const next = contextKey();
      if (next !== scope) { scope = next; visit.current++; }
    });
    return () => { visible.current = false; off(); };
  }, []);
  const leave = () => {
    if (!visible.current) return;
    visible.current = false;
    onClose();
  };
  const close = () => {
    if (!visible.current || discardReview.current) return;
    if (latestKind.current === "mail" && !submitting.current && !sentReceipt.current &&
        (mailTo.hasDraft() || latestMail.current.subject.trim() || latestMail.current.body.trim() || mailComposition.current.size > 0)) {
      const review = { visit: visit.current, context: contextKey() };
      discardReview.current = review;
      setDiscard(review);
      return;
    }
    leave();
  };
  const settleDiscard = (review: MailDiscard, discardDraft: boolean) => {
    if (!visible.current || discardReview.current !== review) return;
    discardReview.current = undefined;
    setDiscard(undefined);
    if (discardDraft && review.visit === visit.current && review.context === contextKey()) leave();
  };
  const [error, setError] = useState("");
  // A channel on a team board belongs to this board's project, or else its workspace; a personal one has no team to scope to.
  const scope = !inOrganisation(ctx) ? undefined
    : bare(ctx.project) ? { kind: "project" as const, id: bare(ctx.project) }
    : bare(ctx.workspace) ? { kind: "workspace" as const, id: bare(ctx.workspace) } : undefined;
  const outsideHint = directory.outside ? "Someone on another portal: user:<id>@host or bot:<owner>/<bot>@host." : `${directory.orgName.charAt(0).toUpperCase()}${directory.orgName.slice(1)} does not send mail to other organisations, so only people here can be reached.`;

  const canOpen = (sent: SentMail) => visible.current && sentReceipt.current === sent &&
    sent.visit === visit.current && sent.context === contextKey();
  const openSent = async (sent: SentMail) => {
    if (!canOpen(sent)) return;
    const conversation = await msgs.get(sent.conversation);
    if (!canOpen(sent)) return;
    if (conversation.id !== sent.conversation || conversation.kind !== "mail") throw new Error("Mini did not confirm the sent conversation.");
    onOpened(conversation);
  };
  const submit = async (reopen?: SentMail) => {
    if (!visible.current || submitting.current || discardReview.current || (reopen ? !canOpen(reopen) : sentReceipt.current)) return;
    if (!reopen && latestKind.current !== kind) return;
    if (!reopen && kind === "channel" && titleComposition.current) return;
    if (!reopen && kind === "mail" && mailComposition.current.size > 0) return;
    submitting.current = true;
    setError("");
    try {
      if (reopen) {
        setBusy(true);
        await openSent(reopen);
      } else if (kind === "dm") {
        const to = dmTo.commit();
        if (!to) return;
        const first = to[0];
        if (!first) { setError("Pick who to message."); return; }
        setBusy(true);
        const conversation = await msgs.create({ kind: "dm", members: [first.address] });
        if (visible.current) onOpened(conversation);
      } else if (kind === "channel") {
        const members = channelMembers.commit();
        if (!members) return;
        const finishedTitle = latestTitle.current.trim();
        if (!finishedTitle) { setError("Give the channel a title."); return; }
        setBusy(true);
        const conversation = await msgs.create({ kind: "channel", title: finishedTitle, ...(scope ? { scope } : {}), members: members.map((c) => c.address) });
        if (visible.current) onOpened(conversation);
      } else {
        const to = mailTo.commit();
        if (!to) return;
        if (!to.length) { setError("Add at least one person to mail."); return; }
        const { subject, body } = latestMail.current;
        if (!subject.trim()) { setError("Give the mail a subject."); return; }
        if (!body.trim()) { setError("Write the mail."); return; }
        setBusy(true);
        const origin = { visit: visit.current, context: contextKey() };
        const m = await msgs.mail.send({ to: to.map((c) => c.address), subject: subject.trim(), body });
        if (!visible.current) return;
        if (m.pending || !m.conversation) { onQueued(); return; }
        // The send is already confirmed. Even if opening fails, the old form must never submit it again.
        const sent = { ...origin, conversation: m.conversation };
        sentReceipt.current = sent;
        setSentMail(sent);
        await openSent(sent);
      }
    } catch (e) {
      if (visible.current && (!sentReceipt.current || canOpen(sentReceipt.current))) setError(say(e));
    } finally { submitting.current = false; if (visible.current) setBusy(false); }
  };
  const verb = kind === "dm" ? "Message" : kind === "channel" ? "Create channel" : "Send mail";
  return (<>
    <Dialog title="New conversation" width={520} canEscape={canEscape} onClose={close}
      footer={<><Button onClick={leave}>{sentMail ? "Close" : "Cancel"}</Button>
        {sentMail ? <button key="open-sent" type="button" class="btn primary tb-in-open-sent" disabled={!canOpen(sentMail)}
          aria-disabled={busy || undefined} aria-busy={busy || undefined} onClick={() => void submit(sentMail)}
          onKeyDown={event => {
            // Keep this read-only recovery control focused without turning a held key into another lookup.
            if ((event.key === "Enter" || event.key === " ") && (submitting.current || event.repeat)) event.preventDefault();
          }}>
          {busy ? "Opening…" : "Open sent conversation"}
        </button> : <Button key="submit-new" kind="primary" disabled={busy || !!discard || (kind === "channel" && composingTitle) || (kind === "mail" && composingMail)} onClick={() => void submit()}>{busy ? "Working…" : verb}</Button>}
      </>}>
      {sentMail ? <p role="status">Mail was sent. You can open the sent conversation without sending another copy.</p> : <>
        <fieldset disabled={busy} style={{ border: 0, margin: 0, padding: 0, minInlineSize: 0 }}>
          <Segmented<ConversationKind> label="Kind" value={kind} onChange={(k) => {
            if (submitting.current || discardReview.current) return;
            if (k !== "channel" && titleComposition.current) {
              setTitleComposition(false);
              setTitle(latestTitle.current);
            }
            if (k !== "mail" && mailComposition.current.size > 0) {
              mailComposition.current.clear();
              paintMailComposition(false);
              paintMailText(latestMail.current);
            }
            latestKind.current = k;
            setKind(k); setError("");
          }} items={[{ value: "dm", label: "Direct message" }, { value: "channel", label: "Channel" }, { value: "mail", label: "Mail" }]} />
        </fieldset>
        {kind === "dm" && <RecipientPicker r={dmTo} id="tb-in-new-dm" label="To" hint={outsideHint} />}
        {kind === "channel" && (
          <>
            <Field label="Title" value={title} onInput={changeTitle} placeholder="design-reviews" autoFocus
              onCompositionStart={() => setTitleComposition(true)}
              onCompositionEnd={value => {
                if (!titleComposition.current) return;
                setTitleComposition(false);
                changeTitle(value);
              }} />
            <RecipientPicker r={channelMembers} id="tb-in-new-members" label="Members" hint="You are a member too. Add more later from the channel's members." />
          </>
        )}
        {kind === "mail" && (
          <>
            <RecipientPicker r={mailTo} id="tb-in-new-to" label="To" hint={outsideHint} locked={() => submitting.current} inputRef={mailToInput} />
            <Field label="Subject" value={mailText.subject} disabled={busy} onInput={value => editMail("subject", value)}
              onCompositionStart={() => beginMailComposition("subject")} onCompositionEnd={value => finishMailComposition("subject", value)} />
            <div onCompositionStart={() => beginMailComposition("body")} onCompositionEnd={event => {
              if (event.target instanceof HTMLTextAreaElement) finishMailComposition("body", event.target.value);
            }}>
              <TextArea label="Message" rows={5} value={mailText.body} disabled={busy} onInput={value => editMail("body", value)} />
            </div>
          </>
        )}
      </>}
      <ErrorNote error={error || null} />
    </Dialog>
    {discard && <Dialog alert title="Discard this mail draft?" sub="Your unsent draft, including any recipients, will be lost." width={380}
      onClose={() => settleDiscard(discard, false)} footer={<>
        <Button onClick={() => settleDiscard(discard, false)}>Keep editing</Button>
        <Button kind="danger" onClick={() => settleDiscard(discard, true)}>Discard mail draft</Button>
      </>} />}
  </>);
}

// ---------------------------------------------------------------- members

function MembersPanel({ conv, msgs, me, self, names, directory, onClose, onChanged, onLeft }: {
  conv: Conversation; msgs: Msgs; me: Address; self: string; names: Names; directory: Directory;
  onClose: () => void; onChanged: (c: Conversation) => void; onLeft: () => void;
}) {
  // Whoever started the channel, or an admin, adds and removes people; the portal refuses anyone else with its own words.
  const manage = conv.kind === "channel" && (conv.createdBy === self || directory.admin);
  const candidates = useMemo(() => directory.people.filter((p) => !conv.members.includes(p.address)), [directory.people, conv.members]);
  const add = useRecipients(candidates, { outside: false, remote: false, orgName: directory.orgName });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState<symbol>();
  const leaveReview = useRef<symbol>();
  const changing = useRef(false);
  useLayoutEffect(() => () => { leaveReview.current = undefined; }, []);
  const cancelLeave = () => { leaveReview.current = undefined; setLeaving(undefined); };
  const change = async (o: { add?: Address[]; remove?: Address[] }) => {
    if (changing.current) return false;
    changing.current = true;
    setBusy(true); setError("");
    const h = msgs.open(conv.id);
    try { onChanged(await h.members(o)); return true; } catch (e) { setError(say(e)); return false; }
    finally { h.close(); changing.current = false; setBusy(false); }
  };
  const addAll = async () => {
    const list = add.commit();
    if (!list?.length) return;
    if (await change({ add: list.map((c) => c.address) })) for (const c of list) add.remove(c.address);
  };
  const mine = conv.mine.map((m) => m.address);
  const yours = mine.filter((a) => a !== me);
  const leave = async (token: symbol) => {
    if (leaveReview.current !== token || changing.current) return;
    cancelLeave();
    if (await change({ remove: mine.length ? mine : [me] })) onLeft();
  };
  const ordered = [...conv.members].sort((a, b) => (a === me ? -1 : b === me ? 1 : whoText(a, names).localeCompare(whoText(b, names))));
  const membersRef = useRef<HTMLUListElement>(null);
  useListMotion(membersRef, ordered);
  return (
    <Sheet title="Members" sub={`${conv.members.length} in ${conversationTitle(conv as MailItem, names, me)}`} onClose={() => { cancelLeave(); onClose(); }}
      footer={conv.kind !== "dm" ? <Button kind="danger" icon="logout" disabled={busy} onClick={() => { if (!changing.current) { const token = Symbol(); leaveReview.current = token; setLeaving(token); } }}>Leave</Button> : undefined}>
      <ul ref={membersRef} class="tb-in-members" aria-label="Members">
        {ordered.map((a) => {
          const l = addressLabel(a, names);
          return (
            <li key={a} data-flip-key={a}>
              <span class="tb-in-member-name ell">{whoText(a, names, me)}{l.host && a !== me ? <span class="tb-in-host">@{l.host}</span> : null}</span>
              <code class="muted ell">{a}</code>
              {manage && a !== me && <IconButton icon="x" label={`Remove ${whoText(a, names)}`} disabled={busy} onClick={() => void change({ remove: [a] })} />}
            </li>
          );
        })}
      </ul>
      {manage && (
        <div class="tb-in-members-add">
          <RecipientPicker r={add} id="tb-in-add-member" label="Add people" hint="People on this board's team." />
          <Button disabled={busy || (!add.chips.length && !add.text.trim())} onClick={() => void addAll()}>Add to channel</Button>
        </div>
      )}
      {!manage && conv.kind === "channel" && <p class="hint">Only whoever started the channel, or an admin, adds and removes people.</p>}
      <ErrorNote error={error || null} />
      {leaving && (
        <Dialog title={`Leave ${conv.kind === "channel" ? "this channel" : "this mail"}?`} width={440} onClose={cancelLeave}
          footer={<><Button onClick={cancelLeave}>Cancel</Button><Button kind="danger" disabled={busy} onClick={() => void leave(leaving)}>Leave</Button></>}>
          <div class="muted">You stop getting its messages{yours.length ? `, and so do ${yours.map((a) => whoText(a, names)).join(", ")}` : ""}. Someone in it can add you again.</div>
        </Dialog>
      )}
    </Sheet>
  );
}
