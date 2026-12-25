// The times and words of a message, shared by the plain Inbox and the brief one.
import { Fragment, createContext, type ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import { addressParts, type Address } from "@mini/types";
import { itemLinkParts, type ItemLink } from "@mini/types/itemLink";
import { linkParts } from "@mini/types/webLinkParts";
import { addressLabel, segments, type Names } from "@mini/sdk/conversations";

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

/** How the page around the messages draws a link to a shared item (sdk/types/itemLink.ts). Without it a link stays the text it is. */
export const ItemLinks = createContext<((link: ItemLink) => ComponentChildren) | null>(null);

const web = (text: string) => linkParts(text).map((p, i) => ("url" in p ? <a key={i} href={p.url} target="_blank" rel="noopener noreferrer">{p.url}</a> : p.text));

function Plain({ text }: { text: string }) {
  const draw = useContext(ItemLinks);
  return <>{draw ? itemLinkParts(text).map((p, i) => ("link" in p ? <span key={i}>{draw(p.link)}</span> : <Fragment key={i}>{web(p.text)}</Fragment>)) : web(text)}</>;
}

/** Words with the people named in them: a person here is a button to a direct message with them where one can be written (`onDm`), a bot is only a name. */
export function Words({ text, names, me, onDm, mention = "brief-mention" }: { mention?: string; text: string; names: Names; me: Address; onDm?: (a: Address) => void }): ComponentChildren {
  return segments(text).map((s, i) => {
    if (!("mention" in s)) return <Plain key={i} text={s.text} />;
    const name = addressLabel(s.mention, names).name;
    if (s.mention === me) return <span key={i} class={mention} data-me="">@{name}</span>;
    const person = onDm && addressParts(s.mention)?.kind === "user";
    return person
      ? <button key={i} type="button" class={mention} onClick={() => onDm(s.mention)} aria-label={`@${name}: message ${name}`}>@{name}</button>
      : <span key={i} class={mention}>@{name}</span>;
  });
}
