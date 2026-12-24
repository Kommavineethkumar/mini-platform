// What teammates changed on a shared page since this person last looked at it: a quiet line at the top, a mark on each snippet that shows
// it as it was beside what it says now, and the removed ones with their words. Reading any of it runs nothing: a script is drawn as text.
import { useEffect, useMemo, useState } from "preact/hooks";
import { ago, Button, Disclosure } from "@mini/kit";
import { diffRows } from "../core/lineDiff";
import { readable, readableBoth } from "../core/questions";
import { newsSaid, sinceWord, type Change } from "../core/pageSeen";
import { PageSeen } from "../seenPages";
import type { TeamAccess } from "../services";
import type { TeamBook } from "../teamBook";

/** The page on screen as it was last seen here. Undefined outside a team, and until it is known. */
export function usePageSeen(book: TeamBook | undefined, page: string, items: TeamAccess["items"]): PageSeen | undefined {
  const [seen, setSeen] = useState<PageSeen>();
  const [, draw] = useState(0);
  useEffect(() => {
    if (!book?.seen) return;
    const now = new PageSeen(book, book.seen, page, () => draw((n) => n + 1));
    setSeen(now);
    const off = items?.onActive((on) => now.view(on));
    return () => { off?.(); now.leave(); setSeen(undefined); };
  }, [book, page, items]);
  return seen;
}

const KIND = { text: "text", script: "script", example: "example" } as const;
const SAID = { added: "Added: ", removed: "Removed: " } as const;
const TOO_LONG = "It was too long to keep on this device as you last saw it.";

/** `before` and `now` line by line. The sign and the words for a screen reader say what the colour does. */
function LineDiff({ before, now, label }: { before: string; now: string; label: string }) {
  const rows = useMemo(() => diffRows(before, now), [before, now]);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it
    <section class="sf-diff" aria-label={label} tabIndex={0}>
      {rows.map((r, i) => (r.how === "fold" || r.how === "more" ? (
        <p key={i} class="sf-diff-fold">{r.how === "fold" ? `${r.count} lines are the same` : `${r.count} more ${r.count === 1 ? "line" : "lines"}`}</p>
      ) : (
        <p key={i} class={`sf-diff-line ${r.how}`}>
          <span class="sf-diff-sign" aria-hidden="true">{r.how === "added" ? "+" : r.how === "removed" ? "−" : ""}</span>
          {r.how !== "same" && <span class="sf-sr">{SAID[r.how]}</span>}
          <span class="sf-diff-text" dir="auto">{r.text || "\u00a0"}</span>
        </p>
      )))}
    </section>
  );
}

interface NewsProps {
  seen: PageSeen;
  book: TeamBook;
  /** The ids of the snippets on the page, in order. */
  parts: string[];
  open: boolean;
  onOpen(open: boolean): void;
  onSeen(): void;
  onGo(part: string): void;
  /** Absent for a person who may only look. */
  onPutBack?(change: Change): void;
}

export function PageNews({ seen, book, parts, open, onOpen, onSeen, onGo, onPutBack }: NewsProps) {
  const { changes } = seen, { who, did, gone } = newsSaid(changes, sinceWord(seen.since));
  const [first, second] = who.map((id) => book.nameOf(id)), more = who.length - 1;
  const here = changes.filter((c) => c.how !== "removed"), removed = changes.filter((c) => c.how === "removed");
  return (
    <section class="sf-news" aria-label="Changed since you last looked">
      <div class="sf-note sf-news-line">
        <p role="status" class="sf-muted">
          {did && <><bdi>{first}</bdi>{more === 1 ? <> and <bdi>{second}</bdi></> : more > 1 && ` and ${more} others`} {did}{gone && " "}</>}{gone}
        </p>
        <Button size="sm" expanded={open} onClick={() => onOpen(!open)}>{open ? "Hide changes" : "Show changes"}</Button>
        <Button size="sm" kind="ghost" onClick={onSeen}>Mark as seen</Button>
      </div>
      {open && here.length > 0 && (
        <div class="sf-note sf-news-go">{here.map((c) => <Button key={c.id} size="sm" kind="ghost" onClick={() => onGo(c.id)}>Go to snippet {parts.indexOf(c.id) + 1}</Button>)}</div>
      )}
      {open && removed.length > 0 && (
        <ul class="sf-news-gone" aria-label="Removed snippets">
          {removed.map((c) => (
            <li key={c.id}>
              <Disclosure defaultOpen={removed.length === 1} title={`Removed ${KIND[c.kind]}`}>
                {c.before === undefined ? <p class="sf-muted">{TOO_LONG}</p> : <OldWords change={c} onPutBack={onPutBack} />}
              </Disclosure>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function OldWords({ change, onPutBack }: { change: Change; onPutBack?(change: Change): void }) {
  const { before = "", kind } = change;
  return (
    <div class="sf-pin">
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it */}
      {before.trim() ? <section class={`sf-old ${kind}`} dir="auto" tabIndex={0} aria-label="What it said">{readable(before)}</section> : <p class="sf-muted">It was empty.</p>}
      {onPutBack && !!before.trim() && <Button size="sm" onClick={() => onPutBack(change)}>Put this back</Button>}
    </div>
  );
}

interface SnippetProps {
  change: Change;
  /** What the snippet says now. */
  source: string;
  /** Its words now are this person's own. */
  mine: boolean;
  /** The teammate who changed it last. */
  who: string;
  /** `over`: what the person saw in its place. Absent for a person who may only look. */
  onPutBack?(over: string): void;
}

/** The mark on a snippet. */
export function SnippetNews(p: SnippetProps) {
  const { change: c } = p, [open, setOpen] = useState(false), when = c.at && ago(c.at);
  if (c.how === "added") return <p class="sf-muted sf-news-mark">Added by <bdi>{p.who}</bdi>, {when}</p>;
  return (
    <Disclosure class="sf-news-mark" title={<>Changed by <bdi>{p.who}</bdi></>} sub={when} open={open} onToggle={setOpen}>
      {open && (c.before === undefined ? <p class="sf-muted">{TOO_LONG}</p> : <Compared {...p} before={c.before} />)}
    </Disclosure>
  );
}

function Compared({ before, source, mine, who, onPutBack }: SnippetProps & { before: string }) {
  // What the person looks at stays as it is until they ask for newer words, so that nothing changes under a press. Their own come in at once.
  const [look, setLook] = useState(source), now = mine ? source : look;
  useEffect(() => { if (mine) setLook(source); }, [mine, source]);
  const [was, is] = readableBoth(before, now);
  return (
    <div class="sf-pin">
      <LineDiff before={was} now={is} label="Before and now" />
      {now !== source ? <p class="sf-muted" role="status"><bdi>{who}</bdi> changed it again. <Button size="sm" onClick={() => setLook(source)}>Show the newest</Button></p>
        : onPutBack && <Button size="sm" onClick={() => onPutBack(now)}>Put this back</Button>}
    </div>
  );
}
