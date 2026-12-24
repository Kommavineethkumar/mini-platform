// The small pieces an Inbox screen is drawn from, shared by the plain list and thread (Inbox.tsx) and the brief ones (InboxBrief.tsx).
import type { ComponentChildren } from "preact";
import { Avatar, Icon } from "@mini/kit";
import { addressParts, type Address, type ConversationKind } from "@mini/types";
import { addressLabel, segments, type Names } from "@mini/sdk/conversations";

const KIND_ICON: Record<ConversationKind, string> = { channel: "users", dm: "user", mail: "mail" };

export function when(at: number, now = Date.now()): string {
  const d = new Date(at), today = new Date(now);
  if (d.toDateString() === today.toDateString()) return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

const archivedMailTime = new Intl.DateTimeFormat(undefined, {
  day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit",
});
export const exactMailTime = new Intl.DateTimeFormat(undefined, { dateStyle: "long", timeStyle: "long" });

export function MailHistoryTime({ at }: { at: number }) {
  const date = new Date(at);
  if (!Number.isFinite(date.getTime())) return <span class="muted">Time unavailable</span>;
  const label = date.getFullYear() === new Date().getFullYear() ? when(at) : archivedMailTime.format(date);
  const exact = exactMailTime.format(date);
  return <time class="num muted" dateTime={date.toISOString()} title={exact}>
    <span aria-hidden="true">{label}</span><span class="sr-only">{exact}</span>
  </time>;
}

/** A direct message shows the person; a channel and mail show what they are. */
export function ConversationMark({ kind, title }: { kind: ConversationKind; title: string }) {
  return kind === "dm" && title.trim()
    ? <span class="tb-in-face" aria-hidden="true"><Avatar name={title} size={26} /></span>
    : <span class="tb-in-icon" aria-hidden="true"><Icon name={KIND_ICON[kind]} size={14} /></span>;
}

/** Words with the people named in them: a person here is a button to a direct message with them, a bot is only a name. */
export function Words({ text, names, me, onDm }: { text: string; names: Names; me: Address; onDm: (a: Address) => void }): ComponentChildren {
  return segments(text).map((s, i) => {
    if (!("mention" in s)) return s.text;
    const name = addressLabel(s.mention, names).name;
    if (s.mention === me) return <span key={i} class="tb-in-mention" data-me="">@{name}</span>;
    const person = addressParts(s.mention)?.kind === "user";
    return person
      ? <button key={i} type="button" class="tb-in-mention" onClick={() => onDm(s.mention)} aria-label={`@${name}: message ${name}`}>@{name}</button>
      : <span key={i} class="tb-in-mention">@{name}</span>;
  });
}
