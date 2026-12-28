// The top-bar inbox: one button with the unread count, the panel of the team's Portal notifications. Beside it
// stand the teammates who are here (PresenceStack.tsx). State is in state/inbox.ts, the rules in state/inboxLogic.ts; answering a row
// where it is, InboxAnswer.tsx; snoozing and muting it, InboxMore.tsx; what is away, InboxSnoozed.tsx and InboxMuted.tsx,
// what others have, InboxGiven.tsx, and what was asked of everybody, InboxEveryone.tsx. Finding a row is InboxFind.tsx, several rows at
// once InboxSeveral.tsx, and one at a time InboxWalk.tsx.

import { signal } from "@preact/signals";
import { Fragment, type ComponentChildren, type VNode } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Banner, Button, Empty, Icon, IconButton, Popover, StatePanel, Tabs, useBump, useKeepFocus, useScrollEdges } from "@mini/kit";
import { badgeText, flatten, group, inboxLabel, whenText } from "../state/inboxLogic";
import { listed } from "../state/inboxMuteLogic";
import { AGENTS_EMPTY, needsCount, type AgentRow } from "../state/agentAttentionLogic";
import { AppIcon } from "../pages/common/ui";
import { StainHint } from "../pages/common/StainHint";
import { useRowMotion } from "../pages/common/hooks";
import { agentInbox, denyRequest, dismissFinished, openAgent, requestedInboxTab, wireAgentAttention } from "../state/agentAttention";
import { connectToTeam, inboxBack, inboxError, inboxHeard, inboxLoading, inboxOpen, inboxSnoozed, inboxTeam, inboxUnread, markInboxRead, openInboxItem, refreshInbox, wireInbox } from "../state/inbox";
import { bellWaiting } from "../state/inboxBell";
import { everyoneAsks, skipAsk, wireEveryone } from "../state/inboxEveryone";
import { wireCatchUp } from "../state/inboxCatchUp";
import { NONE, NO_FIND, findIn, finding, hasWords, tick, tickTo, tickedIn, type Find, type Ticked } from "../state/inboxFindLogic";
import { readSeveral, undoSeveral } from "../state/inboxSeveral";
import { WALK_FROM, openWalk, walkable } from "../state/inboxWalk";
import { noteWords } from "../state/itemDiscussions";
import { contexts, reviewRequestId } from "../state/store";
import { answerAt, openAnswer } from "../state/inboxAnswer";
import { focusOrigin, returnFocus } from "./focusReturn";
import { InboxAccess } from "./InboxAccess";
import { InboxAppAsk } from "./InboxAppAsk";
import { InboxAnswer, offersAnswer, InboxPicks, InboxSaid, answerState, answerable, saysWhoSees } from "./InboxAnswer";
import { MoreButton, MoreChoices, closeMore, moreOpenAt, toggleMore } from "./InboxMore";
import { MutedGroup } from "./InboxMuted";
import { GivenGroup } from "./InboxGiven";
import { EveryoneGroup, askPlace, askWords } from "./InboxEveryone";
import { FIND_FROM, InboxFind, meOn } from "./InboxFind";
import { RowTick, SeveralBar, SeveralUndo } from "./InboxSeveral";
import { SnoozedGroup } from "./InboxSnoozed";
import { BAND_ICON } from "./PaneCount";
import { TipButton } from "./TipButton";
import { FramePeopleHere, PresenceStack, wireTeamHere } from "./PresenceStack";
import "./inbox.css";
import "./inboxFind.css";
import "./toastRow.css";

/** The rows' words, with how far an answer to each got. */
const rowWords = { ...noteWords, answer: answerState };

/** How many inbox buttons are on screen; with none, FrameInbox shows the panel by itself. */
const buttons = signal(0);

