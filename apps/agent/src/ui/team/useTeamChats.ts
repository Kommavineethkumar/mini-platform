// What the Shared chats page and the share dialog both stand on: the list's room, what this device remembers, and the few things
// a person can do. One room is open for both. docs/design/agent-shared-chats.md
import { useCollabRoom } from "@mini/kit";
import type { CollabScope } from "@mini/sdk";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { readChatWithRuns } from "../../core/recall";
import { fetchCopy, OFFLINE, ShareProblem } from "../../core/team/copy";
import { type Check, checkCheck, type Checks, CHECKS_ROOM, checksOf, NO_CHECKS } from "../../core/team/checks";
import { type Device, type DeviceKv, deviceFor, type Mine } from "../../core/team/device";
import { markOf } from "../../core/team/fresh";
import { askMate, cantDo, checkAnswer, clearChecks, clearParts, clearTips, clearWatches, type Desk, dropTip, dropTop, dropWant, endShares, finishPart, follow, givePart, hush, keepTop, type ListRoom, markUsed, type Parcel, shareChat, stopSharing, suggest, sweep, sweepChecks, sweepDoing, sweepNext, sweepParts, sweepTips, sweepTop, sweepWants, sweepWatches, takePart, tell, uncheckAnswer, unfollow, updateChat, watchChat } from "../../core/team/jobs";
import { checksNow, rowsNow } from "../../core/team/look";
import { checkNext, NEXT_ROOM, startedFrom, trailOf } from "../../core/team/next";
import { checkDoing, type DoingState, doingOf, NOW_ROOM } from "../../core/team/now";
import { checkPart, type Part, partId, PARTS_ROOM, partsIn, partsOf } from "../../core/team/parts";
import { chatRows, checkChat, CHATS_ROOM, type Choices, choicesOf, copyRoom, mayStop, parseCopy, type Person, type Row, type SharedChat, type SharedCopy, type StandItem } from "../../core/team/shared";
import { newFrom, readTo } from "../../core/team/since";
import { calledIn, named } from "../../core/team/names";
import { checkTip, NO_TIPS, type Tip, type Tips, TIPS_ROOM, tipsOf } from "../../core/team/tips";
import { checkTop, type Top, TOP_ROOM, topOf } from "../../core/team/top";
import { askedOf, chatOfWant, checkWant, type Mate, overIn, type Want, wantId, WANTS_ROOM, wantsOf } from "../../core/team/wants";
import { checkWatch, WATCH_ROOM, watchersOf } from "../../core/team/watch";
import type { Controller } from "../controller";
import { matesFor, useNames } from "./names";
import { opener, teamName, useRoom } from "./rooms";
import { tellFollowers, tellLater, tellPicked, useClearTold } from "./told";

