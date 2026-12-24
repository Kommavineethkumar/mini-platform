// "Read it at a glance" (Labs): one check-in's text as three lists. See glance.ts.
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useState } from "preact/hooks";
import { Button, Icon } from "@mini/kit";
import { writtenParts } from "./checkinBody";
import { findsHidden, glance, hiddenCount, shownLines } from "./glance";

/** Draws the blockers with what can be done with each, or `plain` as they show otherwise (BlockerLines.tsx). `glance`: how many lines show at a glance, without their bullets. */
export type DrawBlockers = (plain: ComponentChildren, glance?: number) => ComponentChildren;

/** A check-in as it was written, with its three headings drawn as headings and not as "## Completed". Any other text shows untouched. */
export function WrittenBody({ body, blockers }: { body: string; blockers?: DrawBlockers }) {
  if (!writtenParts(body)) return <p class="body">{body}</p>;
  // The line breaks stay in the text, so copying the card gives the same lines.
  return <div class="body">{body.trim().split(/(^## .*$)/m).map((piece, i, all) => {
    if (piece.startsWith("## ")) return <h3 key={i}>{piece.slice(3)}</h3>;
    const plain = piece.trim() && <p key={i}>{piece.trim()}</p>;
    return plain && blockers && i === all.length - 1 ? blockers(plain) : plain;
  })}</div>;
}

/** `marked`: another part of the page has just led here, so all of it shows. */
export function GlanceBody({ body, query, marked, blockers }: { body: string; query: string; marked: boolean; blockers?: DrawBlockers }) {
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
    {parts.map(part => { const lines = shownLines(part, all), list = <ul>{lines.map((l, i) => <li key={i} data-level={l.level || undefined}>{l.text}</li>)}</ul>; return <section key={part.id} class="glance-part" data-part={part.id}>
      <h3>{part.id === "blockers" && <Icon name="warn" size={12} />}{part.title} <span class="glance-count">{part.count}</span></h3>
      {part.id === "blockers" && blockers ? blockers(list, lines.length) : list}
    </section>; })}
    {hidden > 0 && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={toggle}>{all ? "Show fewer lines" : `Show all, ${hidden} more ${hidden === 1 ? "line" : "lines"}`}</Button>}
  </div>;
}