export function InboxButton({ class: cls = "ib tb-inbox nodrag", size = BAND_ICON, stroke, quiet, children }: { class?: string; size?: number; /** A frame whose own icons draw heavier passes its stroke so the bell matches them. */ stroke?: number;
  /** The top bar's calm form (SIMPLE_FIRST): with nothing unread the bell rests hidden until hover or focus, and the count is a
   *  quiet number beside it, or a red dot when an agent asks for the person. Frames keep their own badge. */
  quiet?: boolean; children?: ComponentChildren }) {
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { buttons.value += 1; return () => { buttons.value -= 1; }; }, []);
  const opener = useRef<HTMLElement | null>(null);
  const [at, setAt] = useState({ x: 0, y: 0, up: false });
  const open = inboxOpen.value;
  // The bell also counts what an agent is waiting on, so that need reaches the entry point and not only the open panel.
  const asks = needsCount(agentInbox.value);
  const unread = inboxUnread.value + everyoneAsks.value.length + asks;
  const badge = badgeText(unread);
  const mark = useRef<HTMLSpanElement>(null);
  useBump(mark, badge); // a count that changes pops once (kit bump.ts)

  // Opened by the palette or the button: remember who had focus, place the panel under the button, read fresh.
  useEffect(() => {
    if (!open) return;
    opener.current = btn.current && btn.current.offsetParent !== null ? btn.current : focusOrigin();
    const r = btn.current?.getBoundingClientRect();
    // a button in the window's lower half (a sidebar's foot) opens the panel above it
    const up = !!r && r.top > window.innerHeight / 2;
    if (r) setAt({ x: Math.max(8, Math.min(up ? r.left : r.right - 380, window.innerWidth - 388)), y: up ? r.top - 6 : r.bottom + 6, up });
    void refreshInbox();
  }, [open]);

  const close = () => { inboxOpen.value = false; queueMicrotask(() => returnFocus(opener.current ?? btn.current)); };

  return (
    <>
      <TipButton btnRef={(el) => { btn.current = el; }} class={`${cls} tb-inbox`} data-rest={quiet && unread === 0 && !open ? "hover" : undefined} aria-label={inboxLabel(unread, bellWaiting.value)} aria-haspopup="dialog" aria-expanded={open} tip="Inbox" onClick={() => (open ? close() : (inboxOpen.value = true))}>
        <Icon name="bell" size={size} {...(stroke ? { stroke } : {})} />
        {children}
        {badge && !quiet && <span ref={mark} class="tb-inbox-badge" aria-hidden="true">{badge}</span>}
      </TipButton>
      {badge && quiet && (asks > 0
        ? <span ref={mark} class="quiet-dot" data-tone="needs" aria-hidden="true" />
        : <span ref={mark} class="quiet-n" aria-hidden="true">{badge}</span>)}
      {open && <Popover x={at.x} y={at.y} up={at.up} width={380} role="dialog" label="Inbox" modal onClose={close}><InboxPanel onClose={close} /></Popover>}
    </>
  );
}

type InboxTab = "team" | "agents";

const J_K: Record<string, string> = { j: "ArrowDown", k: "ArrowUp" };

/** What the reader waits for goes above what they read already, which can be long. */
function aboveEarlier(sections: VNode[], waiting: VNode): VNode[] {
  const at = sections.findIndex((s) => s.key === "earlier");
  return at < 0 ? [...sections, waiting] : [...sections.slice(0, at), waiting, ...sections.slice(at)];
}

/** What was asked of everybody waits on the reader too: it goes under what was asked of them alone. */
const withAsks = (sections: VNode[], asks: VNode | null): VNode[] => { const at = sections[0]?.key === "yours" ? 1 : 0; return asks ? [...sections.slice(0, at), asks, ...sections.slice(at)] : sections; };

