// Messages: the channels, direct messages and mail the person is in, over `mini.messages` (docs/design/collaboration-framework.md).
// A list (kind filter, search, unread, last line) and the open thread (paged history, live messages, sends that wait
// offline, mentions, the portal's own "not delivered" lines), with a composer that suggests people after @, a members
// panel, and new conversations: a DM, a channel, or mail, to another portal too when the org exchanges mail outside it.
import { Fragment, type ComponentChildren, type RefObject } from "preact";
import { memo } from "preact/compat";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { AutoChunkSentinel, Button, Dialog, Empty, ErrorNote, Field, Icon, IconButton, MenuItem, Pill, Popover, Segmented, Select, Sheet, Spinner, TextArea, inShell, arrive, reducedMotion } from "@mini/kit";
import { BriefItems, Days, Facts, HeldStrip, LaterButton, MailMark, RECENT, TriageFirst, TriageMenu, TriageSum, TriageTabs, TriageUndo, TurnChip, ItemLinks, answerBody, lastWords, lineKey, shortWhen, triageEmpty, useKeep, type Keeper, GivingStrip, useBots, type BotLines,
  triageRows, useBriefThread, useHeldSend, useTriage, useTriageKeys, type Aside, type Attention, type Line, type Turn } from "@mini/briefs";
import type { ConversationHandle, MiniMessages } from "@mini/sdk";
import { addressParts, noticeText, userAddress, type Address, type ChatMessage, type Conversation, type ConversationKind, type MailItem, type Message } from "@mini/types";
import type { ItemLink } from "@mini/types/itemLink";
import * as api from "../portal";
import { mini, plainText, toPortalError } from "../host";
import { Avatar, SaysFound, confirmDialog, toast, useWidth } from "../kitx";
import { useSession, type Session } from "../session";
import { messagesFor } from "../messagesClient";
import { bare, plural, workspaceDisplayNames } from "../util";
import { findReference } from "../partnerShare";
import { ReceivedPartnerProposal } from "./ReceivedPartnerProposal";
import { goesOn } from "../messageRuns";
import { cameSince, firstNew, linesOver, newIsFurtherBack } from "../whereInLog";
import { OverLine, ToFirstNew, ToNewest } from "./PlaceInLog";
import "./messages.css";
import {
  KIND_LABEL, PAGE, addressLabel, byRecent, canWrite, conversationTitle, encodeMentions, filterConversations, lastLine, latestSeq,
  MAX_ITEMS, itemsWords, mentionPeople, mentionQuery, mergeOlder, oldestSeq, olderPage, outsideHosts, previewText, readSeqOf, resolveRecipient, rowKey, splitItems, suggest,
  unreadOf, upsert, viaWords, whoText, withItems, type KindFilter, type Names, type Person,
} from "@mini/sdk/conversations";
import { Reveal, Rows, Unread, useArrive, useFades, useShown } from "../moves";
import { useFold } from "../fold";
import { aboutWords, named, openItem, openLinked, titleRefusal, useItemDiscussions, type About, type ItemNames } from "../itemDiscussions";
import { SlashHint, usePageSearch } from "../pageSearch";
import { messageDesk } from "./messageBots";
import { asRead, GOT_IT } from "../sendTo";
import { tellRead } from "../waiting";
import { AwayInTalk } from "./AwayNote";
import { SentCard } from "./SendTo";
import { DraftItems, ItemPicker, MessageCards, itemsFull, sameItem } from "./MessageItems";
import { AddFromMessage, moveBetweenAdds, type AddTools, type PlaceOption } from "./FromMessage";
import { Answering, Answers, ReplyButton } from "./AnswerTo";
import { MessageText } from "./MessageText";
import { MarkChips, ReactButton } from "./MessageMarks";
import { canAnswer } from "../answering";
import { mayStart, mayWriteIn } from "../answerHere";
import { mayWriteTo, meOf } from "./answerParts";
import { canCorrect, isOwn, lastToCorrect } from "../changing";
import { useChanges } from "../useChanges";
import { ChangeButton, MessageEditor, askTakeBack } from "./ChangeMessage";
import type { Mark } from "../marks";
import { useMarks } from "../useMarks";
import { usePins } from "../usePins";
import { pollWords, type PollInput } from "../polls";
import { usePolls } from "../usePolls";
import { PollCard } from "./Poll";
import { AskPoll } from "./AskPoll";
import { OwnDialog, SendLater, WaitingStrip, type OwnTab } from "./OwnMessages";
import { GiveThanks } from "./GiveThanks";
import { thanks as readThanks } from "../thanksApi";
import { useOwnMessages, type OwnMessages } from "../useOwnMessages";
import { atText } from "../polls";
import { isGone, keptMessages, useKept, type KeptMessages } from "../keptMessages";
import { lookAgain, notReached } from "../reach";
import { onMissed } from "../missed";
import { NOTHING, unsentBook, unsentWords, useUnsent, type UnsentBook, type Written } from "../unsent";
import { PinnedMessages } from "./PinnedMessages";
import { useLinkedMessage } from "./LinkedMessage";
import { EveryoneHere, groupOf } from "./EveryoneHere";
import { RenameChannel, mayRename } from "./RenameChannel";
import { newestOf } from "../fromMessage";
import type { FoundMessage } from "../foundMessages";
import { useFoundMessages } from "../useFoundMessages";
import { FoundFoot, FoundHead, FoundRow } from "./FoundMessages";

/** Words for a failure; a missing grant says which one, since Portal reaches messages through its own capability. */
const explain = (e: unknown): string => {
  const p = toPortalError(e);
  if (p.code === "capability_not_granted" || p.code === "capability_not_declared") return "Portal is not allowed to use your team messages. Update or reinstall Portal from the Library and allow Team messages when it asks, then try again.";
  return p.message;
};
/** How long the portal may take before what is kept on this computer is shown, and how long until it is asked again after that. */
const WAIT_MS = 2_000, AGAIN_MS = 4_000;
/** Labs: conversations as briefs (@mini/briefs), Portal's own switch, followed live. */
export const BRIEF_SETTING = "labsMessagesBrief";
const briefOn = (settings: Record<string, unknown> | undefined | null): boolean => settings?.[BRIEF_SETTING] === true;
function useBriefLab(): boolean {
  const [on, setOn] = useState(() => { try { return briefOn(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (v) => setOn(briefOn(v as Record<string, unknown>))); } catch { return undefined; } }, []);
  return on;
}
/** One function for good that calls the newest `fn`, for a part that is drawn again only when what it is given changed. */
function useSteady<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
  const now = useRef(fn);
  now.current = fn;
  return useCallback((...args: A) => now.current(...args), []);
}
const NARROW = 720;
/** Before words that were written and not sent, in the list. */
const DRAFT = <span class="msg-row-draft">Draft: </span>;
/** Conversations whose last line is fetched for the list (channels and DMs; mail comes with it). */
const PREVIEWS = 30;
/** How far back a link to one message pages before giving up on it. */
const FIND_PAGES = 20;

/** Scrolls the log alone. `scrollIntoView` would also move what stands around it, and put the conversation's own name out of sight in a narrow window. */
function bringTo(log: HTMLElement, row: HTMLElement, where: "middle" | "nearest"): void {
  const box = log.getBoundingClientRect(), at = row.getBoundingClientRect();
  if (where === "middle") log.scrollTop += at.top - box.top - Math.max(0, (log.clientHeight - at.height) / 2);
  else if (at.top < box.top || at.height > log.clientHeight) log.scrollTop += at.top - box.top;
  else if (at.bottom > box.bottom) log.scrollTop += at.bottom - box.bottom;
}

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** What to call a conversation of this kind; a channel Mini keeps for an item is its discussion. */
const kindWord = (c: Pick<Conversation, "kind">, about: About | null | undefined): string => (about ? "Discussion" : KIND_LABEL[c.kind]);

const KIND_ICON: Record<ConversationKind, string> = { channel: "users", dm: "user", mail: "mail" };
/** What stands for a conversation: the person's face in a direct message, as everywhere else in the Portal; else its kind. */
function ConversationFace({ c, kind, title, me, item = false }: { c?: Conversation | undefined; kind: ConversationKind; title: string; me: Address; item?: boolean }) {
  const other = kind === "dm" ? c?.members.find((a) => a !== me) : undefined;
  if (other && title && addressParts(other)?.kind === "user") return <Avatar name={title} size={26} />;
  return <span class="msg-row-icon" aria-hidden="true"><Icon name={item ? "chat" : KIND_ICON[kind]} size={14} /></span>;
}

const conversationFocusKey = (c: Conversation) => JSON.stringify([
  c.org, c.id, c.kind, c.scope.kind, c.scope.id, c.scope.kind === "project" ? c.scope.workspaceId : undefined,
]);

/** Name an exact conversation scope using only the current Portal's visible tree, never a same-named neighbor. */
function conversationPlace(c: Conversation, s: Pick<Session, "account" | "org">): string | undefined {
  const { scope } = c;
  if (!s.account || !c.org || c.org.includes("/") || scope.kind === "org" ||
      (s.org.id !== c.org && s.org.id !== `${s.account}/${c.org}`)) return undefined;
  const one = <T extends { id: string; name: string }>(rows: readonly T[], raw: string): T | undefined => {
    if (!raw || raw.includes("/")) return undefined;
    const exact = rows.filter(row => row.id === raw || row.id === `${s.account}/${raw}`);
    const row = exact.length === 1 ? exact[0] : undefined;
    return row && typeof row.name === "string" && row.name.trim() ? row : undefined;
  };
  const workspaces = s.org.workspaces ?? [];
  const workspace = one(workspaces, scope.kind === "project" ? scope.workspaceId : scope.id);
  if (!workspace) return undefined;
  const alias = workspaceDisplayNames(workspaces).get(workspace.id);
  if (!alias && workspaces.some(w => w !== workspace && w.name === workspace.name)) return undefined;
  const workspaceName = alias ?? workspace.name;
  if (scope.kind === "workspace") return workspaceName;
  const projects = workspace.projects ?? [];
  const project = one(projects, scope.id);
  if (!project || projects.some(p => p !== project && p.name === project.name)) return undefined;
  return `${workspaceName} › ${project.name}`;
}


function throughReadMark(c: MailItem, reader: Address, seq: number): MailItem {
  return { ...c, mine: c.mine.map(m => m.address === reader && m.readSeq < seq
    ? { ...m, readSeq: seq, unread: Math.max(0, c.head - seq) }
    : m) };
}

// ---------------------------------------------------------------- the section

