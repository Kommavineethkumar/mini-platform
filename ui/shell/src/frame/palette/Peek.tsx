// The found thing itself beside the list: a note's text, the matched lines of a file, a task's facts, a chat's last messages,
// a recipe's steps (palette/peekKinds.ts says which app is asked and what is shown). It is read once the selection has rested on
// the row, only while the detail side is on screen, and the row's own sentence stays as it is when there is nothing to show.
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Icon, Kbd, formatShortcut } from "@mini/kit";
import type { ActionInfo, Context } from "@mini/types";
import { api } from "../../api/client";
import type { CrossHit } from "../../state/crossSearch";
import { protection, showsLock } from "../../state/lock";
import type { PaletteItem } from "../../state/rank";
import { peekBlocks, peekCarried, PEEKS } from "./peekKinds";
import { forgetPeeks, peekReading, PEEK_REST_MS } from "./peekRead";
import { markParts, markWords, type PeekBlock, type Span } from "./peekText";
import "./peek.css";

/** The found thing a row stands for, when its kind has a preview. */
function hitOf(item: PaletteItem): CrossHit | null {
  const h = item.data as CrossHit | undefined;
  return h && Object.hasOwn(PEEKS, item.kind) && h.kind === item.kind && typeof h.appId === "string" ? h : null;
}

/** The row's second line as the head over its preview says it: not at all where the preview says the same (a note's first words, a
 *  task's column and day), and only the "when" of a row found by its time. A row whose app cannot be read keeps its line. */
export function lineOverPeek(item: PaletteItem, actions: readonly ActionInfo[], timed: boolean): string | undefined {
  const reads = (item.kind === "note" || item.kind === "task") && hitOf(item) ? PEEKS[item.kind]?.action : undefined;
  if (!reads || !actions.some((a) => a.id === reads)) return item.sub;
  return timed ? item.sub?.split(" · ")[0] : undefined;
}

/** What was read is forgotten when the launcher closes or is shown again, the workspace changes, and Mini locks. */
export function usePeekMemory(opening: string, locked: boolean): void {
  const shut = locked || showsLock(protection.value);
  useEffect(() => { forgetPeeks(); return forgetPeeks; }, [opening, shut]);
}

/** Alt+Page Down and Alt+Page Up move the detail side from the field. True when the key was one of them. */
export function scrollPeek(e: KeyboardEvent): boolean {
  if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || (e.key !== "PageDown" && e.key !== "PageUp")) return false;
  e.preventDefault();
  e.stopPropagation();
  const side = (e.currentTarget as Element | null)?.closest(".palette")?.querySelector(".pal-detail");
  // A line or two stays in sight, so the place is not lost.
  if (side) side.scrollTop += (e.key === "PageDown" ? 1 : -1) * Math.max(40, side.clientHeight - 48);
  return true;
}

/** Whether the detail side is drawn at all: a narrow window and the floating palette leave it out (styles.css, bar.css). */
const drawn = (side: Element | null | undefined): side is HTMLElement => !!side && !side.closest("[hidden]") && getComputedStyle(side).display !== "none";

export interface PeekProps { item: PaletteItem; query: string; actions: readonly ActionInfo[]; locked: boolean; context?: Context }

/** Give it the row's id as its key, so each row starts with nothing shown. */
export function Peek({ item, query, actions, locked, context }: PeekProps) {
  const here = useRef<HTMLSpanElement>(null);
  const hit = hitOf(item);
  const shut = locked || showsLock(protection.value) || !hit;
  const [onScreen, setOnScreen] = useState(false);
  const [got, setGot] = useState<{ out: unknown } | null>(null);
  useLayoutEffect(() => {
    const side = here.current?.closest<HTMLElement>(".pal-detail");
    if (!side) return;
    // The side stays in place from row to row: each starts at its top.
    side.scrollTop = 0;
    const look = () => setOnScreen(drawn(side));
    look();
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(look);
    ro?.observe(side);
    return () => { ro?.disconnect(); side.scrollTop = 0; };
  }, []);

  // The search answers again for each key pressed, with rows that are new but say the same: only what is asked for counts.
  const reading = !shut && onScreen ? peekReading(hit, actions, api.invoke, context) : null;
  const asks = reading ? `${context?.workspace ?? ""} ${hit?.id}` : "";
  const latest = useRef(reading);
  latest.current = reading;
  useEffect(() => {
    const r = latest.current;
    if (!asks || !r) { setGot(null); return; }
    if (r.now) { setGot(r.now); return; }
    let live = true;
    const t = setTimeout(() => { void r.ask().then((out) => { if (live) setGot({ out }); }); }, PEEK_REST_MS);
    return () => { live = false; clearTimeout(t); };
  }, [asks]);

  const words = hit?.phrase ? [hit.phrase] : typedWordsmarkWords(query);
  // What the row carries itself is here at once.
  const own = !shut && onScreen && peekCarried(hit) ? hit : null;
  const blocks = useMemo(() => (own ? peekBlocks(own, null, { query, actions }) : got && hit && asks ? peekBlocks(hit, got.out, { query, actions }) : []), [got, asks, own?.hay, hit?.line, hit?.phrase, hit?.title, query, actions]);

  // Long enough to move: the first of the typed words is brought into sight, and the keys that move it are named.
  const [long, setLong] = useState(false);
  useLayoutEffect(() => {
    const side = here.current?.closest<HTMLElement>(".pal-detail");
    if (!side || !blocks.length) { setLong(false); return; }
    setLong(side.scrollHeight > side.clientHeight + 1);
    const mark = side.querySelector(".pal-peek mark");
    if (!mark) return;
    const room = side.getBoundingClientRect(), at = mark.getBoundingClientRect();
    if (at.bottom > room.bottom) side.scrollTop += at.top - room.top - room.height / 3;
  }, [blocks]);

  return (
    <>
      <span ref={here} hidden />
      {blocks.length > 0 && (
        <section class="pal-peek" aria-label={`Preview of ${item.title}`}>
          {long && <div class="pal-peek-keys"><Kbd>{formatShortcut("Alt+Page Down")}</Kbd> to read on</div>}
          <Blocks blocks={blocks} words={words} />
        </section>
      )}
    </>
  );
}

