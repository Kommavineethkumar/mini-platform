// The top-bar inbox: one button with the unread count, the panel of the team's Portal notifications, and the compact
// stack of teammates who are online. State is in state/inbox.ts, the rules in state/inboxLogic.ts.

import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Banner, Button, Empty, Icon, Popover, StatePanel, useBump, useScrollEdges } from "@mini/kit";
import { badgeText, flatten, group, inboxLabel, presenceLabel } from "../state/inboxLogic";
import { connectToTeam, inboxError, inboxItems, inboxLoading, inboxOpen, inboxTeam, inboxUnread, markInboxRead, openInboxItem, refreshInbox, teammatesOnline, wireInbox } from "../state/inbox";
import { contexts } from "../state/store";
import { focusOrigin, returnFocus } from "./focusReturn";
import "./inbox.css";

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

export function InboxButton({ class: cls = "ib tb-inbox nodrag", size = 15, stroke, children }: { class?: string; size?: number; /** A frame whose own icons draw heavier passes its stroke so the bell matches them. */ stroke?: number; children?: ComponentChildren }) {
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => { buttons.value += 1; return () => { buttons.value -= 1; }; }, []);
  const opener = useRef<HTMLElement | null>(null);
  const [at, setAt] = useState({ x: 0, y: 0, up: false });
  const open = inboxOpen.value;
  const unread = inboxUnread.value;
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
      <button ref={btn} type="button" class={`${cls} tb-inbox`} aria-label={inboxLabel(unread)} aria-haspopup="dialog" aria-expanded={open} title="Inbox" onClick={() => (open ? close() : (inboxOpen.value = true))}>
        <Icon name="bell" size={size} {...(stroke ? { stroke } : {})} />
        {children}
        {badge && <span ref={mark} class="tb-inbox-badge" aria-hidden="true">{badge}</span>}
      </button>
      {open && <Popover x={at.x} y={at.y} up={at.up} width={380} label="Inbox" modal onClose={close}><InboxPanel onClose={close} /></Popover>}
    </>
  );
}