export function Messages() {
  const s = useSession();
  const org = bare(s.org.id);
  const me = `user:${s.me.user.id}` as Address;
  const msgs = useMemo(() => messagesFor(s), [s.account, org]);
  const brief = useBriefLab();
  // What this person saved, and what of theirs waits to go out: all of it, in every conversation.
  const own = useOwnMessages(s.account, org, !s.offline);
  const [ownOpen, setOwnOpen] = useState<OwnTab | null>(s.nav.params.waiting ? "later" : null);

  // People to mention, message and mail: the org's directory (members for a guest, who cannot read it).
  const [directory, setDirectory] = useState<Person[]>([]);
  useEffect(() => {
    let live = true;
    const fromMembers = () => s.people.filter((m) => m.status !== "removed").map((m) => ({ address: `user:${m.userId}` as Address, name: m.name || m.email, email: m.email }));
    api.people(org).then((list) => {
      if (!live) return;
      const emails = new Map(s.people.map((m) => [m.userId, m.email]));
      setDirectory(list ? list.map((p) => ({ address: `user:${p.userId}` as Address, name: p.name, email: p.email ?? emails.get(p.userId) })) : fromMembers());
    }, () => { if (live) setDirectory(fromMembers()); });
    return () => { live = false; };
  }, [org, s.people]);
  // Mail and DMs reach other portals only when the org exchanges mail outside it.
  const [outside, setOutside] = useState(false);
  useEffect(() => {
    let live = true;
    api.orgFederation(org).then((f) => { if (live) setOutside(!!f && f.portal.enabled && f.policy.enabled && f.policy.allow.length > 0); }, () => {});
    return () => { live = false; };
  }, [org]);

  // As the portal has them. `convs` below is what is shown: an item's discussion reads as that item, never as its channel's title.
  const [stored, setConvs] = useState<MailItem[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [extraNames, setExtraNames] = useState<Names>({});
  const names = useMemo(() => {
    const n: Names = { ...extraNames };
    for (const p of directory) n[p.address] ??= p.name;
    n[me] = s.me.user.name || s.me.user.email;
    return n;
  }, [directory, extraNames, me]);
  const learn = useCallback((more: Names | undefined) => { if (more && Object.keys(more).length) setExtraNames((n) => ({ ...n, ...more })); }, []);

  const [openId, setOpenId] = useState<string | null>(s.nav.params.conversation || null);
  const itemNames = useItemDiscussions(s, stored, openId), { describe } = itemNames;
  const drawLink = useCallback((link: ItemLink) => <LinkedItem link={link} names={itemNames} people={names} me={me} />, [itemNames, names, me]);
  const { convs, abouts } = useMemo(() => {
    const abouts = new Map<string, About>();
    const convs = stored.map((c) => {
      const about = describe(c);
      if (about) abouts.set(c.id, about);
      return named(c, about);
    });
    return { convs, abouts };
  }, [stored, describe]);

  const listRead = useRef(0);
  const book = useMemo(() => keptMessages(s.account, org, s.me.user.id), [s.account, org, s.me.user.id]);
  /** The list on show is the one kept on this computer: the portal has not answered yet. */
  const [fromKept, setFromKept] = useState(false);
  /** Counts what was corrected or taken back in conversations that are not open. */
  const [changes, setChanges] = useState(0);
  const [mailPreviewFailed, setMailPreviewFailed] = useState(false);
  const observedHeads = useMemo(() => new Map<string, number>(), [msgs, me]);
  const confirmedReads = useMemo(() => new Map<string, number>(), [msgs, me, s.account, org]);
  const activeReadScope = useRef<typeof confirmedReads>();
  useLayoutEffect(() => {
    activeReadScope.current = confirmedReads;
    return () => { activeReadScope.current = undefined; };
  }, [confirmedReads]);
  const load = useCallback(async () => {
    const read = ++listRead.current;
    try {
      const [list, mail] = await Promise.all([msgs.conversations(), msgs.mail.inbox().catch(() => undefined)]);
      if (read !== listRead.current) return;
      const last = new Map((mail ?? []).map(m => [m.id, m.last]));
      setMailPreviewFailed(!mail && list.some(c => c.kind === "mail" && !(c as MailItem).last));
      setConvs(list.map(c => {
        observedHeads.set(c.id, Math.max(c.head, observedHeads.get(c.id) ?? 0));
        const row = { ...c, last: (c as MailItem).last ?? last.get(c.id) };
        const ack = confirmedReads.get(c.id);
        if (ack === undefined) return row;
        // Do not redo the badge after a lagging read. Once a list has caught up, its member row is authoritative.
        if (readSeqOf(c, me) >= ack) { confirmedReads.delete(c.id); return row; }
        return throughReadMark(row, me, ack);
      }).sort(byRecent));
      setState("ready");
      setError("");
      setFromKept(false);
    } catch (e) {
      if (read !== listRead.current) return;
      const cut = notReached(e);
      if (cut) { lookAgain(); if (await showKept.current() || read !== listRead.current) return; }
      setError(explain(e)); setState((x) => (x === "ready" ? x : "error"));
    }
  }, [msgs, me, confirmedReads, observedHeads]);
  /** Shows the list kept on this computer in place of one that has not come. True when there is a list to read now. */
  const showKept = useRef(async () => false);
  showKept.current = async () => {
    // A list the portal gave stays, and says what went wrong unless the whole page does; a kept one is asked for again by itself.
    if (state === "ready") return fromKept;
    const owner = confirmedReads, kept = await book.list();
    if (!kept || activeReadScope.current !== owner) return false;
    for (const c of kept.rows) observedHeads.set(c.id, Math.max(c.head, observedHeads.get(c.id) ?? 0));
    learn(kept.names);
    setConvs((now) => (now.length ? now : kept.rows));
    setPreviews((now) => ({ ...kept.last, ...now }));
    setFromKept(true);
    setState("ready");
    setError("");
    return true;
  };
  useEffect(() => {
    if (state !== "loading") return;
    const timer = setTimeout(() => void showKept.current(), s.offline ? 0 : WAIT_MS);
    return () => clearTimeout(timer);
  }, [state, s.offline]);
  // The connection is back, or the portal answers its status and not yet this: read the list again.
  const cutOff = useRef(false);
  useEffect(() => {
    if (s.offline) { cutOff.current = true; return; }
    if (cutOff.current) { cutOff.current = false; void load(); }
    if (!fromKept) return;
    const timer = setInterval(() => void load(), AGAIN_MS);
    return () => clearInterval(timer);
  }, [s.offline, fromKept, load]);
  const retryScope = useRef<typeof confirmedReads>();
  const [retryingScope, setRetryingScope] = useState<typeof confirmedReads>();
  const retryingList = retryingScope === confirmedReads;
  const displayedListRead = listRead.current;
  const retryReadyList = async () => {
    if (state !== "ready" || (!error && !mailPreviewFailed) || activeReadScope.current !== confirmedReads ||
        retryScope.current === confirmedReads || displayedListRead !== listRead.current) return;
    retryScope.current = confirmedReads;
    setRetryingScope(confirmedReads);
    try { await load(); }
    finally {
      if (retryScope.current === confirmedReads) retryScope.current = undefined;
      if (activeReadScope.current === confirmedReads) setRetryingScope(undefined);
    }
  };
  useEffect(() => {
    setState("loading"); void load();
    return () => { listRead.current++; };
  }, [load]);

  // The last line of each channel and DM, fetched again only when its head moves.
  const [previews, setPreviews] = useState<Record<string, ChatMessage | undefined>>({});
  // Labs: the last few messages of each, for whose turn it is, read with the last line.
  const [recents, setRecents] = useState<Record<string, Message[]>>({});
  const fetched = useRef(new Map<string, number>());
  const few = useRef(1);
  few.current = brief ? RECENT : 1;
  const previewReads = useMemo(() => new Map<string, Promise<ChatMessage[]>>(), [msgs, brief]);
  // Turned on while Messages is open: one line of each is not enough, so they are read again.
  useLayoutEffect(() => { if (brief) fetched.current.clear(); }, [brief]);
  useEffect(() => {
    if (s.offline) return;
    let live = true;
    const few = brief ? RECENT : 1;
    const todo = convs.filter((c) => (brief || c.kind !== "mail") && c.head > 0 && fetched.current.get(c.id) !== c.head).slice(0, PREVIEWS);
    void (async () => {
      for (let i = 0; i < todo.length && live; i += 4) {
        const batch: Record<string, ChatMessage> = {};
        const pages: Record<string, Message[]> = {};
        let found = false;
        await Promise.all(todo.slice(i, i + 4).map(async (c) => {
          // A refresh of the list may leave this conversation's head unchanged. Keep one read for that exact head.
          const key = JSON.stringify([c.id, c.head]);
          let read = previewReads.get(key);
          if (!read) {
            read = (async () => {
              const h = msgs.open(c.id);
              try {
                return await h.history(Math.max(0, c.head - few), few);
              } finally { h.close(); }
            })().finally(() => previewReads.delete(key));
            previewReads.set(key, read);
          }
          try {
            const page = await read;
            const message = page.find(m => !m.pending && m.seq === c.head);
            if (live && message) {
              fetched.current.set(c.id, c.head);
              batch[c.id] = message;
              pages[c.id] = page.filter((m): m is Message => !m.pending);
              found = true;
            }
          } catch { /* A later list refresh may retry; an old request must not clear the current preview. */ }
        }));
        if (live && found) { setPreviews((before) => ({ ...before, ...batch })); if (brief) setRecents((before) => ({ ...before, ...pages })); }
      }
    })();
    return () => { live = false; };
  }, [convs, msgs, previewReads, brief, s.offline]);
  useKept({ book, msgs, rows: stored, last: previews, names, openId, changes, on: state === "ready" && !error && !fromKept && !s.offline });

  const pane = useRef<HTMLElement>(null);
  useShown(pane, openId ?? "none");
  const [focus, setFocus] = useState<string | null>(s.nav.params.message || null);
  type ListOrigin = { id: string; key: string; scope: typeof confirmedReads };
  const listOrigin = useRef<ListOrigin>();
  // A link (a mention in the inbox) while this section is already open: open its thread at the message.
  useEffect(() => {
    if (s.nav.params.conversation) {
      listOrigin.current = undefined;
      setOpenId(s.nav.params.conversation);
      setFocus(s.nav.params.message || null);
    }
    if (s.nav.params.waiting) setOwnOpen("later");
  }, [s.nav.params.conversation, s.nav.params.message, s.nav.params.waiting, s.nav.params.at]);
  const openIdRef = useRef(openId);
  openIdRef.current = openId;
  const convsRef = useRef(convs);
  convsRef.current = convs;

  // Live: a message anywhere in the org moves its conversation up and recounts what is unread.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const soon = () => {
      // A live change is newer than any snapshot already in flight, even before the debounced read begins.
      listRead.current++;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; void load(); }, 400);
    };
    const ours = (e: any) => (!e?.account || e.account === s.account) && bare(e?.orgId) === org;
    const offs: (() => void)[] = [];
    try {
      offs.push(mini.on("portal.message.created", (e: any) => {
        if (!ours(e)) return;
        const d = e.data ?? {};
        const id = d.conversation;
        const seq = Number(d.seq);
        if (typeof id !== "string" || !Number.isSafeInteger(seq) || seq <= 0) { soon(); return; }
        // Replays cannot move a row back or replace the line for a newer sequence, even within one render turn.
        if (seq < (observedHeads.get(id) ?? 0)) return;
        observedHeads.set(id, seq);
        const value = d.message as Message | undefined;
        const m = value?.conversation === id && value.seq === seq && typeof value.body === "string" ? value : undefined;
        const known = convsRef.current.some((c) => c.id === id);
        // Any live change invalidates an older list snapshot still in flight.
        listRead.current++;
        setConvs((list) => {
          const at = list.findIndex((c) => c.id === id);
          if (at < 0) return list;
          const c = list[at]!;
          const head = Math.max(c.head, seq);
          const mine = m
            ? c.mine.map((x) => {
              if (x.address !== me) return x;
              const readSeq = m.from === me || openIdRef.current === id ? Math.max(x.readSeq, head) : x.readSeq;
              return { ...x, readSeq, unread: Math.max(0, head - readSeq) };
            })
            : c.mine;
          const next = { ...c, head, mine, lastAt: Math.max(c.lastAt ?? 0, m?.at ?? Date.now()), ...(c.kind === "mail" && m && !m.notice ? { last: { id: m.id, seq: m.seq, from: m.from, at: m.at, preview: m.body.slice(0, 140), subject: m.subject ?? c.last?.subject } } : {}) };
          return [next, ...list.filter((_, i) => i !== at)].sort(byRecent);
        });
        if (m) { fetched.current.set(id, seq); setPreviews((p) => ({ ...p, [id]: m })); setRecents((p) => (p[id] ? { ...p, [id]: [...p[id].filter((x) => x.seq < m.seq), m].slice(-RECENT) } : p)); }
        // Known conversations with inline messages are already up-to-date; only refetch when new or missing inline payload.
        if (!known || !m) soon();
      }));
      offs.push(onMissed(s.account, org, () => {
        // What was corrected or taken back meanwhile is not told one by one: the lines and the kept copies are read again too.
        fetched.current.clear();
        book.missed();
        setChanges((n) => n + 1);
        soon();
      }));
      // The last line of a conversation was corrected or taken back: read it again.
      offs.push(mini.on("portal.event", (e: any) => {
        const id = e?.targetId;
        // Also when this person was added to one, or taken out of it: it comes into the list, or leaves it.
        if ((e?.action === "conversation.renamed" || e?.action === "conversation.members") && ours(e)) { soon(); return; }
        if (e?.action !== "message.changed" || !ours(e) || typeof id !== "string") return;
        // The open conversation reads the change itself, and is kept with it.
        if (id !== openIdRef.current) { book.forget(id); setChanges((n) => n + 1); }
        if (fetched.current.get(id) === undefined || Number(e.detail?.seq) <= fetched.current.get(id)! - few.current) return;
        fetched.current.delete(id);
        setConvs((list) => [...list]);
      }));
    } catch { /* no host events: the list refreshes when it is opened again */ }
    return () => { if (timer) clearTimeout(timer); offs.forEach((f) => f()); };
  }, [s.account, org, load, observedHeads, me, book]);

  const markedRead = useCallback((id: string, seq: number) => {
    if (activeReadScope.current !== confirmedReads) return;
    const through = Math.max(confirmedReads.get(id) ?? 0, seq);
    confirmedReads.set(id, through);
    setConvs(list => list.map(c => c.id === id ? throughReadMark(c, me, through) : c));
    tellRead(s, id, through);
  }, [me, confirmedReads]);

  const [kind, setKind] = useState<KindFilter>("all");
  const [q, setQ] = useState("");
  const [attention, setAttention] = useState<Attention>("all");
  useEffect(() => { if (!brief) setAttention("all"); }, [brief]);
  // Labs: whose turn each conversation is on, what waits for the reader, and what was put aside.
  const triage = useTriage({ on: brief, convs, recents, names, me, scope: `${s.account}/${org}/${me}`, workspace: mini.context?.workspace ?? "",
    onLost: () => toast("This device could not keep that. It lasts only until Messages closes.", "error") });
  // Labs: a line of the open conversation made into a task or an event, when the reader presses for it.
  const keep = useKeep(brief && !!openId, `${s.account}/${org}/${me}`, mini.context?.workspace ?? "", openId ?? "", (words) => toast(words));
  // Labs: lines given to a bot, as tasks on Board; Board keeps the work.
  const desk = useMemo(() => (brief ? messageDesk(s) : null), [brief, s.account, s.org.id, s.org.workspaces, mini.context?.workspace]);
  const bots = useBots({ on: brief, desk, wroteAt: triage.wroteAt, scope: `${s.account}/${org}/${me}`, workspace: mini.context?.workspace ?? "", say: (words) => toast(words) });
  const part = useMemo(() => (!brief ? convs : attention === "unread" && triage.place === "in" ? triage.inside.filter(c => unreadOf(c, me) > 0) : triageRows(triage, convs, attention, !!q.trim())),
    [brief, convs, attention, q, me, triage.standings, triage.place, triage.inside, triage.away]);
  const shown = useMemo(() => {
    // A reply subject is part of the preview, not the stable conversation title. Search and display use the same known head.
    const current = part.map(c => c.kind === "mail" && c.last && c.last.seq !== Math.max(c.head, observedHeads.get(c.id) ?? 0)
      ? { ...c, last: undefined } : c);
    return filterConversations(current, kind, q, names, me);
  }, [part, kind, q, names, me, observedHeads]);
  const [unreadScope, setUnreadScope] = useState<typeof confirmedReads>();
  const unreadOnly = !brief && unreadScope === confirmedReads;
  const unreadMatches = unreadOnly ? shown.map(c => {
    const own = c.mine.filter(r => r.address === me);
    const count = own[0]?.unread;
    if (own.length === 1 && count !== undefined && Number.isSafeInteger(count) && count >= 0) return { c, count };
    // A bot-only thread does not carry a person's unread count.
    if (!own.length && c.mine.length && !c.members.includes(me)) return { c, count: 0 };
    return { c, count: undefined };
  }) : [];
  const displayed = unreadOnly ? unreadMatches.flatMap(({ c, count }) => count && count > 0 ? [c] : []) : shown;
  const distinctPlaces = useMemo(() => {
    const groups = new Map<string, MailItem[]>();
    const rowCounts = new Map<string, number>();
    for (const c of displayed) {
      rowCounts.set(c.id, (rowCounts.get(c.id) ?? 0) + 1);
      const key = JSON.stringify([c.kind, conversationTitle(c, names, me)]);
      const group = groups.get(key) ?? [];
      group.push(c);
      groups.set(key, group);
    }
    const places = new Map<string, string>();
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const resolved = new Map<string, string[]>();
      for (const c of group) {
        const place = conversationPlace(c, { account: s.account, org: s.org });
        if (!place) continue;
        const ids = resolved.get(place) ?? [];
        ids.push(c.id);
        resolved.set(place, ids);
      }
      for (const [place, ids] of resolved) {
        if (ids.length === 1 && ids[0] && rowCounts.get(ids[0]) === 1) places.set(ids[0], place);
      }
    }
    return places;
  }, [displayed, me, names, s.account, s.org]);
  // Discussions of items stand apart under the conversations people started, folded until someone wants them. A search or a
  // filter shows what it found.
  const people = displayed.filter((c) => !abouts.has(c.id)), items = displayed.filter((c) => abouts.has(c.id));
  const filtering = !!q.trim() || unreadOnly || (brief && (attention !== "all" || triage.place !== "in"));
  const [itemsUnfolded, foldItems] = useFold("messages-items", items.some((c) => c.id === openId) || !people.length, openId ?? "");
  const itemsOpen = filtering || itemsUnfolded;
  // What was written, under the conversations the words name. A tab or a filter about reading is a question about conversations alone.
  const finding = useFoundMessages({ account: s.account, org, q, kind: kind === "all" ? undefined : kind, on: state === "ready" && !s.offline && !unreadOnly && (!brief || attention === "all") });
  const written = finding.found?.matches ?? [];
  useEffect(() => { if (finding.found) learn(finding.found.names); }, [finding.found]);
  const unreadCount = convs.filter((c) => unreadOf(c, me) > 0).length;
  const itemsUnread = items.reduce((n, c) => n + unreadOf(c, me), 0);
  const listed = itemsOpen ? [...people, ...items] : people;
  const unreadEmpty = !convs.length
    ? "No conversations loaded to check for unread messages."
    : unreadMatches.some(({ count }) => count === undefined) ? "Unread counts are unavailable for some matching conversations."
    : "No unread in the loaded conversations matching these filters.";
  // A guest reads what they are in and starts nothing, so nothing here offers it to them.
  const starts = mayStart(meOf(s));
  const [creating, setCreating] = useState<ConversationKind | null>(() => (!starts ? null : s.nav.params.to ? "dm" : s.nav.params.channel ? "channel" : null));
  // A follow-up from My requests (PTL-18) opens a new direct message to that person; the person still checks and sends it.
  const [startTo, setStartTo] = useState(s.nav.params.to ?? "");
  // A project's Home starts a channel for that project; the person still names it and creates it.
  const [startIn, setStartIn] = useState(s.nav.params.channel ?? "");
  useLayoutEffect(() => {
    if (!starts) return;
    if (s.nav.params.to) { setStartTo(s.nav.params.to); setCreating("dm"); }
    else if (s.nav.params.channel) { setStartIn(s.nav.params.channel); setCreating((was) => was ?? "channel"); }
  }, [s.nav]);
  const [rootRef, width] = useWidth<HTMLDivElement>();
  const narrow = width > 0 && width < NARROW;
  const open = convs.find((c) => c.id === openId);
  const listRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const slash = usePageSearch(searchRef);
  const retryInitialList = (event: MouseEvent) => {
    const search = searchRef.current;
    const doc = search?.ownerDocument;
    // The retry button disappears immediately. Keep deliberate keyboard focus in this list.
    if (event.detail === 0 && search?.isConnected && doc?.activeElement === event.currentTarget && doc.hasFocus()) {
      search.focus({ preventScroll: true });
    }
    setState("loading");
    void load();
  };
  const clearListFilters = (event: MouseEvent) => {
    const field = searchRef.current;
    const doc = field?.ownerDocument;
    if (event.detail === 0 && doc && doc.activeElement === event.currentTarget && doc.hasFocus()) field.focus();
    setQ("");
    setKind("all");
    setUnreadScope(undefined);
    setAttention("all");
    triage.setPlace("in");
  };
  const listReturn = useRef<{ doc: Document; scope: typeof confirmedReads; origin?: ListOrigin; keyboard: boolean }>();
  const backToList = (event: MouseEvent) => {
    const button = event.currentTarget;
    const doc = button instanceof HTMLButtonElement ? button.ownerDocument : undefined;
    const from = listOrigin.current;
    const origin = from?.id === openId && from.scope === confirmedReads ? from : undefined;
    const keyboard = event.detail === 0 && doc?.activeElement === button;
    listReturn.current = doc?.hasFocus() && (keyboard || (event.detail > 0 && origin))
      ? { doc, scope: confirmedReads, origin, keyboard }
      : undefined;
    listOrigin.current = undefined;
    setOpenId(null);
  };
  useLayoutEffect(() => {
    const next = listReturn.current;
    listReturn.current = undefined;
    const list = listRef.current;
    if (!next || !narrow || openId || creating || !list || next.scope !== confirmedReads ||
      next.scope !== activeReadScope.current || list.ownerDocument !== next.doc || !next.doc.hasFocus()) return;
    const active = next.doc.activeElement;
    if (active && active !== next.doc.body && active !== next.doc.documentElement) return;
    const origin = next.origin;
    const current = origin && state === "ready" &&
      shown.find(c => c.id === origin.id && conversationFocusKey(c) === origin.key);
    const rows = current ? Array.from(list.querySelectorAll<HTMLButtonElement>("button[data-conversation]"))
      .filter(button => button.dataset.conversation === current.id) : [];
    if (next.keyboard) {
      (rows[0] ?? searchRef.current)?.focus();
      return;
    }
    // Pointer Back remounts the compact list. Reveal only the surviving original row, without moving focus.
    const row = rows.length === 1 ? rows[0] : undefined;
    const scroller = row?.closest<HTMLElement>(".msg-rows");
    if (!row || !scroller || !list.contains(scroller)) return;
    const box = scroller.getBoundingClientRect();
    if (!box.height) return;
    const item = row.getBoundingClientRect();
    if (item.top < box.top) scroller.scrollTop += item.top - box.top;
    else if (item.bottom > box.bottom) scroller.scrollTop += item.bottom - box.bottom;
  }, [narrow, openId, creating, confirmedReads, shown, state]);

  const forwardFocus = useRef<{ root: HTMLElement; origin: ListOrigin }>();
  useLayoutEffect(() => {
    const next = forwardFocus.current;
    forwardFocus.current = undefined;
    if (!next || !narrow || creating || !open || !next.root.isConnected || listOrigin.current !== next.origin ||
        next.origin.scope !== activeReadScope.current || open.id !== next.origin.id ||
        conversationFocusKey(open) !== next.origin.key) return;
    const doc = next.root.ownerDocument;
    if (!doc.hasFocus() || (doc.activeElement && doc.activeElement !== doc.body && doc.activeElement !== doc.documentElement)) return;
    // The row is replaced in a narrow pane. Land on the reader now, not on an action or a delayed history receipt.
    next.root.querySelector<HTMLElement>(".msg-log")?.focus({ preventScroll: true });
  }, [narrow, creating, open]);
  const pick = (id: string, from?: Conversation, event?: MouseEvent) => {
    listReturn.current = undefined;
    const origin = from ? { id, key: conversationFocusKey(from), scope: confirmedReads } : undefined;
    listOrigin.current = origin;
    const source = event?.currentTarget;
    const root = narrow && event?.detail === 0 && source instanceof HTMLButtonElement &&
      source.ownerDocument.activeElement === source && source.ownerDocument.hasFocus() ? source.closest<HTMLElement>(".msg-root") : null;
    forwardFocus.current = root && origin ? { root, origin } : undefined;
    setOpenId(id);
    setFocus(null);
  };
  /** Labs: the question pressed on the way in, so the conversation opens at it and not at its end. */
  const landing = useRef<{ id: string; message: string; line?: { start: number } }>();
  const openLine = (id: string, at: { message: string; line: { start: number } } | null, event: MouseEvent) => {
    landing.current = at ? { id, ...at } : undefined;
    pick(id, convs.find(c => c.id === id), event);
  };
  const openQuestion = (id: string, event: MouseEvent) => {
    const ask = triage.standings.get(id)?.ask;
    landing.current = ask ? { id, message: ask.message, line: ask.line } : undefined;
    pick(id, convs.find(c => c.id === id), event);
  };
  const rootEl = useRef<HTMLDivElement | null>(null);
  const setRoot = useCallback((el: HTMLDivElement | null) => { rootEl.current = el; rootRef(el); }, [rootRef]);
  // Labs: puts one aside and goes back to what is left, the keyboard on the row that takes its place.
  const putAside = (c: MailItem, how: Aside["how"], until?: number) => {
    keys.leaving(c.id);
    triage.put(c, how, until);
    if (openIdRef.current === c.id) { listOrigin.current = undefined; setOpenId(null); }
  };
  const shownIds = listed.map(c => c.id);
  const keys = useTriageKeys({ on: brief, root: () => rootEl.current, ids: shownIds, openId, blocked: !!creating, onDone: (id) => {
    const c = convs.find(x => x.id === id);
    if (!c || triage.away.get(id)?.how === "done") return false;
    putAside(c, "done");
    return true;
  } });
  /** The conversation just started, until its message box has taken the keyboard. */
  const writeIn = useRef<string | null>(null);
  // The keyboard waits on the messages while that is read: left on nothing, it would be given to what stands nearest.
  useLayoutEffect(() => {
    if (writeIn.current && writeIn.current === openId) pane.current?.querySelector<HTMLElement>(".msg-log")?.focus({ preventScroll: true });
  }, [openId]);
  const opened = (c: Conversation) => {
    learn(c.names);
    setConvs((list) => (list.some((x) => x.id === c.id) ? list : [c as MailItem, ...list]));
    pick(c.id);
    void load();
  };
  const dm = async (a: Address) => {
    if (a === me) return;
    try { opened(await msgs.create({ kind: "dm", members: [a] })); } catch (e) { toast(explain(e), "error"); }
  };

  const focusConversationByKey = (event: KeyboardEvent) => {
    const key = event.key;
    const edge = key === "Home" || key === "End";
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey ||
        event.metaKey || event.shiftKey || (!edge && key !== "ArrowDown" && key !== "ArrowUp")) return;
    const source = event.target;
    if (!(source instanceof HTMLButtonElement) || !source.matches(".msg-row") ||
        source.ownerDocument.activeElement !== source || !source.ownerDocument.hasFocus()) return;
    const list = source.parentElement?.parentElement;
    if (!list || list !== event.currentTarget) return;
    // Rows only: the arrows pass over the line above the discussions of items, which is a Tab stop of its own.
    const rows = [...list.querySelectorAll<HTMLButtonElement>(":scope > li > button.msg-row:not(:disabled)")];
    const next = edge ? rows.at(key === "Home" ? 0 : -1) : rows[rows.indexOf(source) + (key === "ArrowDown" ? 1 : -1)];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };
  // The list is one Tab stop, so Tab goes from the search to the open conversation past any number of rows: the row last
  // focused, else the open conversation, else the first. The arrows above move between rows.
  const [rowStop, setRowStop] = useState<string | null>(null);
  const whose = JSON.stringify([s.account, org, me]);
  const unsentHere = useUnsent(unsentBook(whose));
  /** The found message last opened, so its row stays marked. */
  const [lookedAt, setLookedAt] = useState<string | null>(null);
  const tabStop = [rowStop, openId].find((id) => id && (listed.some((c) => c.id === id) || written.some((m) => m.id === id))) ?? listed[0]?.id ?? written[0]?.id;
  const writtenIn = (m: FoundMessage) => {
    const c = convs.find((x) => x.id === m.conversation), about = c && abouts.get(c.id);
    if (!c) return m.title && `in ${m.title}`;
    const name = about ? about.name ?? "a discussion" : conversationTitle(c, names, me);
    // Between two people the writer already says which conversation it is.
    if (c.kind === "dm" && c.members.length === 2) return m.from === me ? `to ${name}` : "";
    return `in ${c.kind === "channel" && !about ? "# " : ""}${name}`;
  };
  const row = (c: MailItem) => {
    const unread = unreadOf(c, me);
    const title = conversationTitle(c, names, me), about = abouts.get(c.id);
    // A live head can be known before its excerpt arrives, even when a list refresh reports an older head.
    const head = Math.max(c.head, observedHeads.get(c.id) ?? 0);
    const mail = c.kind === "mail" && c.last?.seq === c.head ? c.last : undefined;
    const cached = previews[c.id];
    const message = cached && !cached.pending && cached.seq === c.head && cached.conversation === c.id ? cached : undefined;
    const chip = brief ? (!triage.away.has(c.id) && bots.chipOf(c.id)) || triage.chipOf(c) : null;
    const sent = message && !message.pending ? message : undefined;
    // Unsent words come before what was last said, unless somebody has written something new.
    const mine = c.id !== openId && !unread ? unsentHere.get(c.id) : undefined;
    const line = mine ? unsentWords(mine) : c.head !== head ? "" : brief && sent ? lastLine(asRead(lastWords(sent)), names, me) : mail ? `${whoText(mail.from, names, me)}: ${previewText(mail.preview, names)}` : lastLine(message && asRead(message), names, me);
    const remote = c.members.some((a) => addressParts(a)?.host);
    const place = distinctPlaces.get(c.id);
    // The app goes before the last words, so the item's own name has the line above to itself. Not beside "Your reply": the two
    // left no room for the words that wait for it.
    const app = about && <><span class="msg-row-app">{about.app}</span>{" · "}</>;
    return (
      <li key={c.id}>
        <button type="button" class="msg-row" data-conversation={c.id} tabIndex={c.id === tabStop ? 0 : -1} onFocus={() => setRowStop(c.id)} aria-current={c.id === openId ? "true" : undefined} data-unread={unread ? "" : undefined} onClick={e => pick(c.id, c, e)}
          aria-label={`${kindWord(c, about)}: ${title}${place ? `, ${place}` : ""}${unread ? `, ${unread} unread` : ""}${chip ? `. ${chip.words}` : ""}${line ? `. ${mine ? "Draft: " : ""}${line}` : ""}`}>
          {brief && c.kind === "mail" && sent && !sent.notice ? <MailMark from={sent.from} names={names} me={me} /> : <ConversationFace c={c} kind={c.kind} title={title} me={me} item={!!about} />}
          <span class="msg-row-main">
            <span class="msg-row-top">
              <span class="msg-row-title ell">{about ? about.name ?? "Discussion" : c.kind === "channel" ? `# ${title}` : title}</span>
              {remote && <Icon name="globe" size={12} color="var(--muted)" />}
              <span class="msg-row-time num">{c.head > 0 ? shortWhen(c.lastAt) : ""}</span>
            </span>
            {place && <small class="msg-row-place muted ell" title={place}>{place}</small>}
            {chip ? <span class="brief-sub"><TurnChip turn={chip.kind}>{chip.words}</TurnChip><span class="msg-row-line ell">{mine && DRAFT}{c.kind === "dm" && line.startsWith(`${title}: `) ? line.slice(title.length + 2) : line}</span></span>
              : <span class="msg-row-line ell">{mine ? DRAFT : app}{line || (head > 0 ? " " : "No messages yet")}</span>}
          </span>
          <Unread n={unread} />
        </button>
      </li>
    );
  };
  const noneWords = unreadOnly ? unreadEmpty : (brief && triageEmpty(triage, attention, kind !== "all" || !!q.trim() || attention !== "all")) || (finding.busy ? "Nothing matches by name. Looking in messages…" : "Nothing matches these filters.");
  // The rows a search or a filter left changed without a word for someone who does not see them.
  const foundWords = state !== "ready" || error || finding.failed || !(filtering || kind !== "all") ? ""
    : [displayed.length && plural(displayed.length, "conversation"), written.length && plural(written.length, "message")].filter(Boolean).join(" and ");
  // With no conversation at all there is nothing to search or sort.
  const nothingYet = state === "ready" && !error && !convs.length && !q.trim() && !unreadOnly && kind === "all";
  const list = (
    <section ref={listRef} class="msg-list" aria-label="Conversations">
      <div class="msg-list-head">
        {/* As on every page: in the shell the tab already says where this is, so the title is there for a screen reader alone. */}
        <h1 class={inShell() ? "sr-only" : "msg-h1 t-head"}>Messages</h1>
        {!brief && state === "ready" && convs.length > 0 && <span class="muted msg-sum">{unreadCount ? <><span class="num">{unreadCount}</span> unread</> : "Nothing unread"}</span>}
        {brief && convs.length > 0 && <TriageSum t={triage} />}
        {(!!own.saved?.length || !!own.later?.length) && <span class="own-open"><IconButton icon="bookmark" label={own.later?.some((x) => x.failed) ? "Saved and waiting messages, one was not sent" : "Saved and waiting messages"} haspopup="dialog" expanded={!!ownOpen} onClick={() => setOwnOpen(own.later?.some((x) => x.failed) || !own.saved?.length ? "later" : "saved")} /></span>}
        {/* With nothing here yet, "Start a conversation" below is the one to press. */}
        {starts && <Button size="sm" kind={state === "ready" && !error && !convs.length ? undefined : "primary"} icon="plus" onClick={() => setCreating("dm")}>New</Button>}
      </div>
      {!nothingYet && <div class="msg-list-tools" role="search">
        <div class="msg-search-row">
          <span class="msg-search"><Icon name="search" size={14} /><input ref={searchRef} class="inp" type="search" aria-label="Search conversations and messages" title="Search titles, members and what was written" placeholder="Search" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />{slash && q === "" && <SlashHint what="search conversations" within />}</span>
          {brief && <TriageMenu t={triage} bots={bots} convs={convs} kind={kind} onKind={setKind} onPlace={() => { setAttention("all"); setKind("all"); }} />}
          {!brief && <Button size="sm" pressed={unreadOnly}
            onClick={() => setUnreadScope(scope => scope === confirmedReads ? undefined : confirmedReads)}>Unread</Button>}
        </div>
        {brief ? convs.length > 0 && <TriageTabs t={triage} value={attention} unread={triage.inside.filter(c => unreadOf(c, me) > 0).length} onChange={setAttention} />
          : <Segmented<KindFilter> kind="choice" label="Show" value={kind} onChange={setKind} items={[{ value: "all", label: "All" }, { value: "channel", label: "Channels" }, { value: "dm", label: "Direct" }, { value: "mail", label: "Mail" }]} />}
      </div>}
      <SaysFound text={foundWords ? `${foundWords} found` : state === "ready" && !error && !finding.failed && !displayed.length && !written.length && (convs.length || unreadOnly) ? noneWords : ""} />
      {state === "loading" && <p class="msg-note"><Spinner /> Loading your conversations</p>}
      {state === "error" && <div class="msg-note"><ErrorNote error={error} /><Button size="sm" onClick={retryInitialList}>Try again</Button></div>}
      {state === "ready" && error && !s.offline && <div class="msg-note"><ErrorNote error={error} />
        <Button size="sm" disabled={retryingList} onClick={() => void retryReadyList()}>{retryingList ? "Checking conversations…" : "Retry conversations"}</Button>
      </div>}
      {state === "ready" && !error && mailPreviewFailed && <div class="msg-note">
        <p role="status">Mini couldn’t check some mail previews. You can still open your conversations.</p>
        <Button size="sm" disabled={retryingList} onClick={() => void retryReadyList()}>
          {retryingList ? "Checking mail previews…" : "Retry mail previews"}
        </Button>
      </div>}
      {state === "ready" && !error && !displayed.length && !written.length && !finding.failed && (
        convs.length || unreadOnly
          ? <div class="msg-note">
            <span>{noneWords}</span>
            <Button size="sm" onClick={clearListFilters}>Clear filters</Button>
          </div>
          : <Empty icon="mail" title="No conversations yet" {...(starts ? { sub: "Message someone in your organisation, start a channel or send mail.", action: <Button kind="primary" onClick={() => setCreating("dm")}>Start a conversation</Button> } : { sub: "Conversations a teammate adds you to are listed here. You can read them as a guest, but not write." })} />
      )}
      {state === "ready" && (displayed.length > 0 || written.length > 0) && (
        <Rows keys={[...(items.length ? [...people.map((c) => c.id), "about-items", ...(itemsOpen ? items : []).map((c) => c.id)] : listed.map((c) => c.id)), ...(written.length ? ["messages", ...written.map((m) => m.id)] : [])]} view={JSON.stringify([kind, unreadOnly, ...(brief ? [attention, triage.place] : [])])} class="msg-rows" data-grouped={items.length ? "" : undefined} onKeyDown={focusConversationByKey}>
          {people.map(row)}
          {items.length > 0 && <li key="about-items" class="msg-group">
            {filtering ? <span class="msg-group-head">About items</span> : <button type="button" class="msg-group-head" aria-expanded={itemsOpen} onClick={foldItems}
              aria-label={`About items, ${items.length} discussion${items.length === 1 ? "" : "s"}${itemsUnread ? `, ${itemsUnread} unread` : ""}`}>
              <Icon name={itemsOpen ? "down" : "right"} size={12} />About items<span class="num">{items.length}</span>
              {!itemsOpen && <Unread n={itemsUnread} />}
            </button>}
          </li>}
          {itemsOpen && items.map(row)}
          {written.length > 0 && <FoundHead key="messages" n={written.length} more={!!finding.found?.more} />}
          {written.map((m) => <FoundRow key={m.id} m={m} asked={finding.asked} names={names} me={me} place={writtenIn(m)} when={shortWhen(m.at)} current={openId === m.conversation && lookedAt === m.id}
            tab={m.id === tabStop} onFocus={() => setRowStop(m.id)} onOpen={() => { pick(m.conversation, convs.find((c) => c.id === m.conversation)); setFocus(m.id); setLookedAt(m.id); }} />)}
        </Rows>
      )}
      {state === "ready" && (displayed.length > 0 || written.length > 0 || finding.failed) && <FoundFoot f={finding} />}
      {brief && <TriageUndo t={triage} />}
    </section>
  );

  // The same from one drawing to the next, so the open conversation is drawn again only for something of its own.
  const noKeep = useRef(keep), focused = useCallback(() => setFocus(null), []), left = useCallback(() => { setOpenId(null); void load(); }, [load]);
  const goBack = useSteady(backToList), writeTo = useSteady(dm);
  const thread = openId ? (
    <ItemLinks.Provider value={drawLink}><OpenThread key={openId} brief={brief} own={own} onOwn={setOwnOpen} keep={brief ? keep : noKeep.current} {...(desk ? { botLines: bots.lines(openId) } : {})} turn={triage.turnOf(openId)} land={landing.current?.id === openId ? landing.current : undefined}
      aside={brief && open ? { is: triage.away.get(openId), put: (how, until) => putAside(open, how, until), back: () => triage.back(open) } : undefined} box={pane} id={openId} summary={stored.find((c) => c.id === openId)} describe={describe} writeIn={writeIn} msgs={msgs} me={me} receiptTarget={whose} contextOwner={confirmedReads}
      kept={book} names={names} learn={learn} directory={directory} focus={focus}
      onFind={setFocus} onFocused={focused} onRead={markedRead} onBack={narrow ? goBack : undefined} {...(starts ? { onDm: writeTo } : {})}
      onLeft={left} onChanged={load} /></ItemLinks.Provider>
  ) : (
    <div class="msg-thread msg-thread-empty">{brief && state === "ready" && convs.length
      ? <TriageFirst t={triage} convs={convs} names={names} me={me} bots={bots} onLine={openLine} onAsk={openQuestion} onOpen={(id, e) => pick(id, convs.find(c => c.id === id), e)} onTheirs={() => { setKind("all"); setQ(""); setAttention("theirs"); }} />
      : state === "ready" && !error && !convs.length
      ? <p class="muted msg-none">Conversations you {starts ? "start or are" : "are"} added to open here.</p>
      : <Empty icon="mail" title="Pick a conversation" {...(starts ? { sub: "Choose one from the list, or start a direct message, a channel or mail.", action: <Button onClick={() => setCreating("dm")}>New conversation</Button> } : { sub: "Choose one from the list to read it." })} />}</div>
  );

  return (
    <div ref={setRoot} class="msg-root" data-brief={brief ? "" : undefined} data-narrow={narrow ? "" : undefined}>
      {narrow ? (openId ? thread : list) : <>{list}{thread}</>}
      {ownOpen && <OwnDialog start={ownOpen} own={own} names={names} me={me} people={directory} onClose={() => setOwnOpen(null)}
        placeOf={(id) => { const c = convs.find((x) => x.id === id); return c && `${c.kind === "channel" && !abouts.has(id) ? "# " : ""}${conversationTitle(c, names, me)}`; }}
        onOpen={(id, message) => { pick(id, convs.find((c) => c.id === id)); if (message) setFocus(message); }} />}
      {creating && <NewConversation initial={creating} initialTo={startTo} initialProject={startIn} msgs={msgs} me={me} directory={directory} outside={outside} onClose={() => { setCreating(null); setStartTo(""); setStartIn(""); }}
        onOpened={(c, write) => { if (write) writeIn.current = c.id; setCreating(null); setStartTo(""); setStartIn(""); opened(c); }}
        onSentWithoutThread={() => { setCreating(null); setStartTo(""); setStartIn(""); toast("Mail was sent, but its conversation could not open. Look for it in Messages."); void load(); }} onQueued={() => { setCreating(null); setStartTo(""); setStartIn(""); toast("Your mail waits to be sent: it goes out once the portal can be reached."); }} />}
    </div>
  );
}

