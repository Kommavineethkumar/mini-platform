// "Read it at a glance" (Labs): one check-in's text as three lists. See glance.ts.
import { Fragment, type ComponentChildren, type RefObject } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { Button, Icon, afterUnfold, beforeUnfold, useListMotion, useTeamWords, type Unfold } from "@mini/kit";
import { answersIn, writtenParts } from "./checkinBody";
import { leftEmpty } from "./spoken";
import { findsHidden, glance, hiddenCount, shownLines } from "./glance";

/** Draws the blockers with what can be done with each, or `plain` as they show otherwise (BlockerLines.tsx). `glance`: how many lines show at a glance, without their bullets. */
export type DrawBlockers = (plain: ComponentChildren, glance?: number) => ComponentChildren;

/** The same for what is finished, with a star at each line (DoneLines.tsx). `mark` draws the team's own words. */
export type DrawDone = (plain: ComponentChildren, mark: (text: string) => ComponentChildren, glance?: number) => ComponentChildren;

/** A check-in as it was written, with its headings (the usual three, and the project's own questions) drawn as headings and not as "## Completed". Any other text shows untouched. */
export function WrittenBody({ body, blockers, done }: { body: string; blockers?: DrawBlockers; done?: DrawDone }) {
  const parts = writtenParts(body), answers = answersIn(body), mark = useTeamWords(mini.words), seen = new Set<string>();
  if (!parts) return <p class="body">{mark(body, seen)}</p>;
  if (answers.length) {
    const inTheWay = parts.blockers.join("\n").trim(), words = (text: string) => <p dir="auto">{mark(text, seen)}</p>;
    return <div class="body">
      {([["Completed", parts.done], ["Up next", parts.next]] as const).map(([title, lines]) => !leftEmpty(lines.join("\n")) && <Fragment key={title}><h3>{title}</h3>{done && title === "Completed" ? done(words(lines.join("\n").trim()), t => mark(t, seen)) : words(lines.join("\n").trim())}</Fragment>)}
      {!leftEmpty(inTheWay) && <><h3>Blockers</h3>{blockers ? blockers(words(inTheWay)) : words(inTheWay)}</>}
      {answers.map((a, i) => <Fragment key={i}><h3 dir="auto">{a.asked}</h3>{words(a.lines.join("\n"))}</Fragment>)}
    </div>;
  }
  if (Object.values(parts).every(lines => leftEmpty(lines.join("\n")))) return <p class="muted glance-none">Nothing listed.</p>;
  // The line breaks stay in the text, so copying the card gives the same lines.
  return <div class="body">{body.trim().split(/(^## .*$)/m).map((piece, i, all) => {
    // A heading and what is under it, when that is nothing.
    if (leftEmpty((piece.startsWith("## ") ? all[i + 1] : piece) ?? "")) return null;
    if (piece.startsWith("## ")) return <h3 key={i}>{piece.slice(3)}</h3>;
    const plain = piece.trim() && <p key={i}>{mark(piece.trim(), seen)}</p>;
    if (plain && done && all[i - 1] === "## Completed") return <Fragment key={i}>{done(plain, t => mark(t, seen))}</Fragment>;
    return plain && blockers && i === all.length - 1 ? blockers(plain) : plain;
  })}</div>;
}

/** `marked`: another part of the page has just led here, so all of it shows. */
export function GlanceBody({ body, query, marked, blockers, done }: { body: string; query: string; marked: boolean; blockers?: DrawBlockers; done?: DrawDone }) {
  const parts = useMemo(() => glance(body), [body]), mark = useTeamWords(mini.words), seen = new Set<string>();
  const [open, setOpen] = useState(marked);
  // What a person chose during a search holds for that search only: the next one opens what it finds again.
  const [searched, setSearched] = useState<{ query: string; open: boolean } | null>(null);
  // Before the page is scrolled to it, so it is scrolled to where it ends up.
  useLayoutEffect(() => { if (marked) setOpen(true); }, [marked]);
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef<Unfold | null>(null);
  const found = !!parts && findsHidden(parts, query);
  const all = found ? (searched?.query === query ? searched.open : true) : open;
  // Show all: the lines it adds fade in, and what stands under them slides the distance they push it, in this check-in and below it.
  // Closing, the check-in is short at once and only those below it slide up: its own last lines would be drawn outside it on the way.
  const opens = useRef(false);
  const [parted] = useState<RefObject<HTMLElement | null>>(() => ({ get current() { return opens.current ? box.current : null; } }));
  useListMotion(parted, [...parts?.keys() ?? [], "more"].map(String), { selector: ":scope > *", layout: String(all) });
  useLayoutEffect(() => {
    const was = pressed.current;
    pressed.current = null;
    if (was) afterUnfold({ ...was, open: all }, all ? [...box.current?.querySelectorAll<HTMLElement>("li[data-more]") ?? []] : []);
  }, [all]);
  if (!parts) return <p class="body">{mark(body, seen)}</p>;
  if (!parts.length) return <p class="muted glance-none">Nothing listed.</p>;
  const hidden = hiddenCount(parts);
  const toggle = () => { opens.current = !all; if (box.current) pressed.current = beforeUnfold(box.current, all); if (found) setSearched({ query, open: !all }); else setOpen(!all); };
  return <div ref={box} class="glance">
    {parts.map(part => { const lines = shownLines(part, all), first = shownLines(part, false).length, list = <ul>{lines.map((l, i) => <li key={i} data-level={l.level || undefined} data-more={all && i >= first ? "" : undefined} dir={part.asked ? "auto" : undefined}>{mark(l.text, seen)}</li>)}</ul>; return <section key={part.id} class="glance-part" data-part={part.id}>
      <h3>{part.id === "blockers" && <Icon name="warn" size={12} />}{part.asked ? <span dir="auto">{part.title}</span> : <>{part.title} <span class="glance-count">{part.count}</span></>}</h3>
      {part.id === "blockers" && blockers ? blockers(list, lines.length) : part.id === "done" && done ? done(list, t => mark(t, seen), lines.length) : list}
    </section>; })}
    {hidden > 0 && <Button size="sm" kind="ghost" class="lab-fold" expanded={all} onClick={toggle}>{all ? "Show fewer lines" : `Show all, ${hidden} more ${hidden === 1 ? "line" : "lines"}`}</Button>}
  </div>;
}
