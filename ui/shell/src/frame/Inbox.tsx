// The top-bar inbox: one button with the unread count, the panel of the team's Portal notifications, and the compact
// stack of teammates who are online. State is in state/inbox.ts, the rules in state/inboxLogic.ts.

import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Banner, Button, Empty, Icon, IconButton, Popover, StatePanel, Tabs, useBump, useKeepFocus, useScrollEdges } from "@mini/kit";
import { badgeText, flatten, group, inboxLabel, presenceLabel, whenText } from "../state/inboxLogic";
import { AGENTS_EMPTY, needsCount, type AgentRow } from "../state/agentAttentionLogic";
import { AppIcon } from "../pages/common/ui";
import { StainHint } from "../pages/common/StainHint";
import { useRowMotion } from "../pages/common/hooks";
import { agentInbox, denyRequest, dismissFinished, openAgent, requestedInboxTab, wireAgentAttention } from "../state/agentAttention";
import { connectToTeam, inboxError, inboxItems, inboxLoading, inboxOpen, inboxTeam, inboxUnread, markInboxRead, openInboxItem, refreshInbox, teammatesOnline, wireInbox } from "../state/inbox";
import { answering, closeAnswer, heldRows, keepOpenRow, withHeld } from "../state/inboxAnswer";
import { contexts, reviewRequestId } from "../state/store";
import { InboxAnswer, InboxAnswerButton, InboxSaid, answerRow } from "./InboxAnswer";
import { focusOrigin, returnFocus } from "./focusReturn";
import { BAND_ICON } from "./PaneCount";
import "./inbox.css";
import "./toastRow.css";

const STACK_MAX = 4;

export function PresenceStack() {
  const people = teammatesOnline.value;
  if (!inboxTeam.value || !people.length) return null;
  const shown = people.slice(0, STACK_MAX);
  const extra = people.length - shown.length;
  return (
    <span class="tb-presence nodrag" role="img" aria-label={presenceLabel(people)} title={presenceLabel(people)}>
      {shown.map((p) => <span class="tb-presence-av" key={p.id} aria-hidden="true"><Avatar name={p.name} size={20} /></span>)}
      {extra > 0 && <span class="tb-presence-more" aria-hidden="true">+{extra}</span>}
    </span>
  );
}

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
  const unread = inboxUnread.value + asks;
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
      <button ref={btn} type="button" class={`${cls} tb-inbox`} data-rest={quiet && unread === 0 && !open ? "hover" : undefined} aria-label={inboxLabel(unread)} aria-haspopup="dialog" aria-expanded={open} title="Inbox" onClick={() => (open ? close() : (inboxOpen.value = true))}>
        <Icon name="bell" size={size} {...(stroke ? { stroke } : {})} />
        {children}
        {badge && !quiet && <span ref={mark} class="tb-inbox-badge" aria-hidden="true">{badge}</span>}
      </button>
      {badge && quiet && (asks > 0
        ? <span ref={mark} class="quiet-dot" data-tone="needs" aria-hidden="true" />
        : <span ref={mark} class="quiet-n" aria-hidden="true">{badge}</span>)}
      {open && <Popover x={at.x} y={at.y} up={at.up} width={380} role="dialog" label="Inbox" modal onClose={close}><InboxPanel onClose={close} /></Popover>}
    </>
  );
}

type InboxTab = "team" | "agents";

/** Typing somewhere: a plain letter there is text, never a shortcut. */
const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
const J_K: Record<string, string> = { j: "ArrowDown", k: "ArrowUp" };

