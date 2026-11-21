// The top-bar inbox: one button with the unread count, the panel of the team's Portal notifications, and the compact
// stack of teammates who are online. State is in state/inbox.ts, the rules in state/inboxLogic.ts.

import { useEffect, useRef, useState } from "preact/hooks";
import { Avatar, Button, Icon, Popover } from "@mini/kit";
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

export function InboxButton() {
  const btn = useRef<HTMLButtonElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [at, setAt] = useState({ x: 0, y: 0 });
  const open = inboxOpen.value;
  const unread = inboxUnread.value;
  const badge = badgeText(unread);

  // Opened by the palette or the button: remember who had focus, place the panel under the button, read fresh.
  useEffect(() => {
    if (!open) return;
    opener.current = btn.current && btn.current.offsetParent !== null ? btn.current : focusOrigin();
    const r = btn.current?.getBoundingClientRect();
    if (r) setAt({ x: Math.max(8, Math.min(r.right - 380, window.innerWidth - 388)), y: r.bottom + 6 });
    void refreshInbox();
  }, [open]);

  const close = () => { inboxOpen.value = false; queueMicrotask(() => returnFocus(opener.current ?? btn.current)); };

  return (
    <>
      <button ref={btn} type="button" class="ib tb-inbox nodrag" aria-label={inboxLabel(unread)} aria-haspopup="dialog" aria-expanded={open} title="Inbox" onClick={() => (open ? close() : (inboxOpen.value = true))}>
        <Icon name="bell" size={15} />
        {badge && <span class="tb-inbox-badge" aria-hidden="true">{badge}</span>}
      </button>
      {open && <Popover x={at.x} y={at.y} width={380} label="Inbox" onClose={close}><InboxPanel onClose={close} /></Popover>}
    </>
  );
}

function InboxPanel({ onClose }: { onClose: () => void }) {
  const team = inboxTeam.value;
  const items = inboxItems.value;
  const groups = group(contexts.value, items, Date.now());
  const rows = flatten(groups);
  const list = useRef<HTMLDivElement>(null);

  const rowEls = () => [...(list.current?.querySelectorAll<HTMLElement>("[data-inbox-row]") ?? [])];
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
      <header class="inbox-head"><strong>Inbox</strong>{team && <span class="muted">{team.orgName}</span>}</header>
      {!team ? (
        <div class="inbox-note">
          <p>You are not connected to a team. Connect an account to see mentions, assignments and requests from your teammates here.</p>
          <Button kind="primary" onClick={connectToTeam}>Connect to a team</Button>
        </div>
      ) : inboxError.value && !rows.length ? (
        <div class="inbox-note" role="alert">
          <p>{inboxError.value}</p>
          <Button onClick={() => { void refreshInbox(); }}>Try again</Button>
        </div>
      ) : !rows.length ? (
        <div class="inbox-note"><p>{inboxLoading.value ? "Loading your inbox…" : "Nothing yet. Mentions, assignments and requests for you will show up here."}</p></div>
      ) : (
        <>
          {inboxError.value && <div class="inbox-warn" role="alert">{inboxError.value} <button type="button" class="link" onClick={() => { void refreshInbox(); }}>Try again</button></div>}
          {groups.map((g) => (
            <section key={g.id} aria-label={g.label}>
              <h3 class="inbox-group">{g.label}</h3>
              <ul class="inbox-list" role="list">
                {g.items.map((v) => (
                  <li key={v.item.key} class={`inbox-row${v.unread ? " unread" : ""}`} data-inbox-row={v.item.key} tabIndex={-1} aria-label={v.label}>
                    <div class="inbox-text">
                      <div class="inbox-line"><strong>{v.who}</strong> {v.what} <span class="inbox-title">{v.title}</span></div>
                      <div class="inbox-meta">{v.where} · {v.when}</div>
                    </div>
                    <div class="inbox-actions">
                      <Button size="sm" onClick={() => openInboxItem(v.item.key)}>{v.openLabel}</Button>
                      {v.unread && <Button size="sm" kind="ghost" onClick={() => { void markInboxRead(v.item.key); }}>Mark read</Button>}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

/** The one mount point in the top bar. */
export function TopbarInbox() {
  useEffect(() => { wireInbox(); }, []);
  return <span class="tb-inbox-wrap nodrag"><PresenceStack /><InboxButton /></span>;
}
