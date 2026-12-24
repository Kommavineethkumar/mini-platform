// Muting in the inbox: a row's Mute (this item, or everything where it happened), and the Muted group at the end of the list,
// which says what is muted, holds what was kept back and takes a mute away. The rules are in state/inboxMuteLogic.ts.
import { signal } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import { Button, Disclosure, IconButton, ListRow } from "@mini/kit";
import { inboxHeld, inboxMutes, openInboxItem } from "../state/inbox";
import { flatten, group, type InboxItem } from "../state/inboxLogic";
import { heldWords, listed, muteKey, placeOf, thingOf, thingWords, type Mute } from "../state/inboxMuteLogic";
import { isMuted, mute, unmute } from "../state/inboxMutes";
import { noteWords } from "../state/itemDiscussions";
import { contexts } from "../state/store";

/** The row whose choices are open: one at a time, and forgotten when the inbox closes. */
const choosing = signal<string | null>(null);
export const closeMuteChoice = (): void => { choosing.value = null; };

interface Choice { m: Mute; on: boolean; words: string }
/** What can be muted from a row, and what of it is muted already. */
function choicesOf(it: InboxItem): Choice[] {
  const thing = thingOf(it, noteWords, Date.now()), place = placeOf(contexts.value, it, Date.now());
  return [...(thing ? [{ m: thing, on: isMuted(thing), words: thingWords(it.note) }] : []), ...(place ? [{ m: place, on: isMuted(place), words: `all in ${place.title}` }] : [])];
}
const sayOf = (c: Choice): string => `${c.on ? "Unmute" : "Mute"} ${c.words}`;
/** `follow` is asked before a mute takes the row away, and moves the keyboard on after. */
function choose(c: Choice, follow: () => () => void): void {
  const next = follow();
  closeMuteChoice();
  if (c.on) void unmute(muteKey(c.m)); else void mute(c.m);
  next();
}

/** The row's button. With one thing to mute it is done at once (the notice has Undo); with two, they are offered in the row, because a menu would close the inbox (kit popup.ts: one at a time). */
export function MuteButton({ it, title, follow }: { it: InboxItem; title: string; follow: () => () => void }) {
  const choices = choicesOf(it), open = choosing.value === it.key;
  if (!choices.length) return null;
  const [only] = choices, one = choices.length === 1;
  return (
    <span data-rest={open ? undefined : "hover"}>
      <IconButton icon="mute" label={one ? `${only.on ? "Unmute" : "Mute"} ${title}` : `Mute options for ${title}`} title={one && only.on ? "Unmute" : "Mute"} size={15} {...(one ? {} : { expanded: open })}
        onClick={() => { if (one) choose(only, follow); else choosing.value = open ? null : it.key; }} />
    </span>
  );
}

export function MuteChoice({ it, title, follow, back }: { it: InboxItem; title: string; follow: () => () => void; back: () => void }) {
  const el = useRef<HTMLFieldSetElement>(null);
  const open = choosing.value === it.key;
  useEffect(() => {
    if (!open) return;
    el.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    el.current?.scrollIntoView({ block: "nearest" }); // opened in the last row on show, they are below the panel's edge
  }, [open]);
  if (!open) return null;
  return (
    <fieldset ref={el} class="inbox-mutes" data-own-escape="" aria-label={`Mute options for ${title}`}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMuteChoice(); back(); } }}>
      {choicesOf(it).map((c) => <Button key={c.words} size="sm" onClick={() => choose(c, follow)}>{sayOf(c)}</Button>)}
    </fieldset>
  );
}

const KIND: Record<Mute["kind"], string> = { task: "Task", conversation: "Conversation", project: "Project", workspace: "Workspace" };

/** `back` puts the keyboard in the rows when the last mute goes and this group with it. */
export function MutedGroup({ back }: { back: () => void }) {
  const list = inboxMutes.value, held = inboxHeld.value;
  if (!list.length) return null;
  const rowsOf = (m: Mute) => flatten(group(contexts.value, held.get(muteKey(m)) ?? [], Date.now(), noteWords));
  const waiting = list.reduce((n, m) => n + (held.get(muteKey(m))?.length ?? 0), 0);
  const end = async (m: Mute) => { const last = list.length === 1; if (await unmute(muteKey(m)) && last) requestAnimationFrame(back); };
  return (
    <Disclosure id="inbox-muted" class="inbox-muted" onToggle={(open) => { if (open) requestAnimationFrame(() => document.getElementById("inbox-muted")?.scrollIntoView({ block: "nearest" })); }} title={waiting ? `Muted · ${heldWords(waiting)}` : "Muted"}>
      <p class="inbox-muted-note">On this computer. What is given to you still shows.</p>
      <ul class="inbox-list" aria-label="Muted">
        {list.map((m) => (
          <li key={muteKey(m)}>
            <ListRow title={listed(m.title)} sub={`${KIND[m.kind]} · ${heldWords(held.get(muteKey(m))?.length ?? 0)}`}
              actions={<Button size="sm" kind="ghost" label={`Unmute ${m.title}`} onClick={() => { void end(m); }}>Unmute</Button>} />
            {rowsOf(m).map((v) => <ListRow key={v.id} class="inbox-held" level={1} title={`${v.who} ${v.what} ${v.title}`} sub={v.said ?? v.where} onClick={() => openInboxItem(v.item.key)} />)}
          </li>
        ))}
      </ul>
    </Disclosure>
  );
}
