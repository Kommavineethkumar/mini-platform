// What waits on the person, in the launcher: reads what the shell already holds for the inbox, the approvals and Home while the whole
// of what is typed asks for it (state/needsYou.ts), and does what is picked, by the inbox's own paths. Listing reads nothing for the
// person and marks nothing as read. The floating launcher follows none of this, so there it only leads to the inbox in Mini's window.
import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { ActionInfo } from "@mini/types";
import { agentInbox, dismissFinished, openAgent } from "../../state/agentAttention";
import { lockedNow, presenting, shieldFromGlance } from "../../state/audience";
import { appWords } from "../../state/askWords";
import { screenShared } from "../../state/glanceSafeStore";
import { counted, inboxError, inboxHeard, inboxItems, inboxLoading, inboxTeam, markInboxRead, openInbox, openInboxItem } from "../../state/inbox";
import { openAnswer } from "../../state/inboxAnswer";
import { group, leadsTo, sameWork, workKey } from "../../state/inboxLogic";
import { muteKey } from "../../state/inboxMuteLogic";
import { mute, unmute } from "../../state/inboxMutes";
import { untilChoices } from "../../state/inboxSnoozeLogic";
import { snooze } from "../../state/inboxSnoozes";
import { noteWords } from "../../state/itemDiscussions";
import { gatherNeeds, readNeedsAsk, type Need } from "../../state/needsYou";
import type { PaletteItem } from "../../state/rank";
import { stillWaits, wentOff } from "../../state/reminderWent";
import { askerName } from "../../state/requestLapsed";
import { appName, entries } from "../../state/sidebar";
import { contexts, openCore, pendingRequests, reviewRequestId } from "../../state/store";
import { focusFrontView } from "../focusReturn";
import { answerable } from "../InboxAnswer";
import { mutesOf } from "../InboxMore";
import type { RowAction } from "../picker/Actions";
import { sidebarCommand } from "../sidebar/commands";
import type { PaletteGroup } from "./bar";
import { needItems, needOf, needRowOf, needVerb, placeNeeds, taskTitle } from "./needsYou";
import { quickRow } from "./quickAdd";

/** How often "4 min ago" is worked out again while the rows are on screen. */
const TICK_MS = 30_000;

export interface NeedsOptions {
  /** Off while Mini is locked, or when only one place or one kind of thing is looked in. */
  on: boolean; standalone: boolean; q: string; opening: number;
  /** Rows are about to change, so the selected one can be followed. */
  before: () => void;
  /** Every row of the launcher, for the one the floating launcher shows. */
  all: readonly PaletteItem[];
}
export interface NeedsDeps {
  actions: readonly ActionInfo[];
  close: () => void;
  /** Another list in the Actions menu's place. */
  menu: (m: { title: string; find: string; actions: RowAction[] }) => void;
  /** The form of a thing to add, filled in; it asks where such a row asks. */
  form: (row: PaletteItem) => void;
  say: (text: string) => void;
}

const nameOf = (n: Need): string => (n.kind === "request" ? askerName(n.request, appName).replace(/^the /, "").replace(/^you$/, "You") : n.kind === "agent" ? appWords(n.row.appId) : n.kind === "row" ? appName(n.entry.appId) : "");

/** Return, held a moment too long, must not go on to press a button of the card it opened: it counts again once it was let go. */
function untilLetGo(): void {
  const off = () => { window.removeEventListener("keydown", hold, true); window.removeEventListener("keyup", off, true); };
  const hold = (e: KeyboardEvent) => { if (e.repeat) { e.preventDefault(); e.stopImmediatePropagation(); } else off(); };
  window.addEventListener("keydown", hold, true);
  window.addEventListener("keyup", off, true);
}

/** Open the exact thing. A request opens its own card, where it is allowed or refused. */
function open(n: Need, d: Pick<NeedsDeps, "close">): void {
  d.close();
  switch (n.kind) {
    case "request": untilLetGo(); reviewRequestId.value = n.request.id; return;
    case "agent": openAgent(n.row.appId); break;
    case "row": void sidebarCommand(n.entry, "activate"); break;
    case "note": openInboxItem(n.view.item.key); if (n.view.item.note.kind === "app_review") return; break;
    default: return;
  }
  focusFrontView();
}