function InboxPanel({ onClose }: { onClose: () => void }) {
  const team = inboxTeam.value;
  // The team's name tells one team's inbox from another's; with one team it is the only one it could be.
  const teams = contexts.value?.accounts.reduce((n, a) => n + a.orgs.length, 0) ?? 0;
  const items = inboxHeard.value;
  const everything = group(contexts.value, items, Date.now(), rowWords);
  const [find, setFind] = useState<Find>(NO_FIND), [searching, setSearching] = useState(false), narrowed = finding(find);
  const groups = findIn(everything, find, meOn);
  const agents = agentInbox.value;
  const agentRows = agents.flatMap((g) => g.rows);
  const [picked, setTab] = useState<InboxTab>(() => requestedInboxTab.peek() ?? "team");
  // Without a team there is one list, so there are no tabs: what the agents have, and a quiet way to connect a team under it.
  const tab: InboxTab = team ? picked : "agents";
  // "Agents" from the palette asks for the tab, also while the inbox is already open on Team.
  const asked = requestedInboxTab.value;
  useEffect(() => { if (asked) { setTab(asked); requestedInboxTab.value = null; } }, [asked]);
  const rows = tab === "agents" ? agentRows : flatten(groups), says = saysWhoSees(flatten(groups));
  const fitsAsk = (a: (typeof everyoneAsks.value)[number]) => { const w = askWords(a); return find.kind === null && (find.place === null || find.place === askPlace(a)) && hasWords(find.words, w.by, w.line, w.title, w.where); };
  const everyone = tab === "team" && team ? everyoneAsks.value.filter(fitsAsk) : [], count = rows.length + everyone.length;
  const askOf = (key: string | undefined) => everyone.find((a) => a.key === key);
  // Ticked rows: only what is listed counts, so nothing happens to a row that is out of sight.
  const [ticked, setTicked] = useState<Ticked>(NONE), [snoozing, setSnoozing] = useState(false);
  const order = tab === "team" ? flatten(groups) : [], several = tickedIn(ticked, order);
  const untick = () => { setTicked(NONE); setSnoozing(false); };
  const showFind = tab === "team" && !!team && (searching || narrowed || flatten(everything).length > FIND_FROM);
  const list = useRef<HTMLDivElement>(null);
  // The rows scroll under a fixed header; rows past the panel's edge fade (kit .mini-scroll-fade) instead of being cut.
  const body = useRef<HTMLDivElement>(null);
  useScrollEdges(body, count);
  // A row that is read moves down to "Earlier", one that is dismissed or declined fades, the rest close up; the other tab settles.
  const waitingFor = tab === "team" && !!team && inboxLoading.value && !count;
  // A box to answer in, or the choices of a row, opens in its place and the rows under it make room.
  const opened = tab === "team" ? `${flatten(groups).filter((v) => answerState(v.item.key) === "open").map((v) => v.item.key).join(" ")}|${moreOpenAt() ?? ""}` : "";
  // What is found is simply there: rows do not slide while somebody types.
  const drawn = useRef(find), typed = drawn.current !== find;
  useEffect(() => { drawn.current = find; }, [find]);
  useRowMotion(body, waitingFor ? undefined : tab === "agents" ? agentRows.map((r) => r.key) : [...everyone.map((a) => a.key), ...flatten(groups).map((v) => v.item.key)], { view: tab, layout: opened, selector: "[data-inbox-row]", off: typed });
  // The last row was dealt with here: what says so settles in. An inbox that opens empty is simply empty.
  const had = useRef("");
  const calm = had.current === tab && !count ? "mini-settle-sm" : undefined;
  useEffect(() => { if (count) had.current = tab; }, [count, tab]);
  useKeepFocus(list); // a row that is dismissed, or answered elsewhere, leaves the keyboard on the next one

  // The fading picture of a row that just left (kit exit.ts) is not a row.
  const rowEls = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-inbox-row]") ?? [])].filter((el) => !el.closest("[data-exit]"));
  const rowOf = (key: string | undefined) => rowEls().find((el) => el.dataset.inboxRow === key);
  const acts = useRef(0);
  /** A key or a press in the panel. The row the keys are on is marked by `data-keys` (inbox.css), because WebKit draws no ring on what a script focuses after a click. */
  const acted = (keys: boolean) => { acts.current += 1; list.current?.toggleAttribute("data-keys", keys); };
  /**
   * Keep the keyboard in the queue when a row is done with. The row moves to "Earlier" and its buttons go, so focus moves to the
   * next unread row below it (else the first unread, else the row itself) once the panel has redrawn. Asked for before, run after.
   */
  const follow = (key: string) => {
    const before = rowEls();
    const at = before.findIndex((el) => el.dataset.inboxRow === key);
    const below = before.slice(at + 1).filter((el) => el.classList.contains("unread")).map((el) => el.dataset.inboxRow);
    const asked = acts.current;
    return () => {
      // Sending takes a moment. Someone who went on to another row meanwhile stays there; focus that only fell onto one is moved.
      const on = document.activeElement?.closest<HTMLElement>("[data-inbox-row]");
      if (acts.current !== asked && on && on.dataset.inboxRow !== key) return;
      requestAnimationFrame(() => (below.map(rowOf).find(Boolean) ?? rowEls().find((el) => el.classList.contains("unread")) ?? rowOf(key) ?? rowEls()[0])?.focus());
    };
  };
  const triage = (key: string) => { const next = follow(key), ask = askOf(key); if (ask) skipAsk(ask); else void markInboxRead(key); next(); };
  const canReply = (key: string) => { const v = flatten(groups).find((x) => x.item.key === key); return !!v && v.unread && answerable(v.item).reply; };
  /** Everything under New at once, and never what waits on the person; focus stays in the panel, on the first row. */
  const readAll = () => {
    readSeveral(order.filter((v) => !v.yours));
    requestAnimationFrame(() => rowEls()[0]?.focus());
  };
  /** Something is done to all that is ticked: the keyboard goes on to the first row that is still there. */
  const doneSeveral = () => () => { untick(); requestAnimationFrame(() => (rowEls().find((el) => el.classList.contains("unread")) ?? rowEls()[0])?.focus()); };
  const openFind = () => { setSearching(true); requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(".inbox-find input")?.focus()); };
  /** A press anywhere on a row does what its button does; a press on a button in the row, or around what it offers there, is its own. */
  const onRow = (run: () => void) => (e: MouseEvent) => { if (!(e.target as HTMLElement).closest("button, a, form, fieldset, .inbox-tick")) run(); };
  /** An agent row's one action: a request opens its review (where it is allowed or declined), anything else opens the agent. */
  const openRow = (r: AgentRow) => {
    onClose();
    if (r.requestId) reviewRequestId.value = r.requestId;
    else openAgent(r.appId);
  };
  /** Decline in place; the row leaves the list, so focus stays at the same place in the queue instead of falling out of the panel. */
  const decline = (r: AgentRow) => {
    if (!r.requestId) return;
    const at = rowEls().findIndex((el) => el.dataset.inboxRow === r.key);
    void denyRequest(r.requestId).then(() => requestAnimationFrame(() => { const els = rowEls(); (els[Math.min(at, els.length - 1)] ?? els[0])?.focus(); }));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // The box a reply is written in answers its own keys, Escape too.
    if ((e.target as HTMLElement).closest("form")) return;
    // So does the search box: down goes into what was found, and Escape in an empty one goes back to the rows.
    if ((e.target as HTMLElement).closest(".inbox-find input")) {
      if (e.key !== "Escape" && e.key !== "ArrowDown" && e.key !== "Enter") return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape" && find.words) { setFind({ ...find, words: "" }); return; }
      if (e.key === "Escape") setSearching(false);
      const first = rowEls()[0];
      if (first) first.focus(); else if (e.key === "Escape") onClose();
      return;
    }
    if (e.key === "Escape" && several.length) { e.preventDefault(); e.stopPropagation(); untick(); return; }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    if (tab === "team" && !e.altKey && !e.shiftKey && (e.key === "z" || (e.key === "u" && !e.ctrlKey && !e.metaKey)) && undoSeveral()) { e.preventDefault(); return; }
    if (tab === "team" && team && e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); openFind(); return; }
    // The tab strip answers its own arrow keys.
    if ((e.target as HTMLElement).closest('[role="tablist"]')) {
      // ...but down (or j) from a tab goes into the rows, so the list is reachable without Tab.
      const down = e.key === "ArrowDown" || (e.key === "j" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey);
      const first = rowEls()[0];
      if (down && first) { e.preventDefault(); first.focus(); }
      return;
    }
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
    const key = plain ? J_K[e.key] ?? e.key : e.key;
    const els = rowEls();
    const i = els.indexOf((document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-inbox-row]") ?? (null as unknown as HTMLElement));
    const go = (n: number) => { e.preventDefault(); els[Math.max(0, Math.min(els.length - 1, n))]?.focus(); };
    const rowKey = i >= 0 ? els[i].dataset.inboxRow : undefined;
    const at = tab === "team" ? order.find((v) => v.item.key === rowKey) : undefined, ids = order.map((v) => v.id);
    if (tab === "team" && (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "a" && ids.length) { e.preventDefault(); setTicked({ on: new Set(ids), from: at?.id ?? ids[0] }); return; }
    if (at && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key.toLowerCase() === "x") { e.preventDefault(); setTicked(e.shiftKey ? tickTo(ticked, at.id, ids) : tick(ticked, at.id)); return; }
      // Shift and an arrow take the next row in as well.
      const next = e.shiftKey && (e.key === "ArrowDown" || e.key === "ArrowUp") ? ids[ids.indexOf(at.id) + (e.key === "ArrowDown" ? 1 : -1)] : undefined;
      if (next) { e.preventDefault(); setTicked(tickTo(several.length ? ticked : tick(NONE, at.id), next, ids)); rowOf(order.find((v) => v.id === next)?.item.key)?.focus(); return; }
    }
    if (plain && several.length && (e.key === "m" || e.key === "s")) {
      e.preventDefault();
      if (e.key === "s") setSnoozing(!snoozing); else { const then = doneSeveral(); readSeveral(several); then(); }
      return;
    }
    const agent = tab === "agents" ? agentRows.find((r) => r.key === rowKey) : undefined;
    if (key === "ArrowDown") go(i < 0 ? 0 : i + 1);
    else if (key === "ArrowUp") go(i < 0 ? els.length - 1 : i - 1);
    else if (key === "Home") go(0);
    else if (key === "End") go(els.length - 1);
    else if (key === "Enter" && i >= 0 && (e.target as HTMLElement).closest("[data-inbox-row]") === els[i] && !(e.target as HTMLElement).closest("button")) {
      e.preventDefault();
      if (agent) openRow(agent);
      else if (rowKey && tab === "team") openInboxItem(rowKey);
    } else if (plain && tab === "team" && (e.key === "m" || e.key === "M") && i >= 0 && els[i].classList.contains("unread")) {
      e.preventDefault();
      if (rowKey) triage(rowKey);
    } else if (plain && tab === "team" && (e.key === "r" || e.key === "R") && rowKey && canReply(rowKey)) {
      e.preventDefault();
      openAnswer(rowKey);
    } else if (plain && tab === "team" && (e.key === "s" || e.key === "S") && rowKey && !askOf(rowKey)) {
      e.preventDefault();
      toggleMore(rowKey);
    } else if (plain && agent?.deniable && (e.key === "d" || e.key === "D")) {
      // Decline is the easy key; there is no key for allow. Allowing goes through the request's review.
      e.preventDefault();
      decline(agent);
    }
  };

  useEffect(() => closeMore, []);
  // First row takes focus once there is one, so the keyboard lands inside the panel.
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current) return;
    // Opened from the launcher to write a reply: the box has the keyboard already.
    if (document.activeElement?.closest(".inbox form")) { focused.current = true; return; }
    const row = rowEls()[0], tab = list.current?.querySelector<HTMLElement>("button"), on = document.activeElement;
    // The panel gives the keyboard to its first field, which is not where to start.
    const at = on?.closest(".inbox-find, .inbox-tick") ? tab ?? null : on;
    // Until the rows are read the first tab holds the keyboard; whoever went on from there meanwhile is left where they are.
    if (row && list.current?.contains(at) && at !== tab) { focused.current = true; return; }
    if (row) focused.current = true;
    (row ?? tab)?.focus({ preventScroll: true });
  }, [count, team?.org]);

  const waiting = needsCount(agents);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the rows inside; the dialog around it is the Popover's
    <div class="inbox" data-ticking={several.length ? "" : undefined} data-own-escape={several.length ? "" : undefined} onKeyDownCapture={() => acted(true)} onPointerDownCapture={() => acted(false)} onKeyDown={onKeyDown} ref={list}>
      <header class="inbox-head">
        {team ? <Tabs<InboxTab> label="Inbox" value={tab} onChange={setTab} items={[{ value: "team", label: "Team" }, { value: "agents", label: waiting ? `Agents · ${waiting}` : "Agents" }]} />
          : <h2 class="inbox-name">Inbox</h2>}
        {tab === "team" && team && teams > 1 && <span class="muted inbox-org" title={team.orgName}>{team.orgName}</span>}
        {tab === "team" && walkable.value >= WALK_FROM && !narrowed && <Button size="sm" kind="ghost" class="inbox-walk-go" haspopup="dialog" onClick={() => { onClose(); queueMicrotask(openWalk); }}>Go through them</Button>}
      </header>
      {showFind && <InboxFind rows={flatten(everything)} find={find} onFind={setFind} found={count} />}
      <div class="inbox-body mini-scroll-fade" ref={body}>
        {tab === "agents" ? (
          !agents.length ? (
            <div class={calm}><Empty icon="agent" title="Nothing from your agents" sub={AGENTS_EMPTY} /></div>
          ) : agents.map((g) => (
            <section key={g.id} aria-label={g.label}>
              <h3 class="inbox-group">{g.label}</h3>
              <ul class="inbox-list">
                {g.rows.map((r) => (
                  <li key={r.key} data-flip-key={r.key} class={`inbox-row agent-${r.group}`} data-inbox-row={r.key} tabIndex={-1} aria-label={r.label} aria-keyshortcuts={r.deniable ? "Enter D" : "Enter"} onClick={onRow(() => openRow(r))}>
                    <span class="inbox-lead" aria-hidden="true"><AppIcon appId={r.appId} name={r.who} size={28} /></span>
                    <div class="inbox-text">
                      <div class="inbox-line" title={`${r.who} ${r.text}`}>{r.who}</div>
                      {r.text && <div class="inbox-title" title={r.text}>{r.text}</div>}
                      {r.stain && <StainHint text={r.stain} class="inbox-stain" />}
                      <div class="inbox-meta">{whenText(r.at, Date.now())}</div>
                    </div>
                    <div class="inbox-actions">
                      <Button size="sm" kind={r.group === "needs" ? "primary" : undefined} onClick={() => openRow(r)}>{r.requestId ? "Review" : "Open"}</Button>
                      {r.deniable && <Button size="sm" kind="ghost" onClick={() => decline(r)}>Decline</Button>}
                      {r.group === "finished" && <Button size="sm" kind="ghost" onClick={() => dismissFinished(r.appId)}>Dismiss</Button>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))
        ) : inboxLoading.value && !count ? (
          <StatePanel kind="loading" title="Loading your inbox" rows={3} />
        ) : inboxError.value && !count ? (
          <StatePanel kind="error" title="Mini cannot load your inbox" message={inboxError.value} action={{ label: "Try again", onClick: () => { void refreshInbox(); } }} />
        ) : !count && narrowed ? (
          <Empty icon="search" title="Nothing matches" sub={inboxSnoozed.value.length ? "What you snoozed is not searched." : undefined} action={<Button onClick={() => { setFind(NO_FIND); openFind(); }}>Clear the search</Button>} />
        ) : !count && inboxSnoozed.value.length ? (
          <div class={calm}><Empty icon="clock" title="All clear for now" sub="What you snoozed comes back at its time." /></div>
        ) : !count ? (
          <div class={calm}><Empty icon="bell" title="No notifications yet" sub="When a teammate mentions you, answers you, gives you a task, shares an app or asks for a review, it shows up here." /></div>
        ) : (
          <>
            {inboxError.value && <Banner layout="bleed" tone="warn" role="alert" action={<Button size="sm" onClick={() => { void refreshInbox(); }}>Try again</Button>}>{inboxError.value}</Banner>}
            {aboveEarlier(withAsks(groups.map((g) => (
              <section key={g.id} aria-label={g.label}>
                <div class="inbox-group-row">
                  <h3 class="inbox-group">{g.label}</h3>
                  {g.id === "new" && g.items.length > 1 && <Button size="sm" kind="ghost" onClick={readAll}>Mark all read</Button>}
                </div>
                <ul class="inbox-list" role="list">
                  {g.items.map((v) => (
                    <li key={v.id} data-flip-key={v.item.key} class={`inbox-row inbox-work${v.unread ? " unread" : ""}`} data-rest-scope="" data-inbox-row={v.item.key} data-ticked={ticked.on.has(v.id) ? "" : undefined} tabIndex={-1} aria-label={v.label} aria-keyshortcuts={`Enter${v.unread ? " M" : ""}${canReply(v.item.key) ? " R" : ""} S X`} onMouseDown={(e) => { if (e.shiftKey) e.preventDefault(); /* no words are marked */ }} onClick={(e) => (e.shiftKey ? setTicked(tickTo(ticked, v.id, order.map((x) => x.id))) : onRow(() => openInboxItem(v.item.key))(e))}>
                      <span class="inbox-lead" aria-hidden="true"><Avatar name={v.who} size={28} />{v.unread && <span class="inbox-dot" />}</span>
                      <RowTick v={v} on={ticked.on.has(v.id)} onTick={(range) => setTicked(range ? tickTo(ticked, v.id, order.map((x) => x.id)) : tick(ticked, v.id))} />
                      <div class="inbox-text">
                        <div class="inbox-line" title={`${v.by} ${v.what} ${v.title}`}>{v.by} {v.what}</div>
                        <div class="inbox-title" title={v.title}>{listed(v.title)}</div>
                        <InboxSaid it={v.item} said={v.said} fresh={v.unread} />
                        {v.also && !answerAt(v.item.key).open && <div class="inbox-said"><b>{v.also.who}</b> {v.also.words}</div>}
                        <InboxPicks it={v.item} who={v.who} fresh={v.unread} says={says.has(v.item.key)} follow={() => follow(v.item.key)} back={() => rowOf(v.item.key)?.focus()} />
                        <InboxAccess it={v.item} fresh={v.unread} />
                        <InboxAppAsk it={v.item} fresh={v.unread} />
                        <div class="inbox-foot">
                          <div class="inbox-meta" title={`${v.where} · ${v.when}`}>{v.due && <><span class={v.due.late ? "inbox-late" : undefined}>{v.due.words}</span> · </>}{inboxBack.value.has(v.id) ? "back from snooze" : v.when}{v.away && ` · ${v.away}`}{v.count > 1 && <> · {v.count} updates</>}</div>
                          <InboxAnswer it={v.item} who={v.who} fresh={v.unread} follow={() => follow(v.item.key)} back={() => rowOf(v.item.key)?.focus()} />
                          <MoreChoices it={v.item} title={v.title} follow={() => follow(v.item.key)} back={() => rowOf(v.item.key)?.focus()} />
                        </div>
                      </div>
                      <div class="inbox-actions">
                        <MoreButton it={v.item} title={v.title} />
                        {v.unread && <span data-rest="hover"><IconButton icon="check" label="Mark read" size={15} onClick={() => triage(v.item.key)} /></span>}
                        {/* The row itself opens it: the button waits for the pointer or the keys, except where a new row offers nothing else. */}
                        <span data-rest={v.unread && !offersAnswer(v.item) ? undefined : "hover"}><Button size="sm" label={v.openLabel} title={v.openLabel} onClick={() => openInboxItem(v.item.key)}>Open</Button></span>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )), everyone.length ? <EveryoneGroup key="everyone" asks={everyone} follow={follow} /> : null), narrowed ? <Fragment key="given" /> : <GivenGroup key="given" />)}
          </>
        )}
        {!team && (
          <div class="inbox-offer">
            <span class="muted">Work with others? What they send you shows here too.</span>
            <Button size="sm" onClick={connectToTeam}>Connect to a team</Button>
          </div>
        )}
        {/* Keyed: the first row that comes back, or the last that goes, would otherwise draw these anew and fold what was opened. */}
        {tab === "team" && team && !narrowed && <Fragment key="away">{!count && <GivenGroup key="given" />}<SnoozedGroup key="snoozed" back={() => rowEls()[0]?.focus()} /><MutedGroup key="muted" back={() => rowEls()[0]?.focus()} /></Fragment>}
      </div>
      {!several.length && <SeveralUndo />}
      {several.length > 0 && <SeveralBar rows={several} choosing={snoozing} onChoosing={setSnoozing} done={doneSeveral} clear={() => { const back = rowOf(several[0].item.key); untick(); back?.focus(); }} />}
    </div>
  );
}

/** The inbox under a theme frame, which has no top bar: it keeps the inbox fed, and when the frame shows no inbox button of
 *  its own, "Open inbox" (palette) opens the panel at the window's top right. */
export function FrameInbox() {
  useEffect(() => { wireInbox(); wireEveryone(); wireCatchUp(); wireAgentAttention(); }, []);
  return <><FramePeopleHere />{buttons.value === 0 && inboxOpen.value && <LoneInbox />}</>;
}

function LoneInbox() {
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => { opener.current = focusOrigin(); void refreshInbox(); }, []);
  const close = () => { inboxOpen.value = false; queueMicrotask(() => returnFocus(opener.current)); };
  return <Popover x={Math.max(8, window.innerWidth - 388)} y={48} width={380} role="dialog" label="Inbox" modal onClose={close}><InboxPanel onClose={close} /></Popover>;
}

/** The one mount point in the top bar. */
export function TopbarInbox() {
  useEffect(() => { wireInbox(); wireEveryone(); wireCatchUp(); wireAgentAttention(); wireTeamHere(); }, []);
  return <span class="tb-inbox-wrap nodrag" data-rest-scope=""><PresenceStack /><InboxButton quiet /></span>;
}