// ---------------------------------------------------------------- one thread

/** The stored relation belongs to this Mail log, not to another message with its subject. */
function noticeOriginal(notice: ChatMessage, items: readonly ChatMessage[], conversation: string): Message | undefined {
  if (!notice.notice || notice.conversation !== conversation || !notice.replyTo || notice.replyTo !== notice.notice.message) return;
  const rows = items.filter((m): m is Message => !m.pending && m.id === notice.replyTo);
  const original = rows.length === 1 ? rows[0] : undefined;
  return original && !original.notice && original.conversation === conversation && original.seq < notice.seq ? original : undefined;
}

interface ThreadAside { is?: Aside; put: (how: Aside["how"], until?: number) => void; back: () => void }

function Thread({ brief, own, onOwn, keep, botLines, turn, land, aside, box, id, summary, describe, writeIn, msgs, me, receiptTarget, contextOwner, kept, names, learn, directory, focus, onFind, onFocused, onRead, onBack, onDm, onLeft, onChanged }: {
  brief: boolean; /** What this person saved and has waiting, and the dialog with it. */ own: OwnMessages; onOwn: (tab: OwnTab) => void; keep: Keeper; botLines?: BotLines; turn: Turn | null; land?: { message: string; line?: { start: number } }; aside?: ThreadAside;
  writeIn: { current: string | null };
  /** The pane's own element: it settles when another conversation is opened. */
  box: RefObject<HTMLElement>;
  receiptTarget: string;
  contextOwner: object;
  /** What a channel is about, when Mini keeps it for an item. */
  describe: (c: Conversation) => About | null;
  /** What is kept on this computer, shown while the portal gives no answer. */
  kept: KeptMessages;
  id: string; summary?: MailItem; msgs: MiniMessages; me: Address; names: Names; learn: (n?: Names) => void; directory: Person[];
  focus: string | null; /** Goes to one message of this conversation, loading back to it. */ onFind: (id: string) => void; onFocused: () => void; onRead: (id: string, seq: number) => void; onBack?: (event: MouseEvent) => void; onDm?: (a: Address) => void;
  onLeft: () => void; onChanged: () => void;
}) {
  const s = useSession();
  const [renaming, setRenaming] = useState(false);
  const displayedOwner = useRef(contextOwner);
  displayedOwner.current = contextOwner;
  const placeReceipt = useRef<{ owner: object; key: string }>();
  const [stored, setConv] = useState<Conversation | null>(summary ?? null);
  const about = useMemo(() => stored && describe(stored), [stored, describe]);
  const conv = useMemo(() => stored && named(stored, about), [stored, about]);
  const [items, setItems] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState("");
  const [more, setMore] = useState(false);
  const [older, setOlder] = useState(false);
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [readSeq, setReadSeq] = useState(summary ? readSeqOf(summary, me) : 0);
  const [membersOpen, setMembersOpen] = useState(false);
  // Somebody gave the channel another name: the list hears of it, and the conversation that is open goes by the list.
  useEffect(() => {
    const listed = summary?.kind === "channel" && summary.title;
    if (listed) setConv((c) => (c?.id === id && c.title !== listed ? { ...c, title: listed } : c));
  }, [summary?.title]);
  const [highlight, setHighlight] = useState<string | null>(null);
  const handle = useRef<ConversationHandle | null>(null);
  const log = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  /** How far this person had read when they opened the conversation, or last looked away from it: what came after is new, also once it is marked as read. */
  const [newFrom, setNewFrom] = useState(0);
  const placed = useRef(false);
  /** Where the log was last put or scrolled to; and, until the reader scrolls, where it was put to show the new ones. */
  const top = useRef(0), tall = useRef(""), slipped = useRef(false), atNew = useRef<number | null>(null);
  const allRead = useRef(true);
  /** The reader is further up than the end: the newest message there was then, and whether it is out of sight. */
  const [up, setUp] = useState<{ seq: number; far: boolean } | null>(null);
  const scrollVersion = useRef(0);
  const prependFrame = useRef(0);
  const [attempt, setAttempt] = useState(0);
  /** What is on show came from this computer and not from the portal yet; `none` when nothing of it is kept. */
  const [fromKept, setFromKept] = useState<null | { none: boolean; more: boolean }>(null);
  const [asked, setAsked] = useState(0);
  const [olderFailed, setOlderFailed] = useState(false);
  const pausedHistory = useRef<ConversationHandle>();

  /** The conversation as the portal has it, with the newest page of it. */
  const take = (h: ConversationHandle, owner: object, c: Conversation, page: ChatMessage[]) => {
    placeReceipt.current = c.id === id ? { owner, key: conversationFocusKey(c) } : undefined;
    learn(c.names);
    setConv(c);
    setReadSeq(readSeqOf(c, me));
    setNewFrom(c.mine.some(m => m.address === me) ? readSeqOf(c, me) : 0);
    const oldest = oldestSeq(page);
    // What was kept from before this page is read again when the reader goes back to it.
    setItems((l) => page.reduce(upsert, l.filter((m) => m.pending || m.seq >= oldest)));
    setMore(oldest > 1 && Number.isFinite(oldest));
    setFromKept(null);
    setStatus("ready");
  };
  /** Shows what is kept of it, with what waits to be sent there. False when not even who is in it is known. */
  const showKept = async (h: ConversationHandle): Promise<boolean> => {
    const [k, waiting] = await Promise.all([kept.thread(id), msgs.pending().catch(() => [])]);
    if (handle.current !== h || shown.current) return true;
    const c = k?.conv ?? summary;
    if (!c) return false;
    shown.current = true;
    if (k) learn(k.names);
    setConv(c);
    // Who has read how far is newer in the list than in the copy.
    const read = Math.max(readSeqOf(c, me), summary ? readSeqOf(summary, me) : 0);
    setReadSeq(read);
    setNewFrom(read);
    setItems((l) => [...(k?.items ?? []), ...waiting.filter((m) => m.conversation === id)].reduce(upsert, l));
    setMore(false);
    setFromKept({ none: !k, more: !!k?.more });
    setStatus("ready");
    return true;
  };
  /** Something of it is on show, from the portal or from this computer. */
  const shown = useRef(false);

  useEffect(() => {
    let live = true;
    const h = msgs.open(id);
    const owner = displayedOwner.current;
    shown.current = false;
    setFromKept(null);
    placeReceipt.current = undefined;
    pausedHistory.current = undefined;
    setOlderFailed(false);
    handle.current = h;
    setStatus("loading"); setError(""); setItems([]); setOlder(false);
    placed.current = false;
    const offs = [
      h.subscribe("message", (m) => {
        // Read as it comes in, at the end and in sight: it is not where new messages start.
        if (allRead.current && stick.current && document.visibilityState !== "hidden") setNewFrom(from => Math.max(from, m.pending ? 0 : m.seq));
        setItems((l) => upsert(l, m));
      }),
      h.subscribe("error", (f) => setFailed((x) => ({ ...x, [f.clientId]: plainText(f.error.message) }))),
    ];
    void (async () => {
      try {
        const [c, page] = await Promise.all([msgs.get(id), h.history(undefined, PAGE)]);
        if (!live) return;
        shown.current = true;
        take(h, owner, c, page);
      } catch (e) {
        if (!live) return;
        if (isGone(e)) kept.forget(id);
        else if (notReached(e)) { lookAgain(); if (await showKept(h) || !live) return; }
        setError(explain(e)); setStatus("error");
      }
    })();
    return () => { live = false; handle.current = null; offs.forEach((f) => f()); h.close(); };
  }, [id, msgs, attempt]);
  // Somebody was added or taken out: who is in it is read again. Whoever was taken out themselves reads it no more, here or from the copy.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const look = async () => {
      timer = undefined;
      const h = handle.current;
      try {
        const c = await msgs.get(id);
        if (!h || handle.current !== h || !shown.current) return;
        learn(c.names);
        setConv(c);
      } catch (e) {
        if (!h || handle.current !== h || !isGone(e)) return;
        kept.forget(id);
        setMembersOpen(false); setConv(null); setItems([]); setFromKept(null); setError(explain(e)); setStatus("error");
      }
    };
    let off: (() => void) | undefined;
    try {
      off = mini.on("portal.event", (e: any) => {
        if (e?.action === "conversation.members" && e.targetId === id && (!e.account || e.account === s.account)) timer ??= setTimeout(() => void look(), 200);
      });
    } catch { /* no host events: it is read when the conversation is opened again */ }
    return () => { clearTimeout(timer); off?.(); };
  }, [id, msgs, s.account]);
  useEffect(() => {
    if (status !== "loading") return;
    const timer = setTimeout(() => { const h = handle.current; if (h) void showKept(h); }, s.offline ? 0 : WAIT_MS);
    return () => clearTimeout(timer);
  }, [status, s.offline]);
  // A copy is on show and the portal can be asked again: its own takes the copy's place, with the page and the message box left as they are.
  useEffect(() => {
    if (!fromKept || s.offline) { setAsked(0); return; }
    let live = true;
    const h = handle.current, owner = displayedOwner.current;
    const timer = setTimeout(async () => {
      if (!h) return;
      try {
        const [c, page] = await Promise.all([msgs.get(id), h.history(undefined, PAGE)]);
        if (live && handle.current === h) take(h, owner, c, page);
      } catch (e) {
        if (!live) return;
        if (notReached(e)) { lookAgain(); setAsked((n) => n + 1); return; }
        if (isGone(e)) kept.forget(id);
        setItems([]); setFromKept(null); setError(explain(e)); setStatus("error");
      }
    }, asked ? AGAIN_MS : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [fromKept, s.offline, asked]);
  /** The portal's own, not a copy: what is asked of the portal waits for that. */
  const live = status === "ready" && !fromKept;
  useEffect(() => { if (live && stored?.id === id && !s.offline) kept.keepThread(id, stored, items, names, more); }, [live, kept, stored, items, more, s.offline]);

  // What is held now, for paging back several times in a row (a link to an old message) without a render in between.
  const held = useRef<ChatMessage[]>([]);
  held.current = items;
  const olderFlight = useRef<{ handle: ConversationHandle; page: Promise<ChatMessage[] | null> }>();
  const loadOlder = (retry = false): Promise<ChatMessage[] | null> => {
    const h = handle.current;
    if (h && olderFlight.current?.handle === h) return olderFlight.current.page;
    if (h && !retry && pausedHistory.current === h) return Promise.resolve(null);
    const p = olderPage(oldestSeq(held.current));
    if (!h || !p) { setMore(false); return Promise.resolve(null); }
    setOlder(true);
    const readPage = Promise.resolve().then(async () => {
      try {
        const page = await h.history(p.since, p.limit);
        if (handle.current !== h) return null;
        const el = log.current, before = el ? el.scrollHeight - el.scrollTop : 0;
        const anchoredScroll = scrollVersion.current;
        const frame = ++prependFrame.current;
        const r = mergeOlder(held.current, page, oldestSeq(held.current));
        held.current = r.list;
        setItems((l) => mergeOlder(l, page, oldestSeq(l)).list);
        pausedHistory.current = undefined;
        setOlderFailed(false);
        setMore(r.more);
        requestAnimationFrame(() => {
          if (el && log.current === el && handle.current === h &&
              prependFrame.current === frame && scrollVersion.current === anchoredScroll) {
            el.scrollTop = el.scrollHeight - before;
          }
        });
        return r.list;
      } catch {
        if (handle.current === h) {
          pausedHistory.current = h;
          setOlderFailed(true);
        }
        return null;
      } finally {
        if (olderFlight.current?.handle === h) olderFlight.current = undefined;
        if (handle.current === h) setOlder(false);
      }
    });
    olderFlight.current = { handle: h, page: readPage };
    return readPage;
  };

  const pressOlder = (event: MouseEvent) => {
    const el = log.current, button = event.currentTarget;
    const doc = el?.ownerDocument;
    // The action button disables and may disappear. Keep keyboard users in this log before that happens.
    if (event.detail === 0 && el?.isConnected && handle.current && button instanceof HTMLButtonElement &&
        el.contains(button) && doc?.activeElement === button && doc.hasFocus()) {
      el.focus({ preventScroll: true });
    }
    void loadOlder(true);
  };

  const [linkAttempt, setLinkAttempt] = useState(0);
  const [linkFailure, setLinkFailure] = useState<{ focus: string; handle: ConversationHandle; reason: "read-error" | "more" }>();
  const retryableLink = useRef<typeof linkFailure>();
  const retryLinkedMessage = () => {
    if (!linkFailure || retryableLink.current !== linkFailure ||
        focus !== linkFailure.focus || handle.current !== linkFailure.handle) return;
    retryableLink.current = undefined;
    setLinkFailure(undefined);
    setLinkAttempt(n => n + 1);
  };

  // A link to one message: page back until it is there (or the thread starts), then show it.
  useEffect(() => {
    const h = handle.current;
    if (!focus || status !== "ready" || !h) return;
    let current = true;
    void (async () => {
      let list = items;
      let reachedStart = false;
      const pause = (reason: "read-error" | "more") => {
        const paused = { focus, handle: h, reason };
        retryableLink.current = paused;
        setLinkFailure(paused);
      };
      for (let i = 0; i < FIND_PAGES && !list.some((m) => !m.pending && m.id === focus); i++) {
        const oldest = oldestSeq(list);
        if (!olderPage(oldest)) break;
        const got = await loadOlder(linkAttempt > 0);
        if (!current || handle.current !== h) return;
        if (!got) { pause("read-error"); return; }
        list = got;
        if (oldestSeq(list) >= oldest) { reachedStart = true; break; }
      }
      if (list.some((m) => !m.pending && m.id === focus)) {
        setHighlight(focus);
        stick.current = false;
        requestAnimationFrame(() => {
          if (handle.current !== h) return;
          const el = log.current?.querySelector<HTMLElement>(`[data-id="${typeof CSS !== "undefined" && CSS.escape ? CSS.escape(focus) : focus}"]`);
          if (el && log.current) bringTo(log.current, el, "middle");
          el?.focus({ preventScroll: true });
        });
      } else if (!reachedStart && olderPage(oldestSeq(list))) {
        pause("more");
        return;
      } else toast("That message is no longer in this conversation.", "error");
      onFocused();
    })();
    return () => { current = false; retryableLink.current = undefined; };
  }, [focus, status, linkAttempt]);

  // Brief lines (Labs) carry no marks of their own.
  const { of: marksOn, press: pressMark, canChange } = useMarks({ account: s.account, org: bare(s.org.id), conversation: id, me: bare(me.replace(/^user:/, "")), items, ready: live && !brief });
  const polls = usePolls({ account: s.account, org: bare(s.org.id), conversation: id, me: bare(me.replace(/^user:/, "")), items, ready: live });
  /** The poll a message asks, in place of its words. */
  const pollOf = (m: ChatMessage): ComponentChildren => {
    const state = polls.of(m), words = state === "none" ? null : pollWords(m.body) ?? (typeof state === "object" ? { question: state.poll.question, options: [] } : null);
    return words && state !== "none" ? <PollCard state={state} words={words} names={names} me={me} people={polls.people} offline={!live || !!s.offline} onPress={polls.press} onClose={polls.close} onRetry={polls.retry} /> : undefined;
  };
  const pins = usePins({ account: s.account, org: bare(s.org.id), conversation: id, ready: live && !brief });
  const marks = useMemo(() => items.reduce((n, m) => n + (m.pending || !marksOn(m.id).length ? 0 : 1), 0), [items, marksOn]);

  // A brief (Labs) has its own days and its own line where new messages start.
  const fresh = useMemo(() => (brief ? null : firstNew(items, me, newFrom, more)), [brief, items, me, newFrom, more]);
  const furtherBack = status === "ready" && !brief && newIsFurtherBack(items, me, newFrom, more);
  allRead.current = !fresh && !furtherBack;
  const over = useMemo(() => (brief ? null : linesOver(items, fresh)), [brief, items, fresh]);

  /** To the line where new messages start, with a little of what was read before it. */
  const showNew = (el: HTMLElement, line: HTMLElement) => {
    stick.current = false;
    el.scrollTop += line.getBoundingClientRect().top - el.getBoundingClientRect().top - el.clientHeight / 6;
    atNew.current = el.scrollTop;
    noted(el);
  };
  const showEnd = (el: HTMLElement) => { el.scrollTop = el.scrollHeight; noted(el); };
  const noted = (el: HTMLElement) => { top.current = el.scrollTop; tall.current = `${el.scrollHeight}/${el.clientHeight}`; };
  // Keep the newest in view while the reader is at the bottom. With more new messages than fit, it opens where they start,
  // and so it does for what came in while the window was out of sight.
  useEffect(() => {
    const el = log.current;
    if (!el || !stick.current) return;
    showEnd(el);
    if (status !== "ready") return;
    const looking = placed.current && document.visibilityState !== "hidden";
    placed.current = true;
    const line = looking || focus || land ? null : el.querySelector<HTMLElement>("[data-fresh]");
    if (line && line.getBoundingClientRect().top < el.getBoundingClientRect().top) showNew(el, line);
  }, [items.length, status, marks]);
  // A card that was read, or the window made smaller, changes the height: the end stays the end, and where the new ones start stays in view.
  useEffect(() => {
    const el = log.current, list = el?.querySelector(".msg-items");
    if (brief || status !== "ready" || !el || !list || typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(() => {
      const line = atNew.current === null ? null : el.querySelector<HTMLElement>("[data-fresh]");
      if (slipped.current) stick.current = true;
      slipped.current = false;
      if (stick.current) showEnd(el);
      else if (line) showNew(el, line);
    });
    seen.observe(el);
    seen.observe(list);
    return () => seen.disconnect();
  }, [brief, status, id]);
  const onScroll = () => {
    scrollVersion.current++;
    const el = log.current;
    if (!el) return;
    const below = el.scrollHeight - el.scrollTop - el.clientHeight;
    // Only the reader leaves the place it was put. A message or a card that came in since moves the log too: the observer above
    // is told of that next, and puts it back.
    const grew = tall.current !== `${el.scrollHeight}/${el.clientHeight}`;
    if (!grew && atNew.current !== null && Math.abs(el.scrollTop - atNew.current) > 2) atNew.current = null;
    const stays = below < 40 || (stick.current && el.scrollTop >= top.current);
    slipped.current = grew && stick.current && !stays;
    stick.current = stays;
    noted(el);
    if (stick.current) { setUp(null); return; }
    const far = below > el.clientHeight / 2, seq = latestSeq(held.current);
    setUp(u => (u?.far === far ? u : { seq: u?.seq ?? seq, far }));
  };
  const came = up ? cameSince(items, me, up.seq) : 0;
  const toNewest = () => {
    const el = log.current;
    if (!el) return;
    // The button goes once the end is reached, so the keyboard is in the log before that.
    el.focus({ preventScroll: true });
    el.scrollTo({ top: el.scrollHeight, behavior: reducedMotion() ? "auto" : "smooth" });
  };
  const toFirstNew = async () => {
    const h = handle.current;
    log.current?.focus({ preventScroll: true });
    for (let i = 0, list = held.current; i < FIND_PAGES && oldestSeq(list) > newFrom; i++) {
      const got = await loadOlder(true);
      if (!got || handle.current !== h) return;
      list = got;
    }
    requestAnimationFrame(() => {
      const el = log.current, line = el?.querySelector<HTMLElement>("[data-fresh]");
      if (el && line && handle.current === h) showNew(el, line);
    });
  };

  const member = !!conv && canWrite(conv, me);
  /** In it, and the Portal takes what they write: a guest and a viewer of its place only read. */
  const writes = member && mayWriteIn(meOf(s), conv.scope);
  const historyId = useId();
  const historyScope = status === "ready" && conv?.id === id && conv.org === bare(s.org.id) &&
    placeReceipt.current?.owner === contextOwner && placeReceipt.current.key === conversationFocusKey(conv);
  const latest = latestSeq(items);
  const readFlight = useRef<ConversationHandle | null>(null);
  const readRefused = useRef<ConversationHandle | null>(null);
  const [readMarkFailed, setReadMarkFailed] = useState(false);
  const mark = async (retry = false) => {
    const h = handle.current;
    if (!h || !member || !live || s.offline || latest <= readSeq || document.visibilityState === "hidden"
      || readFlight.current === h || (!retry && readRefused.current === h)) return;
    const seq = latest;
    readFlight.current = h;
    setReadMarkFailed(false);
    try {
      await h.markRead({ seq });
      // The named row can settle after this thread closes; only thread-local state requires the original open handle.
      onRead(id, seq);
      if (handle.current !== h) return;
      readRefused.current = null;
      setReadSeq(current => Math.max(seq, current));
    } catch (error) {
      if (handle.current === h) {
        // Without a connection it is marked once that is back.
        if (notReached(error)) { lookAgain(); return; }
        readRefused.current = h;
        setReadMarkFailed(true);
      }
    } finally {
      if (readFlight.current === h) readFlight.current = null;
    }
  };
  useEffect(() => {
    // Looked away with everything read: what comes in from here on is what will be new on coming back.
    const visible = () => { if (document.visibilityState === "hidden" && status === "ready" && member && latest <= readSeq) setNewFrom(latest); void mark(); };
    visible();
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, [latest, readSeq, member, status, live, s.offline]);

  // Labs: a message waits a few seconds with an Undo, and goes in the conversation it was written in, also once that is left.
  const later = useHeldSend(brief);
  const deliver = async (h: ConversationHandle, m: { body: string; subject?: string; replyTo?: string }) => {
    try {
      const sent = await h.send(m);
      if (handle.current === h) setItems((l) => upsert(l, sent));
      return true;
    } catch (e) { toast(explain(e), "error"); return false; }
  };
  const book = unsentBook(receiptTarget);
  const answer = async (m: Message, line: Line, words: string) => {
    const h = handle.current;
    if (!h) return false;
    stick.current = false;
    const said = { body: answerBody(line.text, words, names), replyTo: m.id };
    later.hold({ conversation: id, from: me, ...said }, () => deliver(h, said), () => {
      if (handle.current !== h) { book.giveBack(id, { ...NOTHING, draft: words }); return; }
      b.typed.set(lineKey(m.id, line), words);
      b.answer(lineKey(m.id, line));
    });
    return true;
  };
  // A brief reads words, so a task or project in a message is said in them there; its card stands under the message.
  const shownItems = useMemo(() => (later.held ? [...items, later.held.message] : items).map(m => {
    const { text, items: cards } = splitItems(m.body);
    // Its options and votes stand in the card under it.
    const asks = polls.of(m) === "none" ? null : pollWords(m.body);
    if (asks) return { ...m, body: `Poll: ${asks.question}` };
    return cards.length ? { ...m, body: text || itemsWords(cards) } : asRead(m);
  }), [items, later.held, polls.of]);
  const carried = useMemo(() => new Map(items.flatMap(m => (m.pending ? [] : [[m.id, splitItems(m.body).items] as const]))), [items]);
  // A shared item or project sent to a teammate: its Open button, and "Got it" for whoever it was sent to.
  const asSent = useMemo(() => new Map(brief ? items.map(m => [rowKey(m), m] as const) : []), [brief, items]);
  const sentCard = (m: ChatMessage) => <SentCard m={m} items={items} conv={conv} me={me} names={names}
    onGotIt={async (to) => { const h = handle.current; return !!h && deliver(h, { body: GOT_IT, replyTo: to }); }} />;
  const b = useBriefThread({ on: brief && status === "ready", items: shownItems, names, log, readSeq: summary ? readSeqOf(summary, me) : readSeq, ready: status === "ready" });
  // Opened by pressing a question, or by a link to one message: it opens there.
  const landed = useRef(!land);
  useEffect(() => {
    if (landed.current || status !== "ready" || !land || !items.length) return;
    landed.current = true;
    if (!items.some(m => !m.pending && m.id === land.message)) return;
    stick.current = false;
    b.go(land.message, land.line);
  }, [status, items.length]);
  useEffect(() => { if (brief && highlight) b.go(highlight); }, [brief, highlight]);

  // One's own message, corrected or taken back; what others do to theirs comes in the same way.
  const [changing, setChanging] = useState<{ id: string; /** The message box, when it was opened from there. */ from?: HTMLElement; /** Its words from before another conversation was opened. */ draft?: string } | null>(() => book.begun.get(id) ?? null);
  const changed = (now: Message[]) => {
    setItems((l) => now.reduce((all, m) => (l.some((x) => !x.pending && x.id === m.id) ? upsert(all, m) : all), l));
    if (now.some((m) => m.removed && m.id === replying?.id)) setReplying(null);
  };
  useChanges({ account: s.account, org: bare(s.org.id), conversation: id, handle, items, ready: live, onRead: changed });
  const change = async (ask: Promise<Message | null>): Promise<boolean> => {
    const h = handle.current;
    try {
      const m = await ask;
      if (m && handle.current === h) changed([m]);
      return true;
    } catch (e) { toast(explain(e), "error"); return false; }
  };
  // The keyboard goes back to where the box was opened: the message, whose button stands again, or the message box. Not when
  // the person went on elsewhere while it was saved.
  const closeChange = (m: Message, back: boolean) => {
    const from = changing?.from;
    book.begun.delete(id);
    setChanging(null);
    requestAnimationFrame(() => {
      const row = [...(log.current?.querySelectorAll<HTMLElement>(".msg-item[data-id]") ?? [])].find((el) => el.dataset.id === m.id), doc = row?.ownerDocument;
      if (doc && (back || !doc.activeElement || doc.activeElement === doc.body)) (from?.isConnected ? from : row?.querySelector<HTMLElement>('[data-add="change"]') ?? row)?.focus({ preventScroll: true });
    });
  };
  const takeBack = (m: Message) => change(api.takeBackMessage(s.account, bare(s.org.id), id, m.id));
  const changeOf = (m: ChatMessage): Change | undefined => {
    if (!canChange || !writes || !isOwn(m, me)) return undefined;
    const poll = polls.of(m) !== "none", correct = canCorrect(m) && !poll;
    return { correct,
      onPress: () => { if (correct) setChanging({ id: m.id }); else void askTakeBack(poll).then((yes) => { if (yes) void takeBack(m); }); },
      ...(correct && changing?.id === m.id ? { editor: <MessageEditor key={m.id} m={m} names={names} people={people} begun={changing.draft} onDraft={(draft) => book.begun.set(id, { id: m.id, draft })} onSave={(body) => change(api.correctMessage(s.account, bare(s.org.id), id, m.id, body))}
        onTakeBack={() => takeBack(m)} onClose={(back) => closeChange(m, back)} /> } : {}) };
  };
  const correctLast = (from: HTMLElement) => {
    const m = canChange && writes ? lastToCorrect(items.filter((x) => polls.of(x) === "none"), me) : undefined;
    if (m) setChanging({ id: m.id, from });
    return !!m;
  };

  // The message the next one answers. The portal tells whoever wrote it, also where they are not named.
  const [replying, setReplying] = useState<Message | null>(null);
  /** Taken up again with the unsent words: the keyboard stays where the person is. */
  const takenUp = useRef<Message | null>(null);
  const takeUp = (to: { id: string }) => {
    const m = brief ? undefined : items.find((x) => !x.pending && x.id === to.id);
    if (!m || !canAnswer(m)) return;
    takenUp.current = { ...(m as Message) };
    setReplying(takenUp.current);
  };
  const send = async (body: string, subject?: string, written?: Written, to?: Message | null): Promise<ComposeSendOutcome> => {
    const h = handle.current;
    if (!h) return "failed";
    stick.current = true;
    if (brief && written) {
      const m = { body, ...(subject ? { subject } : {}), ...(to ? { replyTo: to.id } : {}) };
      later.hold({ conversation: id, from: me, ...m }, () => deliver(h, m), () => book.giveBack(id, written));
      return "accepted";
    }
    try {
      const m = await h.send({ body, ...(subject ? { subject } : {}), ...(to ? { replyTo: to.id } : {}) });
      if (handle.current !== h) {
        // Its conversation was left meanwhile: the words are no longer unsent there.
        if (written) book.sent(id, written);
        return "failed";
      }
      setItems((l) => upsert(l, m));
      // Accepted includes the existing outbox path. Only a stored reply from this sender for this exact draft can announce completion.
      return !m.pending && m.conversation === id && m.from === me && m.body === body && m.subject === subject && m.replyTo === to?.id &&
        m.id.length > 0 && Number.isSafeInteger(m.seq) && m.seq > 0 ? "confirmed" : "accepted";
    } catch (e) {
      if (handle.current === h) toast(explain(e), "error");
      return "failed";
    }
  };

  const waits = useMemo(() => own.later?.filter((x) => x.conversation === id) ?? [], [own.later, id]);
  // The same words asked for again after a lost answer wait once.
  const laterId = useRef({ words: "", id: "" });
  const sendAt = async (at: number, body: string, subject: string | undefined, written: Written, to: Message | null): Promise<boolean> => {
    const h = handle.current, what = { body, ...(subject ? { subject } : {}), ...(to ? { replyTo: to.id } : {}) }, words = JSON.stringify([what, at]);
    if (laterId.current.words !== words) laterId.current = { words, id: crypto.randomUUID() };
    try { await own.sendLater(id, { ...what, sendAt: at, clientId: laterId.current.id }); }
    catch (e) { toast(notReached(e) ? "Portal could not be reached, so nothing waits to go out. Your words are still here." : explain(e), "error"); return false; }
    laterId.current = { words: "", id: "" };
    toast(`Goes out ${atText(at, Date.now())}`, "ok", { label: "See", run: () => onOwn("later") });
    if (handle.current !== h) book.sent(id, written);
    return true;
  };

  // Thanking whoever wrote a message, where the portal has thanks and this person may give them.
  const [canThank, setCanThank] = useState(false), [thanking, setThanking] = useState<Message | null>(null);
  useEffect(() => {
    let here = true;
    setCanThank(false);
    if (live && !brief) readThanks(s.account, bare(s.org.id), { limit: 1 }).then((r) => { if (here) setCanThank(r?.canGive === true); }, () => {});
    return () => { here = false; };
  }, [live, brief, s.account, s.org.id]);
  const thankable = (m: ChatMessage): boolean => { const by = !m.pending && !m.notice && !m.removed && m.from !== me ? addressParts(m.from) : null; return canThank && by?.kind === "user" && !by.host && s.people.some((p) => `user:${bare(p.userId)}` === m.from); };

  const [asking, setAsking] = useState(false);
  const askPoll = async (input: PollInput, clientId: string) => {
    const h = handle.current, m = await polls.ask?.(input, clientId);
    if (!m || handle.current !== h) return;
    stick.current = true;
    setItems((l) => upsert(l, m));
  };

  const title = conv ? conversationTitle(conv as MailItem, names, me) : "";
  const kind = conv?.kind;
  const renderedHandle = handle.current;
  // Local navigation cannot trigger the older-history sentinel on a log whose start is already loaded.
  const canShowOriginal = status === "ready" && conv?.kind === "mail" && conv.id === id && conv.org === bare(s.org.id) &&
    placeReceipt.current?.owner === contextOwner && placeReceipt.current.key === conversationFocusKey(conv) &&
    !!renderedHandle && !more && !older && !olderFlight.current && !focus && oldestSeq(items) === 1;
  const showOriginal = (event: MouseEvent, notice: ChatMessage, original: Message) => {
    const logEl = log.current, button = event.currentTarget;
    const doc = logEl?.ownerDocument;
    if (!canShowOriginal || handle.current !== renderedHandle || displayedOwner.current !== contextOwner ||
        !logEl?.isConnected || !(button instanceof HTMLButtonElement) || !logEl.contains(button) ||
        !doc?.hasFocus() || (event.detail === 0 && doc.activeElement !== button) ||
        olderFlight.current || oldestSeq(held.current) !== 1 || !held.current.includes(notice) ||
        noticeOriginal(notice, held.current, id) !== original) return;
    const row = [...logEl.querySelectorAll<HTMLLIElement>(".msg-item[data-id]")].find(el => el.dataset.id === original.id);
    if (!row) return;
    // The deliberate jump supersedes a history prepend's queued scroll restoration.
    scrollVersion.current++;
    stick.current = false;
    setHighlight(original.id);
    row.focus({ preventScroll: true });
    bringTo(logEl, row, "nearest");
  };
  const place = status === "ready" && conv && placeReceipt.current?.owner === contextOwner &&
    placeReceipt.current.key === conversationFocusKey(conv) ? conversationPlace(conv, s) : undefined;
  const people = useMemo(() => mentionPeople(conv?.members ?? [], names, directory, me), [conv?.members, names, directory, me]);
  const addTools = useMemo((): AddTools | undefined => (conv ? { s, conv, me, names, boards: scopeOptions(s),
    ...(writes && conv.kind !== "mail" && !outsideHosts(conv.members).length ? { say: (body: string) => send(body) } : {}),
    ...(own.saved ? { saved: { of: (m: string) => own.saved?.find((x) => x.id === m), set: (m: string, to: { on: boolean; remindAt?: number }) => own.save(conv.id, m, to), see: () => onOwn("saved") } } : {}),
    ...(writes && pins.set ? { pinned: { has: (m: string) => pins.list.some((p) => p.id === m), set: pins.set } } : {}) } : undefined), [s, conv, me, names, writes, pins.list, !!pins.set, own.saved]);
  const newest = useMemo(() => newestOf(items), [items]);
  // The other person of a direct conversation between two, by their id. A bot and somebody on another portal say no time away here.
  const talksTo = conv?.kind === "dm" && !about && conv.members.length === 2 ? /^user:([^@]+)$/.exec(conv.members.find((a) => a !== me) ?? "")?.[1] : undefined;
  const bots = conv ? conv.mine.filter((x) => x.address !== me).map((x) => whoText(x.address, names)) : [];

  return (
    <section ref={box} class="msg-thread" aria-label={title ? `${conv ? kindWord(conv, about) : ""}: ${title}` : "Conversation"}>
      <header class="msg-thread-head">
        {onBack && <IconButton icon="left" label="All conversations" onClick={onBack} />}
        <ConversationFace c={conv ?? undefined} kind={kind ?? "channel"} title={title} me={me} item={!!about} />
        <div class="msg-thread-title">
          <h2 class="ell">{about ? about.name ?? "Discussion" : kind === "channel" ? `# ${title}` : title || " "}</h2>
          {conv && <span class="muted ell" title={place} id={historyScope && place ? `${historyId}-where` : undefined}>{about && `${about.name ? "Discussion in" : "In"} ${about.app} · `}{kind === "dm" ? KIND_LABEL.dm : `${conv.members.length} member${conv.members.length === 1 ? "" : "s"}`}{conv.scope.kind !== "org" ? ` · ${place ?? conv.scope.kind}` : ""}</span>}
        </div>
        {aside && status === "ready" && <>
          <LaterButton days={b.brief.days} aside={aside.is} onPick={(until) => aside.put("later", until)} onBack={aside.back} />
          <IconButton icon="check" label={aside.is?.how === "done" ? "Put it back in the Inbox" : "Done"} shortcut="E" pressed={aside.is?.how === "done"} onClick={() => (aside.is?.how === "done" ? aside.back() : aside.put("done"))} />
        </>}
        {conv && status === "ready" && mayRename(s, conv) && <IconButton icon="edit" label="Rename channel" onClick={() => setRenaming(true)} haspopup="dialog" />}
        {about?.key && !about.closed && <Button size="sm" label={`Open ${aboutWords(about)}`} onClick={() => openItem(s, about)}>{onBack ? "Open" : `Open in ${about.app}`}</Button>}
        {conv && kind !== "dm" && (onBack
          ? <IconButton icon="users" label={`Members (${conv.members.length})`} onClick={() => setMembersOpen(true)} haspopup="dialog" />
          : <Button size="sm" icon="users" onClick={() => setMembersOpen(true)} haspopup="dialog">Members</Button>)}
      </header>
      {about?.closed && <p class="msg-note" role="note">{about.closed}</p>}
      {talksTo && <AwayInTalk s={s} id={talksTo} name={title} onDm={onDm && ((id) => { const a = userAddress(id); if (a) onDm(a); })} />}
      {brief && conv && status === "ready" && <Facts b={b} turn={turn} conv={conv} names={names} me={me} />}
      {!brief && status === "ready" && <PinnedMessages pins={pins} names={names} me={me} onFind={onFind} onNone={() => log.current?.focus({ preventScroll: true })} />}
      {status === "error" && <div class="msg-note"><ErrorNote error={error} /><Button size="sm" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></div>}
      {furtherBack && <ToFirstNew busy={older} onPress={() => void toFirstNew()} />}
      <div ref={log} class="msg-log" role="log" aria-label={`Messages${title ? ` in ${title}` : ""}`}
        aria-describedby={historyScope ? [place && `${historyId}-where`, !writes && `${historyId}-read-only`].filter(Boolean).join(" ") || undefined : undefined}
        aria-busy={status === "loading" || older} onScroll={onScroll} tabIndex={0}>
        {status === "loading" && <p class="msg-note"><Spinner /> Loading messages</p>}
        {status === "ready" && more && (
          <div class="msg-more">
            <AutoChunkSentinel enabled={!older && !olderFailed} root={log.current} rootMargin="320px 0px" onReach={loadOlder} />
            {olderFailed && <p role="status">{older
              ? "Checking earlier messages…"
              : "Could not load earlier messages. You can still read the messages shown here."}</p>}
            <Button size="sm" disabled={older} onClick={pressOlder}>
              {older ? "Loading…" : olderFailed ? "Retry earlier messages" : "Show earlier messages"}
            </Button>
          </div>
        )}
        {status === "ready" && fromKept?.more && <p class="msg-note">Earlier messages can be read when the connection is back.</p>}
        {status === "ready" && fromKept?.none && latest < (summary?.head ?? 1) && <p class="msg-note">The messages of this conversation are not kept on this computer. They can be read when the connection is back.</p>}
        {status === "ready" && !items.length && !fromKept?.none && <p class="msg-note">No messages yet. {writes ? "Write the first one below." : ""}</p>}
        {brief ? <BriefItems b={b} items={shownItems} conv={conv} title={title} me={me} names={names} failed={failed} canAnswer={writes} onDm={onDm} onAnswer={answer} keep={keep} bots={botLines} via={viaWords}
          extra={m => <>{pollOf(asSent.get(rowKey(m)) ?? m)}{sentCard(asSent.get(rowKey(m)) ?? m)}<MessageCards items={carried.get(m.id) ?? []} /><ShareRef text={m.body} /><ReceivedPartnerProposal message={m} conversationId={id} kind={kind} me={me} /></>} /> : <ol class="msg-items" onKeyDown={moveBetweenAdds}>
          {items.map((m, i) => {
            const line = over?.get(i);
            const original = canShowOriginal ? noticeOriginal(m, items, id) : undefined;
            return <Fragment key={rowKey(m)}>{line && <OverLine over={line} />}<Row m={m} came={placed.current} conversationId={id} me={me} names={names} kind={kind} failed={m.pending ? failed[m.clientId] : undefined}
              goesOn={!line && kind !== "mail" && goesOn(items[i - 1], m)} highlight={!m.pending && m.id === highlight} onDm={onDm} sent={sentCard(m)} add={addTools} addStop={!m.pending && m.id === newest}
              marks={m.pending ? [] : marksOn(m.id)} saved={!m.pending && !!own.saved?.some((x) => x.id === m.id)} poll={pollOf(m)} change={changeOf(m)} {...(pressMark ? { onMark: pressMark } : {})} {...(thankable(m) ? { onThank: setThanking } : {})}
              answers={<Answers m={m} items={items} names={names} me={me} onFind={onFind} />} {...(writes && canAnswer(m) ? { onReply: (to: Message) => setReplying({ ...to }) } : {})}
              onShowOriginal={original ? event => showOriginal(event, m, original) : undefined} /></Fragment>;
          })}
        </ol>}
      </div>
      {status === "ready" && !brief && <ToNewest shown={!!up && (up.far || came > 0)} came={came} onPress={toNewest} />}
      {brief && later.held && <HeldStrip held={later.held} onUndo={() => { later.undo(); }} />}
      {brief && botLines && <GivingStrip bots={botLines} />}
      {brief && <Days b={b} names={names} me={me} />}
      {status === "ready" && linkFailure?.focus === focus && <div class="msg-note" role="status">
        {linkFailure.reason === "more" ? "Earlier messages remain to be checked." : "Earlier messages could not be checked."}{" "}
        <Button size="sm" onClick={retryLinkedMessage}>{linkFailure.reason === "more" ? "Continue linked message search" : "Retry linked message"}</Button>
      </div>}
      {status === "ready" && member && readMarkFailed && <div class="msg-note" role="status">Portal did not mark this conversation as read. <Button size="sm" onClick={() => void mark(true)}>Retry read mark</Button></div>}
      {status === "ready" && conv && writes && conv.kind !== "channel" && <OutsideRoute hosts={outsideHosts(conv.members)} compact />}
      {status === "ready" && conv && waits.length > 0 && <WaitingStrip list={waits} names={names} onOpen={() => onOwn("later")} />}
      {status === "ready" && conv && (writes
        ? <Composer key={`${receiptTarget}/${id}`} kind={conv.kind} subject={conv.kind === "mail" ? title : undefined} people={people} canAdd={!outsideHosts(conv.members).length} brief={brief} {...(polls.ask ? { onPoll: () => setAsking(true) } : {})}
          {...(own.later ? { onLater: async (at, body, subject, written) => { const to = replying, ok = await sendAt(at, body, subject, written, to); if (ok) setReplying((now) => (now === to ? null : now)); return ok; } } : {})}
          replying={replying} answering={replying && <Answering m={replying} names={names} me={me} onStop={() => setReplying(null)} />} onStopReply={() => setReplying(null)}
          onSend={async (body, subject, written) => { const to = replying, r = await send(body, subject, written, to); if (r !== "failed") setReplying(now => (now === to ? null : now)); return r; }} book={book} conversation={id} writeIn={writeIn} takenUp={takenUp.current} onTakeUp={takeUp} onCorrectLast={correctLast}
          receiptScope={JSON.stringify([receiptTarget, conv.org, conv.id, conv.scope.kind, conv.scope.id, conv.scope.kind === "project" ? conv.scope.workspaceId : undefined])} />
        : <p class="msg-note msg-readonly" role="note" id={historyScope ? `${historyId}-read-only` : undefined}>{bots.length ? `You read this through ${bots.join(", ")}; it answers from the Agent. ` : ""}{member ? "You can read this conversation, but not write in it." : "You are not a member, so you cannot write here."}</p>)}
      {asking && polls.ask && conv && <AskPoll canBePrivate={polls.canBePrivate} place={kind === "channel" && !about ? `# ${title}` : kind === "dm" ? "this conversation" : title || "this conversation"} onClose={() => setAsking(false)} onAsk={(input, clientId) => askPoll(input, clientId)} />}
      {thanking && <GiveThanks start={{ to: [bare(thanking.from.replace(/^user:/, ""))], message: { id: thanking.id, conversation: id, ...(kind === "channel" && !about ? { place: `# ${title}` } : {}) } }} onClose={() => setThanking(null)} />}
      {renaming && conv && <RenameChannel title={conv.title ?? ""} onClose={() => setRenaming(false)} onSave={async (words, was) => {
        const name = await api.renameChannel(s.account, bare(conv.org), conv.id, words, was);
        setConv((c) => (c?.id === id ? { ...c, title: name } : c));
        onChanged();
      }} />}
      {membersOpen && conv && <MembersPanel conv={conv} item={!!about} msgs={msgs} me={me} names={names} directory={directory}
        onClose={() => setMembersOpen(false)} onChanged={(c) => { learn(c.names); setConv(c); onChanged(); }} onLeft={() => { setMembersOpen(false); onLeft(); }} />}
    </section>
  );
}

const preciseMessageTime = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "long" });

/** The clock only, since the day stands over the day's first message; the whole date is in the tooltip and read out. */
function MessageTime({ at }: { at: number }) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return <span class="muted">Time unavailable</span>;
  const precise = preciseMessageTime.format(date);
  return <time class="num muted" dateTime={date.toISOString()} title={precise}>
    <span aria-hidden="true">{clock(at)}</span><span class="sr-only">{precise}</span>
  </time>;
}