/** Everything the inbox offers on this row, what Return does first. */
function noteActions(n: Extract<Need, { kind: "note" }>, d: NeedsDeps): RowAction[] {
  const { view: v } = n, it = v.item, can = answerable(it), mutes = mutesOf(it), out: RowAction[] = [];
  out.push({ id: "main", title: v.openLabel, icon: "right", run: () => open(n, d) });
  // The box a reply is written in is the inbox row's own: it says who reads it, and keeps what was typed.
  if (can.reply) out.push({ id: "reply", title: `Reply to ${v.who}`, icon: "chat", keywords: ["answer", "write"], run: () => { d.close(); openAnswer(it.key); openInbox(); } });
  else if (can.take || can.nod) out.push({ id: "answer", title: "Answer in the inbox", icon: "bell", keywords: ["reply"], run: () => { d.close(); openInbox(); } });
  if (leadsTo(it.note, noteWords)) out.push({ id: "conversation", title: "Open the conversation", icon: "chat", run: () => { d.close(); openInboxItem(it.key, { conversation: true }); focusFrontView(); } });
  out.push({ id: "read", title: "Mark as read", icon: "check", keywords: ["done", "clear"], run: () => { d.say("Marked as read."); void markInboxRead(it.key); } });
  out.push({ id: "snooze", title: "Remind me later…", icon: "clock", keywords: ["snooze", "later"], run: () => d.menu({ title: `Remind me later of ${v.title}`, find: "Find a time", actions: untilChoices(Date.now()).map((u) => ({ id: `snooze:${u.id}`, title: `${u.words}${u.at ? `, ${u.at}` : ""}`, icon: "clock", run: () => { void snooze(sameWork(inboxItems.peek(), it.key), v.title, u.until); } })) }) });
  if (mutes.length) out.push({ id: "mute", title: "Mute…", icon: "mute", keywords: ["silence", "quiet", "unmute"], run: () => d.menu({ title: `Mute ${v.title}`, find: "Find what to mute", actions: mutes.map((c, i) => ({ id: `mute:${i}`, title: `${c.on ? "Unmute" : "Mute"} ${c.words}`, icon: "mute", run: () => { void (c.on ? unmute(muteKey(c.m)) : mute(c.m)); } })) }) });
  // What is on the board already is not put there again.
  const made = it.note.kind === "message" ? quickRow({ kind: "task", title: taskTitle(n), due: null, notes: [] }, (id) => d.actions.find((a) => a.id === id), Date.now()) : null;
  if (made) out.push({ id: "task", title: "Make it a task on the board…", icon: "kanban", keywords: ["add", "to do", "todo"], run: () => d.form(made) });
  return out;
}

export function useNeedsYou({ on, standalone, q, opening, before, all }: NeedsOptions) {
  const ask = useMemo(() => (on ? readNeedsAsk(q) : null), [on, q]);
  const key = ask && !standalone ? `${opening} ${ask}` : "";
  const [allOf, setAllOf] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => { if (!key) return; const t = setInterval(() => setTick((n) => n + 1), TICK_MS); return () => clearInterval(t); }, [key]);
  // Followed only while it is asked for, so nothing here draws the launcher again at any other time.
  const live = key && !lockedNow.value ? { requests: pendingRequests.value, entries: entries.value, agents: agentInbox.value, heard: inboxHeard.value, went: wentOff.value, tree: contexts.value, team: inboxTeam.value, reading: inboxLoading.value, failed: inboxError.value, items: inboxItems.value, hidden: presenting.value || shieldFromGlance.value || screenShared.value } : null;
  const got = useMemo(() => {
    if (!ask || !live) return null;
    before();
    const now = Date.now(), bell = counted(live.heard);
    const needs = gatherNeeds({ requests: live.requests, entries: live.entries, agents: live.agents, inbox: group(live.tree, live.heard, now, noteWords), counted: new Set(bell.map(workKey)), went: live.went.filter((w) => stillWaits(w, now)).at(-1) ?? null, now }, ask);
    const inbox = !live.team || live.items.length || !(live.reading || live.failed) ? "read" : live.failed ? "failed" : "reading";
    return { count: live.hidden ? 0 : needs.length, items: needItems({ ask, needs, nameOf, all: allOf === key, hidden: live.hidden, inbox, now }) };
  }, [ask, key, allOf, tick, ...(live ? Object.values(live) : Array.from({ length: 11 }, () => null))]);
  const items = useMemo(() => {
    if (got) return got.items;
    const inbox = ask === "needs" && standalone ? all.find((i) => i.id === "command:openInbox") : undefined;
    return inbox ? [inbox] : [];
  }, [got, ask, standalone, all]);
  const place = useCallback((groups: PaletteGroup[], keep = 0) => placeNeeds(groups, ask, items, got?.count ?? 0, keep), [ask, items, got]);
  const run = (it: PaletteItem, d: NeedsDeps): boolean => {
    const r = needRowOf(it);
    if (!r) return false;
    if ("more" in r) setAllOf(key);
    else if ("line" in r) { d.close(); openInbox(); }
    else open(r.need, d);
    return true;
  };
  return {
    items, place, verb: needVerb,
    /** Return on one of these rows. False for any other. */
    run,
    /** The Actions menu of one of these rows; null for any other. */
    menu(it: PaletteItem, d: NeedsDeps): RowAction[] | null {
      const r = needRowOf(it), n = needOf(it);
      if (!r) return null;
      if (!n) return [{ id: "main", title: "more" in r ? "Show them" : "Open the inbox", icon: "bell", run: () => run(it, d) }];
      if (n.kind === "note") return noteActions(n, d);
      return [
        { id: "main", title: n.kind === "request" ? "Review it" : "Open it", icon: n.kind === "request" ? "shield" : "right", run: () => open(n, d) },
        ...(n.kind === "request" ? [{ id: "requests", title: "See all requests", icon: "bell", run: () => { d.close(); openCore("requests"); } }] : []),
        ...(n.kind === "agent" && n.row.group === "finished" ? [{ id: "dismiss", title: "Take it off this list", icon: "check", keywords: ["dismiss", "clear", "read"], run: () => { dismissFinished(n.row.appId); d.say("Taken off the list."); } }] : []),
      ];
    },
  };
}