function InboxPanel({ onClose }: { onClose: () => void }) {
  const team = inboxTeam.value;
  const items = inboxItems.value;
  // A row somebody answers, or just answered, stays where it is while the news comes in.
  const groups = group(contexts.value, withHeld(items, heldRows(), team), Date.now());
  useEffect(() => { keepOpenRow(); return keepOpenRow; }, [team?.org]);
  const agents = agentInbox.value;
  const agentRows = agents.flatMap((g) => g.rows);
  // With no team to show, an agent that wants something is the better thing to open on.
  const [tab, setTab] = useState<InboxTab>(() => requestedInboxTab.peek() ?? (!inboxTeam.peek() && agentInbox.peek().length ? "agents" : "team"));
  // "Agents" from the palette asks for the tab, also while the inbox is already open on Team.
  const asked = requestedInboxTab.value;
  useEffect(() => { if (asked) { setTab(asked); requestedInboxTab.value = null; } }, [asked]);
  const views = flatten(groups), rows = tab === "agents" ? agentRows : views;
  const list = useRef<HTMLDivElement>(null);
  // The rows scroll under a fixed header; rows past the panel's edge fade (kit .mini-scroll-fade) instead of being cut.
  const body = useRef<HTMLDivElement>(null);
  useScrollEdges(body, rows.length);
  // A row that is read moves down to "Earlier", one that is dismissed or declined fades, the rest close up; the other tab settles.
  const waitingFor = tab === "team" && !!team && inboxLoading.value && !rows.length;
  useRowMotion(body, waitingFor ? undefined : tab === "agents" ? agentRows.map((r) => r.key) : flatten(groups).map((v) => v.item.key), { view: tab });
  useKeepFocus(list); // a row that is dismissed, or answered elsewhere, leaves the keyboard on the next one

  // The fading picture of a row that just left (kit exit.ts) is not a row.
  const rowEls = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-inbox-row]") ?? [])].filter((el) => !el.closest("[data-exit]"));
  /**
   * Mark a row read and keep the keyboard in the queue: the row moves to "Earlier" and its "Mark read" button goes, so focus
   * moves to the next unread row below it (else the first unread, else the row itself) once the panel has redrawn.
   */
  const triage = (key: string) => { onward(key); closeAnswer(); void markInboxRead(key); };
  const onward = (key: string) => {
    const before = rowEls();
    const at = before.findIndex((el) => el.dataset.inboxRow === key);
    // Answered while the person went on to another row: the keyboard stays there.
    const on = document.activeElement;
    if (on && on !== document.body && !before[at]?.contains(on)) return;
    const below = before.slice(at + 1).filter((el) => el.classList.contains("unread")).map((el) => el.dataset.inboxRow);
    requestAnimationFrame(() => {
      const els = rowEls();
      const byKey = (k: string | undefined) => els.find((el) => el.dataset.inboxRow === k);
      const next = below.map(byKey).find(Boolean) ?? els.find((el) => el.classList.contains("unread")) ?? byKey(key) ?? els[0];
      next?.focus();
    });
  };
  /** Closes the open answer; what was typed in it stays. The keyboard goes back to its row. */
  const shut = () => { const key = answering.peek()?.item.key; closeAnswer(); requestAnimationFrame(() => rowEls().find((el) => el.dataset.inboxRow === key)?.focus()); };
  /** Everything under New at once; focus stays in the panel, on the first row. */
  const readAll = () => {
    for (const v of flatten(groups)) if (v.unread) void markInboxRead(v.item.key);
    requestAnimationFrame(() => rowEls()[0]?.focus());
  };
  /** A press anywhere on a row does what its button does; a press on a button in the row is that button's alone. */
  const onRow = (run: () => void) => (e: MouseEvent) => { if (!(e.target as HTMLElement).closest("button, a")) run(); };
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
    if (e.key === "Escape") { if (e.isComposing) return; e.preventDefault(); e.stopPropagation(); if (tab === "team" && answering.peek()) shut(); else onClose(); return; }
    // In an open answer, typing is only typing, and Enter and the arrows belong to what they are pressed on.
    if (typing(e.target) || (e.key.length > 1 && (e.target as HTMLElement).closest(".inbox-answer"))) return;
    // The tab strip answers its own arrow keys.
    if ((e.target as HTMLElement).closest('[role="tablist"]')) {
      // ...but down (or j) from a tab goes into the rows, so the list is reachable without Tab.
      const down = e.key === "ArrowDown" || (e.key === "j" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey);
      const first = rowEls()[0];
      if (down && first) { e.preventDefault(); first.focus(); }
      return;
    }
    const plain = !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && !typing(e.target);
    const key = plain ? J_K[e.key] ?? e.key : e.key;
    const els = rowEls();
    const i = els.indexOf((document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-inbox-row]") ?? (null as unknown as HTMLElement));
    const go = (n: number) => { e.preventDefault(); els[Math.max(0, Math.min(els.length - 1, n))]?.focus(); };
    const rowKey = i >= 0 ? els[i].dataset.inboxRow : undefined;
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
    } else if (plain && tab === "team" && (e.key === "r" || e.key === "R") && i >= 0) {
      const open = views.find((v) => v.item.key === rowKey), box = els[i].querySelector<HTMLElement>(".inbox-answer input, .inbox-answer .primary");
      if (box) { e.preventDefault(); box.focus(); } else if (open && answerRow(open).open) { e.preventDefault(); answerRow(open).open?.(); }
    } else if (plain && agent?.deniable && (e.key === "d" || e.key === "D")) {
      // Decline is the easy key; there is no key for allow. Allowing goes through the request's review.
      e.preventDefault();
      decline(agent);
    }
  };

  // First row takes focus once there is one, so the keyboard lands inside the panel.
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current || list.current?.querySelector(".inbox-answer")?.contains(document.activeElement)) return;
    const el = rowEls()[0] ?? list.current?.querySelector<HTMLElement>("button");
    if (el) { focused.current = true; el.focus({ preventScroll: true }); }
  }, [rows.length, team?.org]);

  const waiting = needsCount(agents);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the keys belong to the rows inside; the dialog around it is the Popover's
    <div class="inbox" onKeyDown={onKeyDown} ref={list} data-own-escape={tab === "team" && answering.value ? "" : undefined}>
      <header class="inbox-head">
        <Tabs<InboxTab> label="Inbox" value={tab} onChange={setTab} items={[{ value: "team", label: "Team" }, { value: "agents", label: waiting ? `Agents · ${waiting}` : "Agents" }]} />
        {tab === "team" && team && <span class="muted inbox-org" title={team.orgName}>{team.orgName}</span>}
      </header>
      <div class="inbox-body mini-scroll-fade" ref={body}>
        {tab === "agents" ? (
          !agents.length ? (
            <Empty icon="agent" title="Nothing from your agents" sub={AGENTS_EMPTY} />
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
        ) : !team ? (
          <Empty icon="org" title="Not connected to a team" sub="Connect an account to see mentions, assignments and requests from your teammates here."
            action={<Button kind="primary" onClick={connectToTeam}>Connect to a team</Button>} />
        ) : inboxLoading.value && !rows.length ? (
          <StatePanel kind="loading" title="Loading your inbox" rows={3} />
        ) : inboxError.value && !rows.length ? (
          <StatePanel kind="error" title="Mini cannot load your inbox" message={inboxError.value} action={{ label: "Try again", onClick: () => { void refreshInbox(); } }} />
        ) : !rows.length ? (
          <Empty icon="bell" title="No notifications yet" sub="When a teammate mentions you, gives you a task, shares an app or asks for a review, it shows up here." />
        ) : (
          <>
            {inboxError.value && <Banner layout="bleed" tone="warn" role="alert" action={<Button size="sm" onClick={() => { void refreshInbox(); }}>Try again</Button>}>{inboxError.value}</Banner>}
            {groups.map((g) => (
              <section key={g.id} aria-label={g.label}>
                <div class="inbox-group-row">
                  <h3 class="inbox-group">{g.label}</h3>
                  {g.id === "new" && g.items.length > 1 && <Button size="sm" kind="ghost" onClick={readAll}>Mark all read</Button>}
                </div>
                <ul class="inbox-list" role="list">
                  {g.items.map((v) => {
                    const { can, said, held } = answerRow(v), unread = v.unread && !said;
                    return (
                      <li key={v.id} data-flip-key={v.item.key} class={`inbox-row${unread ? " unread" : ""}${held ? " answering" : ""}`} data-inbox-row={v.item.key} tabIndex={-1} aria-label={v.label} aria-keyshortcuts={["Enter", unread && "M", can && "R"].filter(Boolean).join(" ")} onClick={onRow(() => openInboxItem(v.item.key))}>
                        <span class="inbox-lead" aria-hidden="true"><Avatar name={v.who} size={28} />{unread && <span class="inbox-dot" />}</span>
                        <div class="inbox-text">
                          <div class="inbox-line" title={`${v.who} ${v.what} ${v.title}`}>{v.who} {v.what}</div>
                          <div class="inbox-title" title={v.title}>{v.title}</div>
                          {said ? <InboxSaid>{said}</InboxSaid> : <div class="inbox-meta" title={`${v.where} · ${v.when}`}>{v.where} · {v.when}{v.count > 1 && <> · {v.count} updates</>}</div>}
                        </div>
                        <div class="inbox-actions">
                          {/* A row that can be answered has Mark read in its open part, and on M. */}
                          {unread && !can && <IconButton icon="check" label="Mark read" size={15} onClick={() => triage(v.item.key)} />}
                          <InboxAnswerButton v={v} />
                          <Button size="sm" label={v.openLabel} title={v.openLabel} onClick={() => openInboxItem(v.item.key)}>Open</Button>
                        </div>
                        {held && <InboxAnswer key={v.item.key} held={held} onRead={unread ? () => triage(v.item.key) : undefined} onClose={shut} onDone={() => onward(v.item.key)} />}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>
    </div>
  );
}

/** The inbox under a theme frame, which has no top bar: it keeps the inbox fed, and when the frame shows no inbox button of
 *  its own, "Open inbox" (palette) opens the panel at the window's top right. */
export function FrameInbox() {
  useEffect(() => { wireInbox(); wireAgentAttention(); }, []);
  if (buttons.value > 0 || !inboxOpen.value) return null;
  return <LoneInbox />;
}

function LoneInbox() {
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => { opener.current = focusOrigin(); void refreshInbox(); }, []);
  const close = () => { inboxOpen.value = false; queueMicrotask(() => returnFocus(opener.current)); };
  return <Popover x={Math.max(8, window.innerWidth - 388)} y={48} width={380} role="dialog" label="Inbox" modal onClose={close}><InboxPanel onClose={close} /></Popover>;
}

/** The one mount point in the top bar. */
export function TopbarInbox() {
  useEffect(() => { wireInbox(); wireAgentAttention(); }, []);
  return <span class="tb-inbox-wrap nodrag" data-rest-scope=""><PresenceStack /><InboxButton quiet /></span>;
}
