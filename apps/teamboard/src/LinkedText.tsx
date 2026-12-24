// Addresses people can press (links.ts): in a comment's words, and in a short list under a task's notes.
import { useMemo, useState } from "preact/hooks";
import { Icon, useTeamWords } from "@mini/kit";
import { mini } from "@mini/sdk";
import { appWords } from "@mini/types/itemDiscussion";
import { itemLinkWords, type ItemLink } from "@mini/types/itemLink";
import { MentionText } from "./parts";
import { itemsIn, linksIn, splitLinks } from "./links";

/** How many addresses show under the notes before "Show n more". */
const SHOWN = 4;

/** Open what a link names, in the workspace or project it says, else here. Mini says why when it cannot be opened. */
function openItem(l: ItemLink): void {
  const at = mini.context, account = at?.account;
  mini.shared.openItem({ app: l.app, key: l.key,
    ...(l.workspace && account ? { context: { account, org: at.org, workspace: `${account}/${l.workspace}`, ...(l.project ? { project: l.project } : {}) } } : {}) });
}

/** A link to an item in an app, by what it is: its name is not in the link, and may not be for everyone who reads it. */
function ItemButton({ link, class: cls }: { link: ItemLink; class: string }) {
  const { words, label } = itemLinkWords(null, link.app === "dev.mini.teamboard" ? "Board" : appWords(link.app), link.key);
  return <button type="button" class={cls} aria-label={label} onClick={() => openItem(link)}><Icon name="link" size={12} /><span class="ell">{words}</span></button>;
}

/** A comment's words, with its mentions, its addresses and what the team's own words in it mean. */
export function CommentText({ text, people }: { text: string; people: readonly { id: string; name: string }[] }) {
  const parts = useMemo(() => splitLinks(text), [text]), mark = useTeamWords(mini.words), seen = new Set<string>();
  return <>{parts.map((p, i) => p.link
    ? <a key={i} href={p.link.href} title={p.link.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
    : p.item ? <ItemButton key={i} link={p.item} class="note-link in-words" />
    : <MentionText key={i} text={p.text} people={people} mark={(words) => mark(words, seen)} />)}</>;
}

/** The addresses in a task's notes, those of Mini's own items first. A text box cannot open them, so each has a link of its own here. Nothing without any. */
export function NoteLinks({ notes }: { notes: string }) {
  const links = useMemo(() => [...itemsIn(notes).map((item) => ({ item })), ...linksIn(notes)], [notes]);
  const [all, setAll] = useState(false);
  if (!links.length) return null;
  const more = links.length - SHOWN;
  return (
    <ul class="note-links" aria-label="Links in these notes">
      {(all || more <= 1 ? links : links.slice(0, SHOWN)).map((l) => ("item" in l ? <li key={`${l.item.app} ${l.item.key}`}><ItemButton link={l.item} class="note-link" /></li> : (
        <li key={l.href}>
          <a class="note-link" href={l.href} title={l.href} target="_blank" rel="noopener noreferrer">
            <Icon name="link" size={12} /><span class="ell">{l.name && <b>{l.name}</b>}{l.name ? ` ${l.where}` : l.where}</span>
          </a>
        </li>
      )))}
      {more > 1 && <li><button type="button" class="note-link" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show ${more} more`}</button></li>}
    </ul>
  );
}