function InboxPanel({ onClose }: { onClose: () => void }) {
  const team = inboxTeam.value;
  const items = inboxItems.value;
  const groups = group(contexts.value, items, Date.now());
  const rows = flatten(groups);
  const list = useRef<HTMLDivElement>(null);
  // The rows scroll under a fixed header; rows past the panel's edge fade (kit .mini-scroll-fade) instead of being cut.
  const body = useRef<HTMLDivElement>(null);
  useScrollEdges(body, rows.length);

  const rowEls = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-inbox-row]") ?? [])];
  /**
   * Mark a row read and keep the keyboard in the queue: the row moves to "Earlier" and its "Mark read" button goes, so focus
   * moves to the next unread row below it (else the first unread, else the row itself) once the panel has redrawn.
   */
  const triage = (key: string) => {
    const before = rowEls();
    const at = before.findIndex((el) => el.dataset.inboxRow === key);
    const below = before.slice(at + 1).filter((el) => el.classList.contains("unread")).map((el) => el.dataset.inboxRow);
    void markInboxRead(key);
    requestAnimationFrame(() => {
      const els = rowEls();
      const byKey = (k: string | undefined) => els.find((el) => el.dataset.inboxRow === k);
      const next = below.map(byKey).find(Boolean) ?? els.find((el) => el.classList.contains("unread")) ?? byKey(key) ?? els[0];
      next?.focus();
    });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); onClose(); return; }
    const els = rowEls();
    const i = els.indexOf((document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-inbox-row]") ?? (null as unknown as HTMLElement));
    const go = (n: number) => { e.preventDefault(); els[Math.max(0, Math.min(els.length - 1, n))]?.focus(); };
    if (e.key === "ArrowDown") go(i < 0 ? 0 : i + 1);
    else if (e.key === "ArrowUp") go(i < 0 ? els.length - 1 : i - 1);
    else if (e.key === "Home") go(0);
    else if (e.key === "End") go(els.length - 1);
    else if (e.key === "Enter" && i >= 0 && (e.target as HTMLElement).closest("[data-inbox-row]") === els[i] && !(e.target as HTMLElement).closest("button")) {
      e.preventDefault();
      const key = els[i].dataset.inboxRow;
      if (key) openInboxItem(key);
    } else if ((e.key === "m" || e.key === "M") && !e.ctrlKey && !e.metaKey && !e.altKey && i >= 0 && els[i].classList.contains("unread")) {
      e.preventDefault();
      const key = els[i].dataset.inboxRow;
      if (key) triage(key);
    }
  };

  // First row takes focus once there is one, so the keyboard lands inside the panel.
  const focused = useRef(false);
  useEffect(() => {
    if (focused.current) return;
    const el = rowEls()[0] ?? list.current?.querySelector<HTMLElement>("button");
    if (el) { focused.current = true; el.focus({ preventScroll: true }); }
  }, [rows.length, team?.org]);

  return (
    <div class="inbox" role="dialog" aria-label="Inbox" onKeyDown={onKeyDown} ref={list}>
      <header class="inbox-head"><strong>Inbox</strong>{team && <span class="muted inbox-org" title={team.orgName}>{team.orgName}</span>}</header>
      <div class="inbox-body mini-scroll-fade" ref={body}>
        {!team ? (
          <Empty icon="org" title="Not connected to a team" sub="Connect an account to see mentions, assignments and requests from your teammates here."
            action={<Button kind="primary" onClick={connectToTeam}>Connect to a team</Button>} />
        ) : inboxLoading.value && !rows.length ? (
          <StatePanel kind="loading" title="Loading your inbox" rows={3} />
        ) : inboxError.value && !rows.length ? (
          <StatePanel kind="error" title="Mini cannot load your inbox" message={inboxError.value} action={{ label: "Try again", onClick: () => { void refreshInbox(); } }} />
        ) : !rows.length ? (
          <Empty icon="bell" title="Nothing yet" sub="Mentions, assignments and requests for you will show up here." />
        ) : (
          <>
            {inboxError.value && <Banner layout="bleed" tone="warn" role="alert" action={<Button size="sm" onClick={() => { void refreshInbox(); }}>Try again</Button>}>{inboxError.value}</Banner>}
            {groups.map((g) => (
              <section key={g.id} aria-label={g.label}>
                <h3 class="inbox-group">{g.label}</h3>
                <ul class="inbox-list" role="list">
                  {g.items.map((v) => (
                    <li key={v.id} class={`inbox-row${v.unread ? " unread" : ""}`} data-inbox-row={v.item.key} tabIndex={-1} aria-label={v.label} aria-keyshortcuts={v.unread ? "Enter M" : "Enter"}>
                      <div class="inbox-text">
                        <div class="inbox-line" title={`${v.who} ${v.what} ${v.title}`}><strong>{v.who}</strong> {v.what} <span class="inbox-title">{v.title}</span></div>
                        <div class="inbox-meta" title={`${v.where} · ${v.when}`}>{v.where} · {v.when}{v.count > 1 && <> · {v.count} updates</>}</div>
                      </div>
                      <div class="inbox-actions">
                        <Button size="sm" onClick={() => openInboxItem(v.item.key)}>{v.openLabel}</Button>
                        {v.unread && <Button size="sm" kind="ghost" onClick={() => triage(v.item.key)}>Mark read</Button>}
                      </div>
                    </li>
                  ))}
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
  useEffect(() => { wireInbox(); }, []);
  if (buttons.value > 0 || !inboxOpen.value) return null;
  return <LoneInbox />;
}

function LoneInbox() {
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => { opener.current = focusOrigin(); void refreshInbox(); }, []);
  const close = () => { inboxOpen.value = false; queueMicrotask(() => returnFocus(opener.current)); };
  return <Popover x={Math.max(8, window.innerWidth - 388)} y={48} width={380} label="Inbox" modal onClose={close}><InboxPanel onClose={close} /></Popover>;
}

/** The one mount point in the top bar. */
export function TopbarInbox() {
  useEffect(() => { wireInbox(); }, []);
  return <span class="tb-inbox-wrap nodrag"><PresenceStack /><InboxButton /></span>;
}