export type TeamState = "loading" | "failed" | "removed" | "offline" | "live";
/** The person's own chat behind a share, compared with what they shared. */
export type OwnState = { kind: "here"; chat: string; /** Messages that came after, and were neither shared nor left out. */ fresh: number; /** Teammates may see when its agent is working. */ tells: boolean } | { kind: "gone" };
export interface TeamHost {
  team: string;
  scopeKey: string;
  me: Person | undefined;
  rows: SharedChat[];
  state: TeamState;
  retry: () => void;
  readOnly: boolean;
  mark: (chat: SharedChat) => "New" | "Updated" | undefined;
  mayStop: (chat: SharedChat) => boolean;
  read: (chat: SharedChat, signal: AbortSignal) => Promise<SharedCopy>;
  /** In a copy that was read here: the place of the first message that came since the person read it last. */
  since: (chat: SharedChat) => number | undefined;
  /** The same words for a search, which is no reading: the chat keeps its mark. */
  peek: (chat: SharedChat, signal: AbortSignal) => Promise<SharedCopy>;
  /** Undefined for a chat someone else shares, or one this device knows nothing about. */
  own: (chat: SharedChat) => Promise<OwnState | undefined>;
  /** Goes up each time this device has noted what it shared, for what `own` last said. */
  noted: number;
  stop: (chat: SharedChat) => Promise<void>;
  /** One of the person's own chats, as the dialog shows it, with what they shared of it before. */
  prepare: (chatId: string) => Promise<{ title: string; choices: Choices; before?: { chat: SharedChat; mine: Mine }; /** The teammate's shared chat it was started from, while that is still shared. */ from?: SharedChat } | undefined>;
  /** The shared chat this one goes on from, when whoever shared it said so. */
  from: (chat: SharedChat) => SharedChat | undefined;
  /** Shared chats that go on from this one, newest first. */
  on: (chat: SharedChat) => readonly { chat: SharedChat; at: number }[];
  /** Say what the person's own shared chat goes on from, or take that back. */
  follow: (chat: SharedChat, after: SharedChat | undefined) => Promise<void>;
  /** Whether a chat is being worked on, when its owner chose to show it. */
  doing: (chat: SharedChat) => { is: DoingState; at: number } | undefined;
  /** What its owner shows can be changed now. */
  tellLive: boolean;
  tell: (chat: SharedChat, on: boolean) => Promise<void>;
  /** What teammates suggested for a chat. */
  tips: (chat: SharedChat) => Tips;
  /** Suggestions can be sent and answered now. */
  tipsLive: boolean;
  suggest: (chat: SharedChat, text: string) => Promise<void>;
  /** Who does a line of a chat's checklist, by its words. */
  part: (chat: SharedChat, text: string) => Part | undefined;
  /** Parts can be taken and given back now. */
  partsLive: boolean;
  take: (chat: SharedChat, text: string) => Promise<void>;
  give: (part: Part) => Promise<void>;
  /** Tells the owner too, as a suggestion for their message box. */
  finish: (part: Part, text: string, note: string) => Promise<void>;
  /** Whom a chat's owner asked for a line, or who said they can't, by the line's words. */
  want: (chat: SharedChat, text: string) => Want | undefined;
  /** Lines of a chat this person is on. */
  onMe: (chat: SharedChat) => number;
  /** What this person is asked to do, the oldest first. */
  asked: readonly { chat: SharedChat; id: string; at: number }[];
  /** Lines of a chat that someone who was asked can't do. */
  turnedDown: (chat: SharedChat) => number;
  /** Someone can be asked, and can answer, now. */
  wantsLive: boolean;
  /** Who can be asked. */
  mates: () => Promise<readonly Mate[]>;
  askFor: (chat: SharedChat, text: string, to: Person) => Promise<void>;
  /** Tell these people in their inbox that there is this chat. */
  point: (chat: SharedChat, people: readonly Person[]) => Promise<void>;
  cant: (want: Want) => Promise<void>;
  unask: (want: Want) => Promise<void>;
  /** What teammates said about a chat's answers, while the page is open. */
  checks: (chat: SharedChat) => Checks;
  /** The same, asked for once where the page isn't open. Empty when it can't be had. */
  checked: (chat: SharedChat, signal: AbortSignal) => Promise<Checks>;
  /** Answers can be checked now. */
  checksLive: boolean;
  /** Say that an answer is right, or what is wrong with it. That reaches the owner as a suggestion too. */
  check: (chat: SharedChat, answer: string, wrong?: string) => Promise<void>;
  uncheck: (check: Check) => Promise<void>;
  /** Chats the team keeps at the top, by id, the last one put there first. */
  top: ReadonlyMap<string, Top>;
  /** What is at the top can be changed now. */
  topLive: boolean;
  keep: (chat: SharedChat, on: boolean) => Promise<void>;
  /** Who is told in their inbox when the chat is updated, those who asked first in front. */
  watchers: (chat: SharedChat) => readonly Person[];
  /** That can be asked for, and taken back, now. */
  watchLive: boolean;
  watch: (chat: SharedChat, on: boolean) => Promise<void>;
  used: (tip: Tip) => Promise<void>;
  drop: (tip: Tip) => Promise<void>;
  send: (parcel: Parcel, replaces: SharedChat | undefined, signal: AbortSignal) => Promise<SharedChat | undefined>;
}

