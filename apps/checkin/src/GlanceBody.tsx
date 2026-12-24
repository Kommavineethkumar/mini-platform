// "Read it at a glance" (Labs): one check-in's text as three lists. See glance.ts.
import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { writtenParts } from "./checkinBody";
import { findsHidden, glance, hiddenCount, shownLines } from "./glance";

/** A check-in as it was written, with its three headings drawn as headings and not as "## Completed". Any other text shows untouched. */
export function WrittenBody({ body }: { body: string }) {
  if (!writtenParts(body)) return <p class="body">{body}</p>;
  // The line breaks stay in the text, so copying the card gives the same lines.
  return <div class="body">{body.trim().split(/(^## .*$)/m).map((piece, i) => piece.startsWith("## ") ? <h3 key={i}>{piece.slice(3)}</h3> : piece.trim() && <p key={i}>{piece.trim()}</p>)}</div>;
}

/** `marked`: another part of the page has just led here, so all of it shows. */
export function GlanceBody({ body, query, marked }: { body: string; query: string; marked: boolean }) {
  const parts = useMemo(() => glance(body), [body]);
  const [open, setOpen] = useState(marked);
  // What a person chose during a search holds for that search only: the next one opens what it finds again.
  const [searched, setSearched] = useState<{ query: string; open: boolean } | null>(null);
  // Before the page is scrolled to it, so it is scrolled to where it ends up.
  useLayoutEffect(() => { if (marked) setOpen(true); }, [marked]);
  if (!parts) return <p class="body">{body}</p>;
  if (!parts.length) return <p class="muted glance-none">Nothing listed.</p>;
  const hidden = hiddenCount(parts), found = findsHidden(parts, query);
  const all = found ? (searched?.query === query ? searched.open : true) : open;
  const toggle = () => { if (found) setSearched({ query, open: !all }); else setOpen(!all); };
  return <div class="glance">
    {parts.map(part => <section key={part.id} class="glance-part" data-part={part.id}>
      <h3>{part.id === "blockers" && <Icon name="warn" size={12} />}{part.title} <span class="glance-count">{part.count}</span></h3>
      <ul>{shownLines(part, all).map((l, i) => <li key={i} data-level={l.level || undefined}>{l.text}</li>)}</ul>
    </section>)}
    {hidden > 0 && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={toggle}>{all ? "Show fewer lines" : `Show all, ${hidden} more ${hidden === 1 ? "line" : "lines"}`}</Button>}
  </div>;
}
