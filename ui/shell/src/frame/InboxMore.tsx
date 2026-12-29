// More for a row of the inbox: when to have it back (Snooze), and what to mute. Both are offered in the row, because a menu would
// close the inbox (kit popup.ts: one at a time). The rules are in state/inboxSnoozeLogic.ts and state/inboxMuteLogic.ts.
import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { Button, IconButton } from "@mini/kit";
import { inboxItems, inboxOpen, openInboxItem } from "../state/inbox";
import { chooseApp } from "../state/inboxApps";
import { appOfRow } from "../state/inboxAppsLogic";
import { chooseWords } from "../state/inboxAppsWords";
import { leadsTo, madeOf, sameWork, type InboxItem } from "../state/inboxLogic";
import { muteKey, placeOf, thingOf, thingWords, type Mute } from "../state/inboxMuteLogic";
import { isMuted, mute, unmute } from "../state/inboxMutes";
import { untilChoices, type Until } from "../state/inboxSnoozeLogic";
import { snooze } from "../state/inboxSnoozes";
import { followOf, stopFollowing } from "../state/recordFollows";
import { noteWords } from "../state/itemDiscussions";
import { contexts } from "../state/store";

/** The row whose choices are open: one at a time, and forgotten when the inbox closes. */
const choosing = signal<string | null>(null);
export const moreOpenAt = (): string | null => choosing.value;
export const closeMore = (): void => { choosing.value = null; };
export const toggleMore = (key: string): void => { choosing.value = choosing.peek() === key ? null : key; };

interface Choice { m: Mute; on: boolean; words: string }
/** What can be muted from a row, and what of it is muted already. */
export function mutesOf(it: InboxItem): Choice[] {
  const thing = thingOf(it, noteWords, Date.now()), place = placeOf(contexts.value, it, Date.now());
  return [...(thing ? [{ m: thing, on: isMuted(thing), words: thingWords(it.note) }] : []), ...(place ? [{ m: place, on: isMuted(place), words: `all in ${place.title}` }] : [])];
}

export function MoreButton({ it, title }: { it: InboxItem; title: string }) {
  const open = choosing.value === it.key;
  return (
    <span data-rest={open ? undefined : "hover"}>
      <IconButton icon="more" label={`Snooze or mute ${title}`} title="Snooze or mute" size={15} expanded={open} onClick={() => toggleMore(it.key)} />
    </span>
  );
}

function Line({ name, children }: { name: string; children: ComponentChildren }) {
  return <div class="inbox-more-line"><span class="inbox-more-name" aria-hidden="true">{name}</span><div class="inbox-more-set">{children}</div></div>;
}

/** `follow` is asked before a choice takes the row away, and moves the keyboard on after; `back` runs when nothing was chosen. */
export function MoreChoices({ it, title, follow, back }: { it: InboxItem; title: string; follow: () => () => void; back: () => void }) {
  const el = useRef<HTMLFieldSetElement>(null);
  const open = choosing.value === it.key;
  useEffect(() => {
    if (!open) return;
    el.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    el.current?.scrollIntoView({ block: "nearest" }); // opened in the last row on show, they are below the panel's edge
  }, [open]);
  if (!open) return null;
  const done = (act: () => void) => { const next = follow(); closeMore(); act(); next(); };
  const until = (u: Until) => done(() => { void snooze(sameWork(inboxItems.peek(), it.key), title, u.until); });
  const made = madeOf(it.note), told = made && followOf(it, it.note.workspaceId, made.app, made.key);
  const mutes = mutesOf(it), app = appOfRow(it.note, noteWords), name = (app && noteWords.app?.(app)) || "this app";
  return (
    <fieldset ref={el} class="inbox-more" data-own-escape="" aria-label={`Snooze or mute ${title}`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMore(); back(); } }}>
      <Line name="Snooze">
        {untilChoices(Date.now()).map((u) => <Button key={u.id} size="sm" label={`Snooze: ${u.words}${u.at ? `, ${u.at}` : ""}`} {...(u.at ? { title: u.at } : {})} onClick={() => until(u)}>{u.words}</Button>)}
      </Line>
      {mutes.length > 0 && <Line name="Mute">
        {mutes.map((c) => <Button key={c.words} size="sm" label={`${c.on ? "Unmute" : "Mute"} ${c.words}`} onClick={() => done(() => { void (c.on ? unmute(muteKey(c.m)) : mute(c.m)); })}>{c.on ? `Unmute ${c.words}` : `${c.words[0].toUpperCase()}${c.words.slice(1)}`}</Button>)}
      </Line>}
      {told && <Line name="Record">
        <Button size="sm" label={`Stop telling me what is new in ${told.name}`} onClick={() => done(() => { void stopFollowing(told); })}>Stop telling me what is new</Button>
      </Line>}
      {app && <Line name="App">
        <Button size="sm" onClick={() => { closeMore(); inboxOpen.value = false; chooseApp({ account: it.account, org: it.org, app, name }); }}>{chooseWords(name)}</Button>
      </Line>}
      {leadsTo(it.note, noteWords) && <Line name="Open">
        <Button size="sm" label={`Open the conversation: ${title}`} onClick={() => { closeMore(); openInboxItem(it.key, { conversation: true }); }}>The conversation</Button>
      </Line>}
    </fieldset>
  );
}