/** How old an own message may be to still be the one just sent. */
const JUST_SENT_MS = 10_000;

/** What its writer can do about a message. */
interface Change { /** Its words can be changed. */ correct: boolean; onPress: () => void; /** Its words in a box, while they are being changed. */ editor?: ComponentChildren }

function Row({ m, came, conversationId, me, names, kind, failed, goesOn = false, highlight, onDm, sent, add, addStop, answers, marks, saved, poll, change, onMark, onThank, onReply, onShowOriginal }: {
  m: ChatMessage; /** The conversation was on screen already when this was first drawn. */ came: boolean; conversationId: string; me: Address; names: Names; kind?: ConversationKind; failed?: string; /** The one above is by the same person, a moment before: its name stands for both. */ goesOn?: boolean; highlight: boolean;
  onDm?: (a: Address) => void; sent?: ComponentChildren; add?: AddTools; addStop: boolean; /** What it answers, over its words. */ answers?: ComponentChildren; marks: readonly Mark[]; /** This person saved it. */ saved: boolean; /** The poll it asks, in place of its words. */ poll?: ComponentChildren; change?: Change; onMark?: (m: Message, emoji: string) => void; onThank?: (m: Message) => void; onReply?: (m: Message) => void; onShowOriginal?: (event: MouseEvent) => void;
}) {
  // The message this person just sent settles into the log. One that comes in by itself does not move: it fades in where it stands.
  const item = useRef<HTMLLIElement>(null), young = Math.abs(Date.now() - m.at) < JUST_SENT_MS;
  useArrive(item, m.from === me && young);
  useLayoutEffect(() => { if (came && young && m.from !== me && item.current) arrive(item.current); }, []);
  // "Waiting to send" gives way to the time it went, or to why it did not.
  useFades(item, m.pending ? failed ? "failed" : "waiting" : "sent", ":scope > .msg-meta > :is(.msg-state, time)");
  // The portal's own line ("not delivered"): never shown as something a person wrote.
  if (m.notice) {
    return (
      <li class="msg-notice" role="note" data-id={m.id} tabIndex={-1}>
        <Icon name="server" size={12} /> <b>Portal</b> <span>{noticeText(m.notice)}</span> <MessageTime at={m.at} />
        {onShowOriginal && <Button size="sm" kind="ghost" onClick={onShowOriginal}>Show original</Button>}
      </li>
    );
  }
  const mine = m.from === me;
  const who = m.from ? whoText(m.from, names, me) : "You";
  const author = m.from && !mine ? addressLabel(m.from, names) : null;
  const id = m.pending ? undefined : m.id;
  const via = m.pending ? undefined : viaWords(m.via);
  const { text, items: cards } = splitItems(m.body);
  // Its writer took it back: who and when, and the portal's own words for it.
  if (!m.pending && m.removed) {
    return <li ref={item} class="msg-item" data-mine={mine ? "" : undefined} data-gone="" data-highlight={highlight ? "" : undefined} data-id={id} tabIndex={-1}>
      <div class="msg-meta"><span class="msg-who">{author?.host ? `${author.name}@${author.host}` : who}</span> <MessageTime at={m.at} /></div>
      <p class="msg-body">{m.body}</p>
    </li>;
  }
  return (
    <li ref={item} class="msg-item" data-mine={mine ? "" : undefined} data-pending={m.pending ? "" : undefined} data-goes-on={goesOn ? "" : undefined} data-highlight={highlight ? "" : undefined} data-id={id} tabIndex={-1}>
      <div class="msg-meta">
        <span class="msg-who">{author?.host
          ? <>{author.name}<span class="msg-host" title="On another portal">@{author.host}</span>{author.bot && ` (${author.owner ? `${author.owner}'s` : "a"} bot)`}</>
          : who}</span>
        {!m.pending && via && <span class="msg-via">via {via}</span>}
        {m.pending
          ? <span class="msg-state" role="status">{failed ? <><Icon name="warn" size={12} /> Not sent: {failed}</> : <><Icon name="clock" size={12} /> Waiting to send</>}</span>
          : <MessageTime at={m.at} />}
        {!m.pending && m.edited !== undefined && <span class="muted" title={Number.isFinite(new Date(m.edited).getTime()) ? preciseMessageTime.format(m.edited) : undefined}>Edited</span>}
        {saved && <span class="msg-saved" role="img" aria-label="Saved" title="You saved this message"><Icon name="bookmark" size={12} /></span>}
        {change && !change.editor && <ChangeButton correct={change.correct} stop={addStop} onPress={change.onPress} />}
        {!m.pending && !change?.editor && onMark && <ReactButton m={m} marks={marks} names={names} me={me} stop={addStop} onPress={onMark} {...(onThank ? { onThank } : {})} />}
        {!m.pending && !change?.editor && onReply && <ReplyButton m={m} names={names} me={me} stop={addStop} onReply={onReply} />}
        {!m.pending && !change?.editor && add && <AddFromMessage m={asRead(m)} tools={add} stop={addStop} />}
      </div>
      {answers}
      {kind === "mail" && m.subject && <div class="msg-subject">{m.subject}</div>}
      {change?.editor ?? poll ?? ((text || !cards.length) && <MessageText text={cards.length ? text : asRead(m).body} whole={highlight} names={names} me={me} onDm={onDm} />)}
      <MessageCards items={cards} />
      {sent}
      {!m.pending && <ShareRef text={m.body} />}
      <ReceivedPartnerProposal message={m} conversationId={conversationId} kind={kind} me={me} />
      {!m.pending && <MarkChips m={m} marks={marks} names={names} me={me} {...(onMark ? { onPress: onMark } : {})} />}
    </li>
  );
}

/** A link to a shared item in a message, as the item: its name where this workspace's list has it, or a message's own words where the reader may read it. A press opens it. */
function LinkedItem({ link, names, people, me }: { link: ItemLink; names: ItemNames; people: Names; me: Address }) {
  const s = useSession(), said = useLinkedMessage(link, people, me);
  const { words, label } = said ? { words: <><b>{said.who}</b> {said.words}</>, label: `Open the message from ${said.who}: ${said.words}` } : names.words(link);
  useEffect(() => { names.want(link); }, [names.want, link.app, link.key, link.workspace, link.project]);
  return <button type="button" class="msg-item-link" aria-label={label} onClick={() => { const why = openLinked(s, link); if (why) toast(why, "error"); }}><Icon name="link" size={14} /><span class="ell">{words}</span></button>;
}

/** A message carrying a partner share reference (Prompt 40) gets an "Open" action; the origin checks every open. */
function ShareRef({ text }: { text: string }) {
  const s = useSession();
  const ref = findReference(text);
  if (!ref) return null;
  return <div><Button icon="eye" onClick={() => s.go("shared", { tab: "partners", ref })}>Open shared artifact (read-only)</Button></div>;
}

/** The open conversation, drawn again when something of it changed: not at each letter of the search, nor for a message in another one. */
const OpenThread = memo(Thread);

// ---------------------------------------------------------------- composer

type ComposeSendOutcome = "accepted" | "confirmed" | "failed";

function Composer({ kind, subject: thread, people, canAdd, onPoll, onLater, onSend, receiptScope, brief, book, conversation, writeIn, takenUp, onTakeUp, replying, answering, onStopReply, onCorrectLast }: {
  brief: boolean;
  /** Opens the form that asks a poll. Absent where none can be asked. */ onPoll?: () => void;
  /** Keeps it at the portal until `at`; whether it is kept. Absent on a portal that cannot. */ onLater?: (at: number, body: string, subject: string | undefined, written: Written) => Promise<boolean>;
  /** Where unsent words are kept, and the message they answered, which the thread finds again. */
  book: UnsentBook; conversation: string; /** Names this conversation when the person just started it, so the keyboard is in its box. */ writeIn: { current: string | null }; takenUp: Message | null; onTakeUp: (to: { id: string }) => void;
  /** The message the next one answers, its line over the box, and Escape taking it off. */
  replying: Message | null; answering: ComponentChildren; onStopReply: () => void;
  /** The Up arrow in an empty box: the person's last message, to correct. Answers whether there was one. */ onCorrectLast: (from: HTMLElement) => boolean;
  kind: ConversationKind; subject?: string; people: Person[]; /** Tasks and projects can be added: not where someone reads on another portal, whose own has neither. */ canAdd: boolean; onSend: (body: string, subject?: string, written?: Written) => Promise<ComposeSendOutcome>; receiptScope: string;
}) {
  // A return to an identically named/accounted conversation is still a new presentation lifetime.
  const currentOwner = useRef({ receiptScope });
  if (currentOwner.current.receiptScope !== receiptScope) currentOwner.current = { receiptScope };
  const owner = currentOwner.current;
  const [confirmedFor, setConfirmedFor] = useState<typeof owner | null>(null);
  const [draftState, setDraftState] = useState<Written>(() => book.of(conversation) ?? NOTHING);
  const currentDraft = useRef(draftState);
  const { draft, subject, items } = draftState;
  const [adding, setAdding] = useState(false);
  const edit = (change: Partial<typeof draftState>) => {
    const next = { ...currentDraft.current, ...change };
    currentDraft.current = next;
    setDraftState(next);
    setConfirmedFor(null);
    book.keep(conversation, next, replying ?? undefined);
  };
  // What was written here before stands in the box again, with the message it answers.
  const show = (w: Written) => { currentDraft.current = w; setDraftState(w); if (w.subject) setWithSubject(true); };
  useEffect(() => {
    let here = true;
    const kept = book.of(conversation);
    if (kept?.to) onTakeUp(kept.to);
    else if (!kept) void book.ready.then(() => {
      const late = book.of(conversation);
      if (!here || !late || currentDraft.current !== draftState) return;
      show(late);
      if (late.to) onTakeUp(late.to);
    });
    // What Undo took back, or could not be sent, stands before what has been written since.
    const off = book.onBack(conversation, (w) => { show(w); input.current?.focus(); });
    return () => { here = false; off(); book.tell(); };
  }, []);
  const answered = useRef(replying);
  useEffect(() => {
    if (answered.current === replying) return;
    answered.current = replying;
    if (replying && replying !== takenUp) input.current?.focus();
    book.keep(conversation, currentDraft.current, replying ?? undefined);
  }, [replying]);
  // A reply keeps the thread's subject, so in a brief the field waits behind a button.
  const [withSubject, setWithSubject] = useState(!brief || !!subject);
  useEffect(() => { if (!brief) setWithSubject(true); }, [brief]);
  const sending = useRef(false), flight = useRef<Written>();
  /** Each Enter while words are on their way: what the box held then. Every one is a message of its own, sent in turn. */
  const asked = useRef<{ draft: string; items: Written["items"] }[]>([]);
  /** Nothing before the end of the words on their way was touched, so what stands there now begins with them. */
  const behind = useRef(false);
  const composing = useRef<HTMLInputElement | HTMLTextAreaElement>();
  const [unfinished, setUnfinished] = useState(false);
  const [query, showQuery] = useState<ReturnType<typeof mentionQuery>>(null);
  const latestQuery = useRef<typeof query>(null);
  const setQuery = (next: typeof query) => { latestQuery.current = next; showQuery(next); };
  const [active, setActive] = useState(0);
  const [busyFor, setBusyFor] = useState<typeof owner | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (writeIn.current !== conversation) return;
    writeIn.current = null;
    const box = input.current, at = box?.ownerDocument.activeElement;
    // Not when the person has gone elsewhere since.
    if (box && (!at || at.contains(box) || at === box.closest(".msg-thread")?.querySelector(".msg-log"))) box.focus();
  }, []);
  const pendingCaret = useRef<{ field: HTMLTextAreaElement; owner: typeof owner; draft: typeof draftState; at: number }>();
  useLayoutEffect(() => {
    const next = pendingCaret.current;
    pendingCaret.current = undefined;
    if (!next || next.owner !== currentOwner.current || next.draft !== draftState || next.draft !== currentDraft.current ||
        input.current !== next.field || !next.field.isConnected || next.field.value !== draftState.draft || composing.current) return;
    const doc = next.field.ownerDocument;
    // Place the caret after this insertion, but never reclaim focus after a newer action.
    if (doc.hasFocus() && doc.activeElement === next.field) next.field.setSelectionRange(next.at, next.at);
  }, [draftState, owner]);
  const options = query ? suggest(people, query.query) : [];
  const listId = "msg-people";

  const typed = (el: HTMLTextAreaElement) => {
    if (flight.current && !el.value.startsWith(flight.current.draft)) behind.current = false;
    // Changed after its Enter: it waits for the person again.
    asked.current = asked.current.filter((a) => el.value.startsWith(a.draft));
    edit({ draft: el.value });
    setQuery(mentionQuery(el.value, el.selectionStart ?? el.value.length));
    setActive(0);
  };
  const pick = (p: Person, expected: typeof query) => {
    const el = input.current;
    if (!el || !expected || latestQuery.current !== expected || composing.current) return;
    const { draft, picked } = currentDraft.current;
    const caret = el.selectionStart ?? draft.length;
    const actual = mentionQuery(el.value, caret);
    if (el.value !== draft || actual?.start !== expected.start || actual.query !== expected.query) return;
    const next = `${draft.slice(0, expected.start)}@${p.name} ${draft.slice(caret)}`;
    edit({ draft: next, picked: picked.some(person => person.address === p.address) ? picked : [...picked, p] });
    setQuery(null);
    if (el.ownerDocument.hasFocus() && el.ownerDocument.activeElement === el) {
      pendingCaret.current = { field: el, owner, draft: currentDraft.current, at: expected.start + p.name.length + 2 };
    }
  };
  const submit = async (submitter?: HTMLElement | null, at?: number, part?: { draft: string; items: Written["items"] }) => {
    const snapshot = part && part.draft !== currentDraft.current.draft ? { ...currentDraft.current, ...part } : currentDraft.current;
    const body = withItems(encodeMentions(snapshot.draft, snapshot.picked), snapshot.items);
    if (!body || composing.current) return;
    if (sending.current) {
      // Enter on the next message while this one is still on its way: it goes right after.
      const held = asked.current.at(-1) ?? flight.current;
      if (at === undefined && held && (snapshot.draft.trimEnd() !== held.draft.trimEnd() || snapshot.items.length > held.items.length))
        asked.current = [...(behind.current ? asked.current : []), { draft: snapshot.draft, items: snapshot.items }];
      return;
    }
    const field = input.current;
    sending.current = true;
    flight.current = snapshot;
    behind.current = true;
    // Return focus from an about-to-disable Send button only at the deliberate press, never on a late result.
    if (field && submitter && field.ownerDocument.activeElement === submitter) field.focus();
    setConfirmedFor(null);
    setBusyFor(owner);
    let then: typeof part;
    try {
      const about = kind === "mail" ? snapshot.subject.trim() || undefined : undefined;
      const outcome = at !== undefined && onLater ? (await onLater(at, body, about, snapshot) ? "accepted" : "failed") : await onSend(body, about, snapshot);
      if (outcome !== "failed" && currentOwner.current === owner && currentDraft.current === snapshot && input.current === field) {
        edit({ draft: "", picked: [], subject: "", items: [] });
        setQuery(null);
        if (outcome === "confirmed") setConfirmedFor(owner);
      } else if (outcome !== "failed" && currentOwner.current === owner && input.current === field) {
        // Written on behind the words that were still in the box: those went, so only what is new stays.
        const now = currentDraft.current;
        const went = behind.current && now.draft.startsWith(snapshot.draft);
        const rest = (a: { draft: string; items: Written["items"] }) => ({ draft: went ? a.draft.slice(snapshot.draft.length).trimStart() : a.draft, items: a.items.filter((i) => !snapshot.items.some((x) => sameItem(x, i))) });
        if (went || snapshot.items.length) edit(rest(now));
        asked.current = asked.current.filter((a) => went || a.draft === now.draft).map(rest);
        then = asked.current.shift();
      }
    } finally {
      sending.current = false;
      flight.current = undefined;
      if (!then) asked.current = [];
      setBusyFor(null);
    }
    if (then) void submit(undefined, undefined, then);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || composing.current) return;
    if (e.key === "Enter" && !e.shiftKey && e.repeat) { e.preventDefault(); return; }
    const current = latestQuery.current;
    const choices = current === query ? options : current ? suggest(people, current.query) : [];
    if (choices.length) {
      // Keep newline, backwards focus and text selection native while suggestions are open.
      if (e.shiftKey && ["Enter", "Tab", "ArrowUp", "ArrowDown"].includes(e.key)) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a + (e.key === "ArrowDown" ? 1 : choices.length - 1)) % choices.length); return; }
      if (e.key === "Enter" || e.key === "Tab") {
        if (e.key === "Tab") {
          const field = input.current;
          const exact = field && field.selectionStart === field.selectionEnd && field.value === currentDraft.current.draft
            ? mentionQuery(field.value, field.selectionStart) : null;
          // Tab can complete the current token, but moving the caret or selecting text retires that claim to Tab.
          if (!current || exact?.start !== current.start || exact.query !== current.query) {
            setQuery(null);
            return;
          }
        }
        e.preventDefault();
        pick(choices[current === query ? active : 0] ?? choices[0]!, current);
        return;
      }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setQuery(null); return; }
    }
    if (e.key === "Escape" && replying) { e.preventDefault(); e.stopPropagation(); onStopReply(); return; }
    if (e.key === "ArrowUp" && !replying && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !currentDraft.current.draft && !currentDraft.current.items.length && input.current && onCorrectLast(input.current)) { e.preventDefault(); return; }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void submit(); }
  };
  return (
    <>
    <form class="msg-compose" onSubmit={(e) => { e.preventDefault(); void submit(e.submitter); }}
      onCompositionStart={event => {
        if (!(event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)) return;
        composing.current = event.target;
        setUnfinished(true);
      }}
      onCompositionEnd={event => {
        const field = composing.current;
        if (!field || event.target !== field) return;
        composing.current = undefined;
        setUnfinished(false);
        // Commit the final composed value even if its input event has not arrived yet.
        if (field instanceof HTMLTextAreaElement) typed(field);
        else edit({ subject: field.value });
      }}>
      <span id="msg-compose-keys" class="sr-only">Enter sends. Shift+Enter starts a new line. The Up arrow in an empty box edits your last message.</span>
      {kind === "mail" && withSubject && <input class="inp msg-subject-input" aria-label="Subject" placeholder={thread ? `Subject (optional, the thread is "${thread}")` : "Subject (optional)"} value={subject} onInput={(e) => edit({ subject: e.currentTarget.value })}
        onKeyDown={e => {
          if (e.key !== "Enter" || e.defaultPrevented || e.isComposing || e.keyCode === 229 || composing.current ||
              e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
          // A plain Enter here advances the reply, rather than implicitly submitting its already-entered body.
          e.preventDefault();
          const doc = e.currentTarget.ownerDocument;
          if (!e.repeat && doc.hasFocus() && doc.activeElement === e.currentTarget) input.current?.focus();
        }} />}
      <Reveal shows={replying?.id ?? ""}>{answering}</Reveal>
      <Reveal shows={items.length ? "items" : ""}><DraftItems items={items} onRemove={(i) => { edit({ items: currentDraft.current.items.filter((x) => !sameItem(x, i)) }); input.current?.focus(); }} /></Reveal>
      <div class="msg-compose-row">
        <div class="msg-input">
          <textarea ref={input} class="inp" rows={brief ? 1 : 2} aria-label="Message" aria-describedby="msg-compose-keys" placeholder="Message, @ to mention" value={draft}
            role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls={listId} aria-haspopup="listbox"
            aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
            onBeforeInput={(e) => { if (flight.current && e.currentTarget.selectionStart < flight.current.draft.length) behind.current = false; }}
            onInput={(e) => typed(e.currentTarget)} onKeyDown={onKey} onBlur={() => setQuery(null)} />
          {options.length > 0 && (
            <ul id={listId} class="msg-people" role="listbox" aria-label="People to mention">
              {options.map((p, i) => (
                <li key={p.address} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); pick(p, query); }}>
                  {p.name}{p.email && <span class="muted"> {p.email}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div class="msg-compose-actions">
          <span class="msg-compose-feedback" role="status">
            {busyFor === owner ? "Sending…" : confirmedFor === owner
              ? <><span class="msg-sent-icon" aria-hidden="true"><Icon name="check" size={14} /></span>Sent to Portal</>
              : null}
          </span>
          {kind === "mail" && !withSubject && <Button kind="ghost" title={thread ? `This reply keeps the subject "${thread}"` : undefined}
            onClick={() => { setWithSubject(true); requestAnimationFrame(() => input.current?.closest("form")?.querySelector<HTMLInputElement>(".msg-subject-input")?.focus()); }}>Subject</Button>}
          {canAdd && onPoll ? <AddMenu full={itemsFull(items)} onItem={() => setAdding(true)} onPoll={onPoll} /> : canAdd && <IconButton icon="plus" label={itemsFull(items) ? `A message holds ${MAX_ITEMS} tasks or projects` : "Add a task or project"} haspopup="dialog" disabled={itemsFull(items)} onClick={() => setAdding(true)} />}
          {onLater && <SendLater disabled={(!draft.trim() && !items.length) || busyFor !== null || unfinished} onPick={(at) => { void submit(null, at); requestAnimationFrame(() => input.current?.focus()); }} />}
          <Button type="submit" kind="primary" icon="send" disabled={(!draft.trim() && !items.length) || busyFor !== null || unfinished}>Send</Button>
        </div>
      </div>
    </form>
    {/* Outside the form: Enter in its search must not send the message. */}
    {adding && <ItemPicker taken={items} onClose={() => setAdding(false)} onPick={(i) => {
      edit({ items: [...currentDraft.current.items, i].slice(0, MAX_ITEMS) });
      setAdding(false);
      requestAnimationFrame(() => input.current?.focus());
    }} />}
    </>
  );
}

const ADD_WIDTH = 210;
/** What a message can carry or be besides words. */
function AddMenu({ full, onItem, onPoll }: { /** It holds as many items as it can. */ full: boolean; onItem: () => void; onPoll: () => void }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const run = (what: () => void) => { setAt(null); what(); };
  return <>
    <IconButton icon="plus" label="Add to the message" haspopup="menu" expanded={!!at} onClick={(e) => { const r = (e.currentTarget as HTMLElement).getBoundingClientRect(); setAt(at ? null : { x: r.right - ADD_WIDTH, y: r.top - 4 }); }} />
    {at && <Popover x={at.x} y={at.y} up width={ADD_WIDTH} label="Add to the message" onClose={() => setAt(null)}>
      <MenuItem icon="kanban" disabled={full} {...(full ? { sub: `${MAX_ITEMS} at most` } : {})} onClick={() => run(onItem)}>Task or project</MenuItem>
      <MenuItem icon="chart" onClick={() => run(onPoll)}>Poll</MenuItem>
    </Popover>}
  </>;
}

// ---------------------------------------------------------------- recipients

interface Chip { address: Address; label: string }

/** Chips plus what is being typed; `commit()` turns the typed text into a chip (or an error) before a submit. */
function useRecipients(people: Person[], o: { outside: boolean; remote: boolean; orgName: string; single?: boolean }, initialText = "") {
  const [chips, setChips] = useState<Chip[]>([]);
  const [text, setText] = useState(initialText);
  const [error, setError] = useState("");
  const add = (c: Chip) => { setChips((x) => (x.some((y) => y.address === c.address) ? x : o.single ? [c] : [...x, c])); setText(""); setError(""); };
  const commit = (): Chip[] | null => {
    if (!text.trim()) return chips;
    const r = resolveRecipient(text, people, o);
    if ("error" in r) { setError(r.error); return null; }
    const next = chips.some((y) => y.address === r.address) ? chips : o.single ? [r] : [...chips, r];
    setChips(next); setText(""); setError("");
    return next;
  };
  const addMany = (list: readonly Chip[]) => setChips((x) => [...x, ...list.filter((c) => !x.some((y) => y.address === c.address))]);
  const reset = (next = "") => { setChips([]); setText(next); setError(""); };
  return { chips, text, error, reset, setText: (t: string) => { setText(t); setError(""); }, add, addMany, commit, remove: (a: Address) => setChips((x) => x.filter((y) => y.address !== a)), people, o };
}
type Recipients = ReturnType<typeof useRecipients>;

/** `onDone`: Enter in the empty box, once somebody is chosen. */
function RecipientPicker({ r, label, id, hint, onEdit, onDone }: { r: Recipients; label: string; id: string; hint?: ComponentChildren; onEdit?(): void; onDone?(): void }) {
  const input = useRef<HTMLInputElement>(null);
  const current = () => input.current?.value === r.text;
  const edit = (action: () => void) => { onEdit?.(); action(); };
  const remove = (event: MouseEvent, address: Address) => {
    const field = input.current, button = event.currentTarget;
    const doc = field?.ownerDocument;
    if (event.detail === 0 && field?.isConnected && doc?.activeElement === button && doc.hasFocus()) {
      field.focus({ preventScroll: true });
    }
    edit(() => r.remove(address));
  };
  // Somebody picked left the box empty and nothing was said: a wrong pick was only seen.
  const [said, setSaid] = useState("");
  const had = useRef(r.chips);
  useEffect(() => {
    const was = had.current, now = r.chips;
    had.current = now;
    const came = now.filter((c) => !was.some((x) => x.address === c.address)), went = was.filter((c) => !now.some((x) => x.address === c.address));
    // Everyone of a place at once is said beside the button that adds them.
    const [first, more] = came.length ? came : went;
    if (first && !more) setSaid(`${first.label} ${came.length ? "added" : "removed"}`);
  }, [r.chips]);
  const labelCounts = new Map<string, number>();
  for (const chip of r.chips) labelCounts.set(chip.label, (labelCounts.get(chip.label) ?? 0) + 1);

  const [highlight, renderHighlight] = useState(0);
  const selection = useRef(0);
  const picked = useRef(false);
  const setActive = (index: number) => { selection.current = index; renderHighlight(index); };
  const [focused, setFocused] = useState(false);
  const options = focused && r.text.trim() ? suggest(r.people.filter((p) => !r.chips.some((c) => c.address === p.address)), r.text) : [];
  const listId = `${id}-list`;
  const indexOf = (index: number) => Math.max(0, Math.min(index, options.length - 1));
  const active = indexOf(highlight);
  const choose = (p: Person) => {
    if (picked.current || !current()) return;
    picked.current = true;
    edit(() => r.add({ address: p.address, label: p.name }));
    setActive(0);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
    if (options.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
      e.preventDefault();
      if (current()) setActive((indexOf(selection.current) + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
      return;
    }
    if (e.key === "Enter" || e.key === "," || e.key === ";") {
      if (!r.text.trim() && current()) {
        if (e.key === "Enter" && !e.repeat && onDone && r.chips.length) { e.preventDefault(); onDone(); }
        return;
      }
      e.preventDefault();
      if (!current() || e.repeat || picked.current) return;
      const p = options[indexOf(selection.current)];
      if (p) choose(p); else edit(() => { r.commit(); });
      setActive(0);
      return;
    }
    if (e.key === "Backspace" && !e.repeat && current() && !r.text && r.chips.length) { const last = r.chips[r.chips.length - 1]; if (last) edit(() => r.remove(last.address)); }
    if (e.key === "Escape" && options.length) { e.preventDefault(); e.stopPropagation(); setFocused(false); }
  };
  return (
    <div class="msg-field">
      <label class="lbl" for={id}>{label}</label>
      <div class="msg-chips inp" data-error={r.error ? "" : undefined}>
        {r.chips.map((c) => {
          const address = addressParts(c.address);
          // Only repeat the canonical recipient address already shown in this chip's tooltip.
          const identity = address && (labelCounts.get(c.label) ?? 0) > 1 ? c.address : undefined;
          const host = address?.host;
          return <span key={c.address} class="msg-chip" title={c.address}>
            {c.label}{identity ? <span class="muted ell">· {identity}</span> : host ? <span class="muted">@{host}</span> : null}
            <button type="button" class="msg-chip-x" aria-label={`Remove ${c.label}${identity ? ` (${identity})` : ""}`} title={`Remove ${c.label}`}
              onClick={e => remove(e, c.address)}><Icon name="x" size={12} /></button>
          </span>;
        })}
        <input ref={input} id={id} value={r.text} autoComplete="off" role="combobox" aria-autocomplete="list" aria-expanded={options.length > 0} aria-controls={listId}
          aria-activedescendant={options.length ? `${listId}-${active}` : undefined} aria-invalid={r.error ? true : undefined} aria-describedby={`${id}-hint`}
          placeholder={r.chips.length && r.o.single ? "" : "Name, email or address"}
          onInput={e => {
            const field = e.currentTarget;
            picked.current = false;
            edit(() => r.setText(field.value));
            setActive(0);
            if (field.ownerDocument.activeElement === field && field.ownerDocument.hasFocus()) setFocused(true);
          }} onKeyDown={onKey}
          onFocus={() => setFocused(true)} onBlur={() => { setFocused(false); if (current() && !picked.current) r.commit(); }} />
      </div>
      {options.length > 0 && (
        <ul id={listId} class="msg-people msg-people-below" role="listbox" aria-label={`${label}: people`}>
          {options.map((p, i) => (
            <li key={p.address} id={`${listId}-${i}`} role="option" aria-selected={i === active} onMouseDown={(e) => { e.preventDefault(); choose(p); }}>
              {p.name}{p.email && <span class="muted"> {p.email}</span>}
            </li>
          ))}
        </ul>
      )}
      <span class="sr-only" role="status">{said}</span>
      <div id={`${id}-hint`} class="hint">{r.error ? <span role="alert" class="msg-error">{r.error}</span> : hint}</div>
    </div>
  );
}

// ---------------------------------------------------------------- sending outside (PTL-03)

/**
 * Before anything goes to another portal: that it leaves the organisation, and how it travels (this portal, signed, the
 * other portal, which keeps its own copy). Nothing when every recipient is here. `compact` is the line over a thread's composer.
 */
function OutsideRoute({ hosts, compact = false }: { hosts: string[]; compact?: boolean }) {
  const s = useSession();
  if (!hosts.length) return null;
  const org = s.org.name;
  const here = s.portalHost || "Your portal";
  if (compact) {
    return (
      <p class="msg-note msg-outside-compact" role="note">
        <Pill kind="warn" dot>Outside {org}</Pill> Goes from {here} to {hosts.join(", ")}, signed by your portal.
      </p>
    );
  }
  return (
    <div class="msg-outside" role="note" aria-label="Sending outside">
      <span><Pill kind="warn" dot>Outside {org}</Pill></span>
      <div class="msg-route">
        <span class="msg-route-stop">{here}</span>
        <i>→ signed →</i>
        {hosts.map((h) => <span key={h} class="msg-route-stop">{h}</span>)}
      </div>
      <p class="hint">It travels portal to portal, signed by your portal, and the other portal keeps its own copy. Nothing else from {org} goes with it.</p>
    </div>
  );
}

// ---------------------------------------------------------------- new conversation

function scopeOptions(s: Session): PlaceOption[] {
  const out: { value: string; label: string }[] = [];
  for (const w of s.org.workspaces ?? []) {
    out.push({ value: `workspace:${bare(w.id)}`, label: w.name });
    for (const p of w.projects ?? []) out.push({ value: `project:${bare(p.id)}`, label: `${w.name} › ${p.name}` });
  }
  return out;
}

function NewConversation({ initial, initialTo = "", initialProject = "", msgs, me, directory, outside, onClose, onOpened, onQueued, onSentWithoutThread }: {
  initial: ConversationKind; initialTo?: string; initialProject?: string; msgs: MiniMessages; me: Address; directory: Person[]; outside: boolean;
  onClose: () => void; /** `write`: it is new, and its first message comes next. */ onOpened: (c: Conversation, write?: boolean) => void; onQueued: () => void; onSentWithoutThread: () => void;
}) {
  const s = useSession();
  const [kind, setKind] = useState<ConversationKind>(initial);
  const people = useMemo(() => directory.filter((p) => p.address !== me), [directory, me]);
  const base = { outside, orgName: s.org.name };
  const dmTo = useRecipients(people, { ...base, remote: true, single: true }, initialTo);
  const channelMembers = useRecipients(people, { ...base, remote: false });
  const mailTo = useRecipients(people, { ...base, remote: true });
  // Where someone may only look, the Portal takes no channel from them: those places are not in the list.
  const places = useMemo(() => scopeOptions(s), [s.org]);
  const scopes = useMemo(() => places.filter((p) => mayWriteTo(s, p.value)), [places]);
  const ctxWs = bare(mini.context?.workspace);
  const [scope, setScope] = useState(() => scopes.find((x) => x.value === `project:${initialProject}`)?.value ?? scopes.find((x) => x.value === `workspace:${ctxWs}`)?.value ?? scopes[0]?.value ?? "");
  const [title, setTitle] = useState("");
  const [mailText, paintMailText] = useState({ subject: "", body: "" });
  const currentMailText = useRef(mailText);
  const setMailText = (next: typeof mailText) => { currentMailText.current = next; paintMailText(next); };
  const editMailText = (field: keyof typeof mailText, value: string) => setMailText({ ...currentMailText.current, [field]: value });
  const composingMail = useRef<keyof typeof mailText>();
  const [unfinishedMail, setUnfinishedMail] = useState(false);
  const startMailText = (field: keyof typeof mailText) => { composingMail.current = field; setUnfinishedMail(true); };
  const finishMailText = (field: keyof typeof mailText, text: string) => {
    if (composingMail.current !== field) return;
    editMailText(field, text);
    composingMail.current = undefined;
    setUnfinishedMail(false);
  };
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false), live = useRef(false);
  const destinationRevision = useRef(0);
  const reviewedDestination = destinationRevision.current;
  const seenLink = useRef(initialTo);
  const editedDmRecipient = useRef(false);
  const [target, paintTarget] = useState("");
  const pendingTarget = useRef("");
  const setTarget = (recipient: string) => { pendingTarget.current = recipient; paintTarget(recipient); };
  const switchTo = (recipient: string, discard = false) => {
    destinationRevision.current++;
    if (discard) {
      mailTo.reset(); channelMembers.reset();
      setMailText({ subject: "", body: "" }); setTitle("");
      composingMail.current = undefined; setUnfinishedMail(false);
    }
    editedDmRecipient.current = false;
    dmTo.reset(recipient);
    setKind("dm"); setError(""); setTarget("");
  };
  useLayoutEffect(() => {
    if (seenLink.current === initialTo) return;
    seenLink.current = initialTo;
    if (!initialTo) return;
    const { subject, body } = currentMailText.current;
    const hasDraft = !!composingMail.current || editedDmRecipient.current || [body, subject, title, mailTo.text, channelMembers.text].some(value => value.trim()) ||
      mailTo.chips.length > 0 || channelMembers.chips.length > 0;
    if (hasDraft || submitting.current) {
      destinationRevision.current++;
      setTarget(initialTo);
    } else switchTo(initialTo);
  }, [initialTo]);
  const changeDestination = <T,>(set: (value: T) => void, value: T) => {
    if (submitting.current || composingMail.current) return;
    destinationRevision.current++;
    set(value);
    setError("");
  };
  useLayoutEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);
  const close = () => {
    if (submitting.current) return;
    if (pendingTarget.current) setTarget("");
    else onClose();
  };
  const outsideHint = outside ? "Someone on another portal: user:<id>@host or bot:<owner>/<bot>@host." : `${s.org.name} does not exchange mail with other organisations, so only people here can be reached.`;

  const submit = async () => {
    if (submitting.current || !live.current || pendingTarget.current || composingMail.current || reviewedDestination !== destinationRevision.current) return;
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      if (kind === "dm") {
        const to = dmTo.commit();
        if (!to) return;
        if (!to.length) { setError("Pick the person to message."); return; }
        const conversation = await msgs.create({ kind: "dm", members: [to[0]!.address] });
        if (live.current) { going.current = true; onOpened(conversation, true); }
      } else if (kind === "channel") {
        const members = channelMembers.commit();
        if (!members) return;
        if (!title.trim()) { setError("Give the channel a title."); return; }
        const refusal = titleRefusal(title);
        if (refusal) { setError(refusal); return; }
        const [k, id] = scope.split(":");
        if (!id || !scopes.some(option => option.value === scope)) { setError("Pick the workspace or project the channel belongs to."); return; }
        const conversation = await msgs.create({ kind: "channel", title: title.trim(), scope: k === "project" ? { kind: "project", id } : { kind: "workspace", id }, members: members.map((c) => c.address) });
        if (live.current) { going.current = true; onOpened(conversation, true); }
      } else {
        const { subject, body } = currentMailText.current;
        const to = mailTo.commit();
        if (!to) return;
        if (!to.length) { setError("Add at least one person to mail."); return; }
        if (!subject.trim()) { setError("Give the mail a subject."); return; }
        if (!body.trim()) { setError("Write the mail."); return; }
        const m = await msgs.mail.send({ to: to.map((c) => c.address), subject: subject.trim(), body });
        if (!live.current) return;
        if (m.pending || !m.conversation) { onQueued(); return; }
        let conversation: Conversation;
        try { conversation = await msgs.get(m.conversation); }
        catch { if (live.current) onSentWithoutThread(); return; }
        if (live.current) onOpened(conversation);
      }
    } catch (e) { if (live.current) setError(explain(e)); } finally { submitting.current = false; if (live.current) setBusy(false); }
  };
  const recipientFields = useRef<HTMLFieldSetElement>(null);
  const canEscape = () => {
    const fields = recipientFields.current;
    const active = fields?.ownerDocument.activeElement;
    // The dialog's capture listener runs before the focused recipient picker can dismiss its suggestions.
    return !active || !fields?.contains(active) || !active.matches('.msg-chips input[aria-expanded="true"]');
  };
  const [scopeKind = "", scopeId = ""] = scope.split(":"), group = groupOf(s, { kind: scopeKind, id: scopeId });
  /** The people of the place are on their way into the field: a channel made now would be without them. */
  const [gathering, setGathering] = useState(false);
  // One name for a direct message is soon picked again; a title, a list of people or a mail is not.
  const written = [title, mailText, ...[mailTo, channelMembers].map((r) => [r.text, r.chips.map((c) => c.address)])];
  const blank = useRef(written).current;
  /** The conversation is opening: the keyboard goes on to its message box, not back to "New", which a typed space would press again. */
  const going = useRef(false);
  const verb = kind === "dm" ? "Message" : kind === "channel" ? "Create channel" : "Send mail";
  return (
    <Dialog title="New conversation" width={520} canEscape={canEscape} onClose={close} typed={target ? blank : written}
      first={initial === "channel" ? undefined : ".msg-chips input"} mayRestore={() => !going.current}
      footer={<><Button onClick={close} disabled={busy || !!target}>Cancel</Button><Button kind="primary" disabled={busy || !!target || unfinishedMail || gathering} onClick={() => void submit()}>{busy ? "Working…" : verb}</Button></>}>
      {target && <div role="status">
        <p>A link to message {target} arrived. Your draft still has its original recipients.</p>
        <Button disabled={busy} onClick={() => { if (pendingTarget.current === target) setTarget(""); }}>Keep editing draft</Button>
        <Button disabled={busy} onClick={() => { if (pendingTarget.current === target) switchTo(target, true); }}>Discard draft and open direct message</Button>
      </div>}
      <fieldset ref={recipientFields} disabled={busy || !!target} style={{ display: "contents" }}>
      <Segmented<ConversationKind> kind="choice" label="Kind" value={kind} onChange={(k) => changeDestination(setKind, k)} items={[{ value: "dm", label: "Direct message" }, { value: "channel", label: "Channel" }, { value: "mail", label: "Mail" }]} />
      {kind === "dm" && <RecipientPicker r={dmTo} id="msg-new-dm" onEdit={() => { editedDmRecipient.current = true; destinationRevision.current++; }} label="To" hint={outsideHint} onDone={() => void submit()} />}
      {kind === "dm" && <OutsideRoute hosts={outsideHosts(dmTo.chips.map((c) => c.address))} />}
      {kind === "channel" && (
        <>
          <Field label="Title" value={title} onInput={setTitle} placeholder="design-reviews" autoFocus />
          {scopes.length
            ? <Select label="Belongs to" value={scope} options={scopes} onChange={(value) => changeDestination(setScope, value)} hint="Members of that workspace or project can be added. Channels stay inside the organisation." />
            : <p class="hint">{places.length ? "You can only look in the workspaces and projects you are in, so you cannot start a channel there." : "You are in no workspace or project yet, so you cannot start a channel."}</p>}
          <RecipientPicker r={channelMembers} id="msg-new-members" onEdit={() => { destinationRevision.current++; }} label="Members" hint="You are a member too. Add more later from the channel's members." />
          {group && <EveryoneHere key={scope} group={group} has={[me, ...channelMembers.chips.map((c) => c.address)]} onBusy={setGathering}
            onAdd={(list) => { destinationRevision.current++; channelMembers.addMany(list); }} />}
        </>
      )}
      {kind === "mail" && (
        <>
          <RecipientPicker r={mailTo} id="msg-new-to" onEdit={() => { destinationRevision.current++; }} label="To" hint={outsideHint} />
          <OutsideRoute hosts={outsideHosts(mailTo.chips.map((c) => c.address))} />
          <Field label="Subject" value={mailText.subject} onInput={value => editMailText("subject", value)}
            onCompositionStart={() => startMailText("subject")} onCompositionEnd={value => finishMailText("subject", value)} />
          <div onCompositionStart={() => startMailText("body")} onCompositionEnd={event => {
            if (event.target instanceof HTMLTextAreaElement) finishMailText("body", event.target.value);
          }}>
            <TextArea label="Message" rows={5} value={mailText.body} onInput={value => editMailText("body", value)} />
          </div>
        </>
      )}
      </fieldset>
      <ErrorNote error={error || null} />
    </Dialog>
  );
}

// ---------------------------------------------------------------- members

function MembersPanel({ conv, item, msgs, me, names, directory, onClose, onChanged, onLeft }: {
  conv: Conversation; /** It is an item's discussion, not a channel people made. */ item: boolean; msgs: MiniMessages; me: Address; names: Names; directory: Person[];
  onClose: () => void; onChanged: (c: Conversation) => void; onLeft: () => void;
}) {
  const s = useSession();
  const word = item ? "discussion" : "channel";
  const manage = conv.kind === "channel" && (conv.createdBy === s.me.user.id || s.isAdmin);
  const candidates = useMemo(() => directory.filter((p) => !conv.members.includes(p.address)), [directory, conv.members]);
  const add = useRecipients(candidates, { outside: false, remote: false, orgName: s.org.name });
  const [gathering, setGathering] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const change = async (o: { add?: Address[]; remove?: Address[] }) => {
    setBusy(true); setError("");
    const h = msgs.open(conv.id);
    try { onChanged(await h.members(o)); return true; } catch (e) { setError(explain(e)); return false; } finally { h.close(); setBusy(false); }
  };
  const addAll = async () => {
    const list = add.commit();
    if (!list?.length) return;
    if (await change({ add: list.map((c) => c.address) })) list.forEach((c) => add.remove(c.address));
  };
  const leave = async () => {
    const mine = conv.mine.map((m) => m.address);
    const yours = mine.filter((a) => a !== me);
    const ok = await confirmDialog({
      title: `Leave ${conv.kind === "channel" ? `this ${word}` : "this mail"}?`,
      body: `You stop getting its messages${yours.length ? `, and so do ${yours.map((a) => whoText(a, names)).join(", ")}` : ""}. Someone in it can add you again.`,
      confirmLabel: "Leave", danger: true,
    });
    if (!ok) return;
    if (await change({ remove: mine.length ? mine : [me] })) onLeft();
  };
  const group = groupOf(s, conv.scope);
  const emailOf = useMemo(() => new Map(directory.map((p) => [p.address, p.email])), [directory]);
  const ordered = [...conv.members].sort((a, b) => (a === me ? -1 : b === me ? 1 : whoText(a, names).localeCompare(whoText(b, names))));
  return (
    <Sheet title="Members" sub={`${conv.members.length} in ${conversationTitle(conv as MailItem, names, me)}`} onClose={onClose}
      footer={conv.kind !== "dm" ? <Button kind="danger" icon="logout" disabled={busy} onClick={() => void leave()}>Leave</Button> : undefined}>
      <ul class="msg-members" aria-label="Members">
        {ordered.map((a) => {
          const l = addressLabel(a, names);
          // Someone in this organisation is known by email; the address itself is only for people and bots who have none here.
          const email = a === me ? s.me.user.email : emailOf.get(a);
          return (
            <li key={a} title={a}>
              <Avatar name={a === me ? s.me.user.name || s.me.user.email : addressLabel(a, names).name} size={28} />
              <span class="msg-member-name ell">{whoText(a, names, me)}{l.host && a !== me ? <span class="msg-host">@{l.host}</span> : null}</span>
              {email ? <span class="muted ell msg-member-id">{email}</span> : <code class="muted ell msg-member-id">{a}</code>}
              {manage && a !== me && <IconButton icon="x" label={`Remove ${whoText(a, names)}`} disabled={busy} onClick={() => void change({ remove: [a] })} />}
            </li>
          );
        })}
      </ul>
      {manage && (
        <div class="msg-members-add">
          <RecipientPicker r={add} id="msg-add-member" label="Add people" hint={`People in this ${word}'s workspace or project.`} />
          {group && <EveryoneHere group={group} has={[...conv.members, ...add.chips.map((c) => c.address)]} disabled={busy} onBusy={setGathering} onAdd={add.addMany} />}
          <Button disabled={busy || gathering || (!add.chips.length && !add.text.trim())} onClick={() => void addAll()}>{`Add to ${word}`}</Button>
        </div>
      )}
      {!manage && conv.kind === "channel" && <p class="hint">Only whoever started the {word}, or an organisation admin, adds and removes people.</p>}
      <ErrorNote error={error || null} />
    </Sheet>
  );
}