const BROKEN = "This copy can't be read by this version of Mini. Update Mini, then try again.";

export function useTeamChats(c: Controller, scope: CollabScope | undefined, showing: boolean, tipping = showing, following = showing, parting = showing, wanting = tipping || parting): TeamHost | undefined {
  const mini = c.mini, workspace = mini.context?.workspace, scopeKey = scope?.key;
  const { room, failed, retry } = useRoom(mini, scope ? CHATS_ROOM : null, scopeKey, checkChat);
  const live = useCollabRoom(room), names = useNames(mini, scope, live.entries);
  const tipRoom = useRoom(mini, scope && tipping ? TIPS_ROOM : null, scopeKey, checkTip).room;
  const tipLive = useCollabRoom(tipRoom);
  // Counts the chats whose time came to an end while this is open.
  const [ends, setEnds] = useState(0);
  const rows = useMemo(() => chatRows(named(live.entries, names)), [live.entries, names, ends]);
  const nextEnd = Math.min(...rows.map((r) => r.until ?? Infinity));
  useEffect(() => {
    if (nextEnd === Infinity) return;
    // A timer takes no more than some 24 days. A later end is looked at again by then.
    const timer = setTimeout(() => setEnds((n) => n + 1), Math.min(Math.max(nextEnd - Date.now(), 0) + 50, 2_000_000_000));
    return () => clearTimeout(timer);
  }, [nextEnd, ends]);
  const tips = useMemo(() => tipsOf(named(tipLive.entries, names), rows), [tipLive.entries, rows]);
  const nowRoom = useRoom(mini, scope && showing ? NOW_ROOM : null, scopeKey, checkDoing).room;
  const nowLive = useCollabRoom(nowRoom);
  const nextRoom = useRoom(mini, scope && following ? NEXT_ROOM : null, scopeKey, checkNext).room;
  const nextLive = useCollabRoom(nextRoom);
  const trail = useMemo(() => trailOf(nextLive.entries, rows), [nextLive.entries, rows]);
  const watchRoom = useRoom(mini, scope && following ? WATCH_ROOM : null, scopeKey, checkWatch).room;
  const watchLive = useCollabRoom(watchRoom);
  const watchers = useMemo(() => watchersOf(named(watchLive.entries, names), rows), [watchLive.entries, rows]);
  const partRoom = useRoom(mini, scope && parting ? PARTS_ROOM : null, scopeKey, checkPart).room;
  const partLive = useCollabRoom(partRoom);
  const parts = useMemo(() => partsOf(named(partLive.entries, names), rows), [partLive.entries, rows]);
  const wantRoom = useRoom(mini, scope && wanting ? WANTS_ROOM : null, scopeKey, checkWant).room;
  const wantLive = useCollabRoom(wantRoom);
  // Where nothing shows who has which line, an ask counts until it is taken away.
  const wants = useMemo(() => wantsOf(named(wantLive.entries, names), rows, parts), [wantLive.entries, rows, parts]);
  const checkRoom = useRoom(mini, scope && showing ? CHECKS_ROOM : null, scopeKey, checkCheck).room;
  const checkLive = useCollabRoom(checkRoom);
  const checks = useMemo(() => checksOf(named(checkLive.entries, names), rows), [checkLive.entries, rows]);
  const topRoom = useRoom(mini, scope && showing ? TOP_ROOM : null, scopeKey, checkTop).room;
  const topLive = useCollabRoom(topRoom);
  const top = useMemo(() => topOf(named(topLive.entries, names), rows), [topLive.entries, rows]);
  // A word that is not said again goes stale by itself, so it is looked at again now and then.
  const [look, setLook] = useState(0);
  const doing = useMemo(() => doingOf(nowLive.entries, rows), [nowLive.entries, rows, look]);
  useEffect(() => {
    if (!doing.size) return;
    const timer = setInterval(() => setLook((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, [doing.size > 0]);
  const me = scope?.self?.id ? { id: scope.self.id, name: (scope.self.name || "Someone").trim() || "Someone" } : undefined;
  /** A chat is no longer shared: Mini lets go of its title in what it keeps for the team. */
  const gone = (id: string) => c.mini.shared?.gone?.(id);
  const readOnly = !scope?.capabilities.canWrite || !me || (!!room && live.readOnly);
  const state: TeamState = failed ? "failed" : !room || live.status === "loading" ? "loading" : live.status === "access-removed" || live.status === "closed" ? "removed" : live.status === "offline" ? "offline" : "live";
  const open = useMemo(() => opener(mini), [mini]);
  const device = useMemo<Device | undefined>(() => scopeKey === undefined ? undefined : deviceFor(mini.kv as unknown as DeviceKv, workspace, scopeKey), [mini, workspace, scopeKey]);

  // Work that is under way stops when the team changes or the last of the page and the dialog closes.
  const visit = useRef(new AbortController());
  useEffect(() => { const mine = new AbortController(); visit.current = mine; return () => mine.abort(); }, [scopeKey]);
  const desk = (signal: AbortSignal): Desk => {
    if (!room || !device || !me || scopeKey === undefined) throw new ShareProblem(OFFLINE);
    return { open, list: room as unknown as ListRoom, device, scopeKey, me, signal };
  };
  useEffect(() => {
    if (!room || !device || !me || state !== "live" || readOnly) return;
    const mine = desk(visit.current.signal);
    void endShares(mine, gone).then(() => sweep(mine)).catch(() => {});
  }, [room, device, state === "live", readOnly, ends]);

  useEffect(() => { void device?.forgetOld().catch(() => {}); }, [device]);

  const tipsReady = !!tipRoom && tipLive.status === "live" && state === "live" && !readOnly, tipDesk = () => {
    if (!tipRoom) throw new ShareProblem(OFFLINE);
    return tipRoom as unknown as ListRoom;
  };
  useEffect(() => {
    if (!tipsReady || !device) return;
    void sweepTips(desk(visit.current.signal), tipDesk()).catch(() => {});
  }, [tipRoom, device, tipsReady]);

  // What this person's own chats still have waiting stays in their inbox.
  const owned = rows.filter((r) => r.by.id === me?.id);
  const downs = [...wants.values()].filter((w) => w.is === "no").map((w) => chatOfWant(w.id));
  const wantsReady = !!wantRoom && wantLive.status === "live" && state === "live" && !readOnly, wantDesk = () => {
    if (!wantRoom) throw new ShareProblem(OFFLINE);
    return wantRoom as unknown as ListRoom;
  };
  useEffect(() => {
    if (!wantsReady || !device) return;
    void sweepWants(desk(visit.current.signal), wantDesk()).catch(() => {});
  }, [wantRoom, device, wantsReady]);
  useClearTold(c, scope, "chats", calledIn(live.entries, me?.id, names), owned.filter((r) => tips.get(r.id)?.waiting.length || downs.includes(r.id)).map((r) => r.id), tipsReady && wantsReady);
  // What this person is asked waits in their inbox until they take it on or say that they can't.
  const asked = askedOf(wants, me?.id);
  useClearTold(c, scope, "steps", calledIn(wantLive.entries, me?.id, names), asked.map((w) => chatOfWant(w.id)), wantsReady);

  const nowReady = !!nowRoom && nowLive.status === "live" && state === "live" && !readOnly;
  useEffect(() => {
    if (!nowReady || !device) return;
    void sweepDoing(desk(visit.current.signal), nowRoom as unknown as ListRoom).catch(() => {});
  }, [nowRoom, device, nowReady]);

  const nextReady = !!nextRoom && nextLive.status === "live" && state === "live" && !readOnly;
  useEffect(() => {
    if (!nextReady || !device) return;
    void sweepNext(desk(visit.current.signal), nextRoom as unknown as ListRoom).catch(() => {});
  }, [nextRoom, device, nextReady]);

  const partsReady = !!partRoom && partLive.status === "live" && state === "live" && !readOnly, partDesk = () => {
    if (!partRoom) throw new ShareProblem(OFFLINE);
    return partRoom as unknown as ListRoom;
  };
  useEffect(() => {
    if (!partsReady || !device) return;
    void sweepParts(desk(visit.current.signal), partDesk()).catch(() => {});
  }, [partRoom, device, partsReady]);

  const checksReady = !!checkRoom && checkLive.status === "live" && state === "live" && !readOnly, checkDesk = () => {
    if (!checkRoom) throw new ShareProblem(OFFLINE);
    return checkRoom as unknown as ListRoom;
  };
  useEffect(() => {
    if (!checksReady || !device) return;
    void sweepChecks(desk(visit.current.signal), checkDesk()).catch(() => {});
  }, [checkRoom, device, checksReady]);

  const topReady = !!topRoom && topLive.status === "live" && state === "live" && !readOnly;
  useEffect(() => {
    if (!topReady || !device) return;
    void sweepTop(desk(visit.current.signal), topRoom as unknown as ListRoom).catch(() => {});
  }, [topRoom, device, topReady]);

  const watchReady = !!watchRoom && watchLive.status === "live" && state === "live" && !readOnly;
  useEffect(() => {
    if (!watchReady || !device) return;
    void sweepWatches(desk(visit.current.signal), watchRoom as unknown as ListRoom).catch(() => {});
  }, [watchRoom, device, watchReady]);

  // A mark stays until the chat is read or the visit ends, while the device already knows these were seen.
  const [marks, setMarks] = useState<{ of: string | undefined; seen: Record<string, number>; /** The versions that were opened, which seeing the list is not. */ opened: Record<string, number>; /** When. */ at: Record<string, number> }>();
  useEffect(() => {
    if (!device || !showing) return;
    let current = true;
    Promise.all([device.read("seen"), device.read("read")]).then(([seen, read]) => {
      // A note from before versions were kept counts for what the person saw last.
      if (current) setMarks({ of: scopeKey, seen, opened: Object.fromEntries(Object.entries(read).map(([id, to]) => [id, to.v ?? seen[id] ?? 0])), at: Object.fromEntries(Object.entries(read).flatMap(([id, to]) => to.at ? [[id, to.at]] : [])) });
    }, () => {});
    return () => { current = false; };
  }, [device, showing]);
  const settled = state === "live" || state === "offline", ids = rows.map((r) => `${r.id}:${r.version}`).join(" ");
  useEffect(() => {
    if (!showing || !settled || !device || marks?.of !== scopeKey) return;
    void device.change("seen", (seen) => { for (const id of Object.keys(seen)) delete seen[id]; for (const r of rows) seen[r.id] = r.version; }).catch(() => {});
    void device.change("read", (to) => { for (const id of Object.keys(to)) if (!rows.some((r) => r.id === id)) delete to[id]; }).catch(() => {});
  }, [showing, settled, device, ids, marks?.of]);

  // An update of a chat the person follows waits in their inbox until they open the chat. Having the list in sight is not enough.
  const mine = rows.filter((r) => watchers.get(r.id)?.some((w) => w.by.id === me?.id));
  useClearTold(c, scope, "follows", calledIn(watchLive.entries, me?.id, names), mine.filter((r) => (marks?.opened[r.id] ?? 0) < r.version).map((r) => r.id), watchReady && showing && marks?.of === scopeKey);

  // Someone who was pointed to a chat has seen it once they opened it after that.
  useClearTold(c, scope, "shown", calledIn(live.entries, me?.id, names), rows.filter((r) => r.by.id !== me?.id).map((r) => r.id), state === "live" && !readOnly && showing && marks?.of === scopeKey, marks?.at);

  // A teammate may have taken a line on in the moment an update without it went out. Its owner's next look at the copy lets go of that.
  const tidyOwn = useRef<(chat: SharedChat, stands: readonly StandItem[] | undefined) => Promise<void>>(async () => {});
  tidyOwn.current = async (chat, stands) => {
    if (!partsReady || !wantsReady || scopeKey === undefined) return;
    const over = overIn(chat, stands, partDesk().entries() as Row[], wantDesk().entries() as Row[]);
    if (!over.parts.length && !over.wants.length) return;
    // A newer copy may have the line, so this counts only while the list, read after those, still points at this one.
    const now = (await rowsNow(open, CHATS_ROOM, checkChat, scopeKey, visit.current.signal))?.find((r) => r.id === chat.id);
    if ((now?.value as SharedChat | undefined)?.copy !== chat.copy) return;
    await hush(partDesk(), over.parts);
    await hush(wantDesk(), over.wants);
  };

  const copies = useRef(new Map<string, SharedCopy>());
  const news = useRef(new Map<string, number | undefined>());
  useEffect(() => { copies.current.clear(); news.current.clear(); }, [scopeKey, showing]);
  const peek = useCallback(async (chat: SharedChat, signal: AbortSignal) => {
    const held = copies.current.get(chat.copy);
    if (held) return held;
    if (scopeKey === undefined || !device) throw new ShareProblem(OFFLINE);
    try {
      const copy = parseCopy(await fetchCopy(open, copyRoom(chat.copy), scopeKey, chat, signal));
      if (!copy) throw new ShareProblem(BROKEN);
      if (!signal.aborted) copies.current.set(chat.copy, copy);
      return copy;
    } finally { void device.forget(copyRoom(chat.copy)).catch(() => {}); } // Reading a chat leaves no copy of it here.
  }, [open, scopeKey, device]);
  const read = useCallback(async (chat: SharedChat, signal: AbortSignal) => {
    const copy = await peek(chat, signal);
    // Worked out once for each copy, so what is new stays marked for the visit.
    if (!signal.aborted && device && chat.by.id !== me?.id) await device.change("read", (to) => {
      if (!news.current.has(chat.copy)) news.current.set(chat.copy, newFrom(copy.turns, to[chat.id]));
      to[chat.id] = readTo(copy.turns, chat.version, Date.now());
    }).catch(() => {});
    if (!signal.aborted) setMarks((now) => now?.of === scopeKey ? { of: scopeKey, seen: { ...now?.seen, [chat.id]: chat.version }, opened: { ...now?.opened, [chat.id]: chat.version }, at: { ...now?.at, [chat.id]: Date.now() } } : now);
    if (!signal.aborted && chat.by.id === me?.id) void tidyOwn.current(chat, copy.stands).catch(() => {});
    return copy;
  }, [peek, scopeKey, device, me?.id]);

  const [noted, setNoted] = useState(0);
  if (!scope || scopeKey === undefined) return undefined;
  const place = { workspaceId: scope.workspaceId, projectId: scope.projectId };
  const choices = async (chatId: string) => {
    const found = await readChatWithRuns(c.store, chatId);
    return found && { title: found.conv.title, choices: choicesOf(found.conv, found.runs, found.children, place), after: startedFrom(found.conv.items) };
  };
  return {
    team: teamName(scope), scopeKey, me, rows, state, retry, readOnly, read, peek, since: (chat) => news.current.get(chat.copy),
    mark: (chat) => marks?.of === scopeKey ? markOf(chat, marks.seen, me?.id) : undefined,
    mayStop: (chat) => mayStop(chat, me?.id, scope.role),
    own: async (chat) => {
      const mine = (await device?.read("mine"))?.[chat.id];
      if (!mine) return undefined;
      const now = await choices(mine.chat);
      if (!now) return { kind: "gone" };
      const known = new Set([...mine.sent, ...mine.kept]);
      return { kind: "here", chat: mine.chat, tells: !!mine.tells, fresh: now.choices.ok ? now.choices.turns.filter((t) => !known.has(t.id)).length : 0 };
    },
    noted,
    doing: (chat) => doing.get(chat.id),
    tellLive: nowReady,
    tell: async (chat, on) => {
      if (!nowRoom) throw new ShareProblem(OFFLINE);
      await tell(desk(visit.current.signal), nowRoom as unknown as ListRoom, chat.id, on);
    },
    tips: (chat) => tips.get(chat.id) ?? NO_TIPS,
    tipsLive: tipsReady,
    suggest: async (chat, text) => {
      await suggest(desk(visit.current.signal), tipDesk(), chat.id, text);
      tellLater(c, scope, chat.by, "suggested", chat.id);
    },
    part: (chat, text) => parts.get(partId(chat.id, text)),
    partsLive: partsReady,
    take: async (chat, text) => {
      await takePart(desk(visit.current.signal), partDesk(), chat.id, text);
      // Someone has it, so nobody is asked any more.
      if (wantsReady) void hush(wantDesk(), [wantId(chat.id, text)]).catch(() => {});
    },
    give: async (part) => givePart(desk(visit.current.signal), partDesk(), part),
    finish: async (part, text, note) => {
      await finishPart(desk(visit.current.signal), partDesk(), tipDesk(), part, text, note);
      const chat = rows.find((r) => partId(r.id, text) === part.id);
      if (chat) tellLater(c, scope, chat.by, "finished", chat.id);
    },
    want: (chat, text) => wants.get(wantId(chat.id, text)),
    onMe: (chat) => partsIn([...parts.values()].filter((p) => p.is === "on" && p.by.id === me?.id), chat.id).length,
    asked: asked.flatMap((w) => { const chat = rows.find((r) => r.id === chatOfWant(w.id)); return chat ? [{ chat, id: w.id, at: w.at }] : []; }),
    turnedDown: (chat) => downs.filter((id) => id === chat.id).length,
    wantsLive: wantsReady,
    mates: () => matesFor(mini, scope),
    point: (chat, people) => tellPicked(c, scope, people, "shown", chat.id),
    askFor: async (chat, text, to) => {
      await askMate(desk(visit.current.signal), wantDesk(), chat.id, text, to);
      tellLater(c, scope, to, "asked", chat.id);
    },
    cant: async (want) => {
      await cantDo(desk(visit.current.signal), wantDesk(), want);
      tellLater(c, scope, want.by, "cant", chatOfWant(want.id));
    },
    unask: async (want) => dropWant(desk(visit.current.signal), wantDesk(), want),
    checks: (chat) => checks.get(chat.id) ?? NO_CHECKS,
    checked: async (chat, signal) => checkRoom && checkLive.status === "live" ? checks.get(chat.id) ?? NO_CHECKS : checksNow(open, scopeKey, chat, signal, names),
    checksLive: checksReady && tipsReady,
    check: async (chat, answer, wrong) => {
      const tip = await checkAnswer(desk(visit.current.signal), checkDesk(), tipDesk(), chat.id, answer, wrong);
      if (tip) tellLater(c, scope, chat.by, "wrong", chat.id);
    },
    uncheck: async (check) => uncheckAnswer(desk(visit.current.signal), checkDesk(), tipDesk(), check),
    top,
    topLive: topReady,
    keep: async (chat, on) => {
      if (!topRoom) throw new ShareProblem(OFFLINE);
      await (on ? keepTop : dropTop)(desk(visit.current.signal), topRoom as unknown as ListRoom, chat.id);
    },
    watchers: (chat) => watchers.get(chat.id)?.map((w) => w.by) ?? [],
    watchLive: watchReady,
    watch: async (chat, on) => {
      if (!watchRoom) throw new ShareProblem(OFFLINE);
      await watchChat(desk(visit.current.signal), watchRoom as unknown as ListRoom, chat.id, on);
    },
    used: async (tip) => markUsed(desk(visit.current.signal), tipDesk(), tip),
    drop: async (tip) => dropTip(desk(visit.current.signal), tipDesk(), tip),
    stop: async (chat) => {
      await stopSharing(desk(visit.current.signal), chat);
      gone(chat.id);
      if (tipsReady) await clearTips(tipDesk(), chat.id);
      if (nowReady) await hush(nowRoom as unknown as ListRoom, [chat.id]).catch(() => {});
      if (topReady) await hush(topRoom as unknown as ListRoom, [chat.id]).catch(() => {});
      if (partsReady) await clearParts(partDesk(), chat.id);
      if (wantsReady) await clearParts(wantDesk(), chat.id);
      if (checksReady) await clearChecks(checkDesk(), chat.id);
      if (watchReady) await clearWatches(watchRoom as unknown as ListRoom, chat.id);
      if (nextReady) await unfollow(nextRoom as unknown as ListRoom, [chat.id]).catch(() => {});
    },
    prepare: async (chatId) => {
      const now = await choices(chatId);
      if (!now) return undefined;
      const all = (await device?.read("mine")) ?? {};
      const chat = rows.find((r) => r.by.id === me?.id && all[r.id]?.chat === chatId), mine = chat && all[chat.id];
      const { after, ...own } = now, from = rows.find((r) => r.id === after && r.by.id !== me?.id);
      return { ...own, ...(chat && mine ? { before: { chat, mine } } : {}), ...(from ? { from } : {}) };
    },
    from: (chat) => trail.from.get(chat.id),
    on: (chat) => trail.on.get(chat.id) ?? [],
    follow: async (chat, after) => {
      if (!nextRoom) throw new ShareProblem(OFFLINE);
      await follow(desk(visit.current.signal), nextRoom as unknown as ListRoom, chat.id, after?.id);
    },
    // It stops when the person says so, and when the team changes.
    send: async (parcel, replaces, signal) => {
      const stop = new AbortController(), end = () => stop.abort(), ends = visit.current.signal;
      signal.addEventListener("abort", end);
      ends.addEventListener("abort", end);
      try {
        if (!replaces) return await shareChat(desk(stop.signal), parcel);
        const done = await updateChat(desk(stop.signal), replaces.id, parcel);
        setNoted((n) => n + 1);
        // Whoever was asked for a line that is done, gone or worded another way by now has nothing left to answer, and nobody is on it.
        if (done && (wantsReady || partsReady)) {
          // Read at this moment: someone may have taken a line on while the update went out.
          const over = overIn(done, parcel.stands, partsReady ? partDesk().entries() as Row[] : [], wantsReady ? wantDesk().entries() as Row[] : []);
          if (wantsReady) void hush(wantDesk(), over.wants).catch(() => {});
          if (partsReady) void hush(partDesk(), over.parts).catch(() => {});
        }
        // Another name or note is no news to read. Nobody waits for this: the update is saved.
        if (done && done.copy !== replaces.copy) void (async () => {
          const people = watchReady ? watchers.get(done.id) : watchersOf(named(await rowsNow(open, WATCH_ROOM, checkWatch, scopeKey, ends) ?? [], names), [done]).get(done.id);
          await tellFollowers(c, scope, (people ?? []).map((w) => w.by), done.id);
        })();
        return done;
      }
      finally { signal.removeEventListener("abort", end); ends.removeEventListener("abort", end); }
    },
  };
}
