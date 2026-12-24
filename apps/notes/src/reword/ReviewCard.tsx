// The new words over the old ones, where they stand in the note: the same column, letters and lines as the text box, and the card
// moves with the text as it scrolls. What a person should look at first is said in one line above the buttons.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Icon, Portal } from "@mini/kit";
import type { Change } from "../format/lines";
import type { Announce, Ref } from "../ui/types";
import { BeforeAfter } from "./BeforeAfter";
import type { Fact } from "./checks";
import { made, wordCount } from "./diff";
import { usePlaces } from "./usePlaces";

const EDGE = 8, MOST_AROUND = 240, MOST_FACTS = 3;
const many = (n: number, one: string) => `${n.toLocaleString()} ${n === 1 ? one : `${one}s`}`;

export function ReviewCard({ cardRef, taRef, text, by, was, from, to, changes, left, fix, title, facts, landing, announce, onTurn, onTake, onBelow, onAgain, onLeave }: {
  cardRef: Ref<HTMLDivElement | null>; taRef: Ref<HTMLTextAreaElement | null>;
  /** The note now, and how far the words moved in it since they were sent. */
  text: string; by: number;
  /** The note as it was sent, with the words and their changes. */
  was: string; from: number; to: number; changes: readonly Change[]; left: ReadonlySet<number>;
  fix: boolean; title: string; facts: readonly Fact[]; landing: boolean; announce: Announce;
  onTurn: (i: number) => void; onTake: () => void; onBelow?: () => void; onAgain: () => void; onLeave: () => void;
}) {
  // The rest of the lines the words stand in is drawn with them, unless it is long.
  const ls = was.lastIndexOf("\n", from - 1) + 1, nl = was.indexOf("\n", to), row = from - ls <= MOST_AROUND ? ls : from, end = (nl < 0 ? was.length : nl) - to <= MOST_AROUND ? (nl < 0 ? was.length : nl) : to;
  const places = usePlaces(taRef, true, text, from + by, to + by, Math.min(row + by, from + by));
  const card = useRef<HTMLDivElement | null>(null), head = useRef<HTMLDivElement>(null);
  /** How far the card stands from where its first line is on the first line of the words, to be in sight as it opens. */
  const [fit, setFit] = useState<{ by: number; h: number; head: number } | null>(null);
  const seen = useRef(places);
  seen.current = places;
  const tall = places?.frame.height ?? 0;
  useLayoutEffect(() => {
    const el = card.current;
    if (!el || !places) return;
    const put = () => {
      const p = seen.current;
      if (!p) return;
      const h = el.offsetHeight, top = head.current?.offsetHeight ?? 0, want = p.row - top, room = Math.max(EDGE, p.frame.height - h - EDGE);
      setFit((f) => (f && f.h === h && f.head === top ? f : { by: Math.max(EDGE, Math.min(want, room)) - want, h, head: top }));
    };
    put();
    const grows = typeof ResizeObserver === "function" ? new ResizeObserver(put) : null;
    grows?.observe(el);
    return () => grows?.disconnect();
  }, [tall, places === null]);
  const ready = !!fit;
  const main = useRef<HTMLDivElement>(null);
  const focusMain = () => main.current?.querySelector<HTMLElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  useEffect(() => {
    if (!ready) return;
    if (landing) focusMain();
    const about = facts.length ? ` ${facts.map((f) => `The ${f.what} ${f.words} is ${f.gone ? "gone" : "new"}.`).join(" ")}` : "";
    announce(`${fix ? many(changes.length, "correction") : "The new words are"} ready.${about}${landing ? "" : " Alt+F10 goes to them."}`);
  }, [ready]);

  const show = (at: number) => {
    const el = card.current?.querySelector<HTMLElement>(`[data-change="${at}"]`);
    el?.scrollIntoView({ block: "nearest" });
    el?.classList.remove("look"); void el?.offsetWidth; el?.classList.add("look");
  };
  const keeps = changes.length - left.size, before = wordCount(was.slice(from, to)), after = wordCount(made(was, changes, from, to));
  const top = places ? places.row - (fit?.head ?? 0) + (fit?.by ?? 0) : 0, away = !places || !fit || !tall ? 0 : top > places.frame.height - 24 ? 1 : top + fit.h < 24 ? -1 : 0;
  const goTo = () => { const ta = taRef.current; if (ta && places) { ta.scrollTop += top - EDGE * 4; focusMain(); } };
  const doubts = new Set(facts.map((f) => f.at));
  return (
    <Portal>
      <div class="reword-stage" style={places?.frame ?? {}}>
        <div ref={(el) => { card.current = el; cardRef.current = el; }} class="reword-card" role="dialog" aria-label={`Before and after: ${title}`} inert={away !== 0 ? true : undefined}
          style={{ left: places?.column.left ?? 0, width: places?.column.width, fontSize: places?.column.size, top, maxHeight: Math.max(160, tall - EDGE * 2), visibility: ready ? undefined : "hidden" }}
          onWheel={(e) => { const t = card.current?.querySelector(".reword-scroll"); if (t && t.scrollHeight <= t.clientHeight && taRef.current) taRef.current.scrollTop += e.deltaY; }}
          onKeyDown={(e) => { if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); onLeave(); } }}>
          <div ref={head} class="reword-head">
            <strong title={title}>{title}</strong>
            <span>{fix ? (changes.length === 1 ? "1 correction. Press it to leave it out." : `${changes.length} corrections. Press one to leave it out.`) : before === after ? many(after, "word") : `${many(after, "word")}, was ${before.toLocaleString()}`}</span>
          </div>
          <div class="reword-scroll">
            <BeforeAfter text={was} from={from} to={to} row={row} end={end} changes={changes} left={left} onTurn={fix ? onTurn : undefined} doubts={doubts} />
          </div>
          {facts.length > 0 && (
            <p class="reword-facts"><Icon name="warn" size={13} /><span>{facts.slice(0, MOST_FACTS).map((f, i) => (
              <span key={`${f.gone}${f.words}`}>{i ? " " : ""}The {f.what} {f.at < 0 ? f.words : <button type="button" title="Show where" onClick={() => show(f.at)}>{f.words}</button>} is {f.gone ? "gone" : "new"}.</span>
            ))}{facts.length > MOST_FACTS && ` And ${facts.length - MOST_FACTS} more.`}</span></p>
          )}
          <div ref={main} class="reword-acts">
            <Button size="sm" kind="primary" disabled={!keeps} onClick={onTake}>{fix ? `Make ${many(keeps, "correction")}` : "Replace"}</Button>
            {!fix && onBelow && <Button size="sm" title="Keep the old words, and add the new ones as a second version under them" onClick={onBelow}>Add below</Button>}
            {!fix && <Button size="sm" kind="ghost" onClick={onAgain}>Ask again</Button>}
            <Button size="sm" kind="ghost" onClick={onLeave}>Leave as it was</Button>
          </div>
        </div>
        {away !== 0 && <div class={`reword-away${away > 0 ? " under" : ""}`}><Button size="sm" onClick={goTo}><Icon name={away > 0 ? "down" : "up"} size={12} />Go to the new words</Button></div>}
      </div>
    </Portal>
  );
}
