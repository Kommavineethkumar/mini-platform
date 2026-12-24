// Addresses people can press (links.ts): in a comment's words, and in a short list under a task's notes.
import { useMemo, useState } from "preact/hooks";
import { Icon } from "@mini/kit";
import { MentionText } from "./parts";
import { linksIn, splitLinks } from "./links";

/** How many addresses show under the notes before "Show n more". */
const SHOWN = 4;

/** A comment's words, with its mentions and its addresses. */
export function CommentText({ text, people }: { text: string; people: readonly { id: string; name: string }[] }) {
  const parts = useMemo(() => splitLinks(text), [text]);
  return <>{parts.map((p, i) => p.link
    ? <a key={i} href={p.link.href} title={p.link.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
    : <MentionText key={i} text={p.text} people={people} />)}</>;
}

/** The addresses in a task's notes. A text box cannot open them, so each has a link of its own here. Nothing without any. */
export function NoteLinks({ notes }: { notes: string }) {
  const links = useMemo(() => linksIn(notes), [notes]);
  const [all, setAll] = useState(false);
  if (!links.length) return null;
  const more = links.length - SHOWN;
  return (
    <ul class="note-links" aria-label="Links in these notes">
      {(all || more <= 1 ? links : links.slice(0, SHOWN)).map((l) => (
        <li key={l.href}>
          <a class="note-link" href={l.href} title={l.href} target="_blank" rel="noopener noreferrer">
            <Icon name="link" size={12} /><span class="ell">{l.name && <b>{l.name}</b>}{l.name ? ` ${l.where}` : l.where}</span>
          </a>
        </li>
      ))}
      {more > 1 && <li><button type="button" class="note-link" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? "Show fewer" : `Show ${more} more`}</button></li>}
    </ul>
  );
}