function Marked({ text, words }: { text: string; words: readonly string[] }) {
  return <>{markParts(text, words).map((p, i) => (p.hit ? <mark key={i}>{p.t}</mark> : <Fragment key={i}>{p.t}</Fragment>))}</>;
}

function Words({ spans, words }: { spans: readonly Span[]; words: readonly string[] }) {
  return (
    <>
      {spans.map((s, i) => {
        let v = <Marked text={s.t} words={words} />;
        if (s.code) v = <code>{v}</code>;
        if (s.struck) v = <s>{v}</s>;
        if (s.slant) v = <em>{v}</em>;
        if (s.bold) v = <strong>{v}</strong>;
        return <Fragment key={i}>{v}</Fragment>;
      })}
    </>
  );
}

type Item = Extract<PeekBlock, { is: "item" }>;

/** Rows that follow each other are one list, so a screen reader says how many there are. */
function ItemList({ items, words }: { items: readonly Item[]; words: readonly string[] }) {
  return (
    // biome-ignore lint/a11y/noRedundantRoles: Safari drops the list from a list drawn without its own marks
    <ul role="list" class="pal-peek-list">
      {items.map((b, i) => (
        <li key={i} style={{ "--depth": b.depth }} class={b.done ? "done" : undefined}>
          {b.done === undefined
            ? <span class="pal-peek-mark" aria-hidden={b.mark === "•" ? "true" : undefined}>{b.mark}</span>
            : <span class="pal-peek-box" data-done={b.done ? "" : undefined}>{b.done && <Icon name="check" size={10} />}<span class="sr-only">{b.done ? "Done: " : "To do: "}</span></span>}
          <span class="pal-peek-words" dir="auto"><Words spans={b.spans} words={words} /></span>
        </li>
      ))}
    </ul>
  );
}

export function Blocks({ blocks, words }: { blocks: readonly PeekBlock[]; words: readonly string[] }) {
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i] as PeekBlock;
    if (b.is === "item") {
      const items: Item[] = [];
      let j = i;
      for (let n = blocks[j]; n?.is === "item"; n = blocks[++j]) items.push(n);
      out.push(<ItemList key={i} items={items} words={words} />);
      i = j - 1;
    } else out.push(<Block key={i} b={b} words={words} />);
  }
  return <>{out}</>;
}

function Block({ b, words }: { b: Exclude<PeekBlock, Item>; words: readonly string[] }) {
  switch (b.is) {
    case "text": return <p class="pal-peek-words" dir="auto"><Words spans={b.spans} words={words} /></p>;
    case "quote": return <blockquote class="pal-peek-words" dir="auto"><Words spans={b.spans} words={words} /></blockquote>;
    case "head": {
      const H = b.level === 1 ? "h3" : b.level === 2 ? "h4" : "h5";
      return <H class="pal-peek-words" dir="auto"><Words spans={b.spans} words={words} /></H>;
    }
    case "table": return (
      <table><tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, k) => (i === 0 ? <th key={k} scope="col"><Words spans={c} words={words} /></th> : <td key={k}><Words spans={c} words={words} /></td>))}</tr>)}</tbody></table>
    );
    case "code": return (
      <div class="pal-peek-code mono" dir="ltr">
        {b.lines.map((l, i) => {
          const n = b.from === undefined ? undefined : b.from + i;
          const hit = n !== undefined && n === b.hit;
          return (
            <div key={i} class="pal-peek-line" data-hit={hit ? "" : undefined}>
              {n !== undefined && <span class="pal-peek-n num">{hit && <span class="sr-only">Found on line </span>}{n}</span>}
              <span class="pal-peek-src"><Marked text={l} words={words} />{l === "" && "\u200b"}</span>
            </div>
          );
        })}
      </div>
    );
    case "facts": return <dl class="pal-peek-facts">{b.rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd dir="auto"><Marked text={value} words={words} /></dd></div>)}</dl>;
    case "said": return <div class="pal-peek-said" data-who={b.who === "You" ? "you" : undefined}><div class="pal-peek-who">{b.who}</div><Blocks blocks={b.blocks} words={words} /></div>;
    case "rule": return <hr />;
    case "about": return <div class="pal-peek-about">{b.text}</div>;
  }
}
