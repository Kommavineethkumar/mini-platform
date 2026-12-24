// "Take to another project": where something of an app's own goes (state/takeStore.ts, CONTRACT § 5 `places.take`). One list, run from
// the keyboard by whichever holds it: the field that finds a place when there are many, else the list itself. A press on a row is the
// whole choice: the place opens, and the app asks there before it adds anything. The mark slides under the pointer and the arrow
// keys, after vibrant.design's "Playful Language Switcher Menu" (ozkan).
import type { JSX } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Icon, useScrollEdges } from "@mini/kit";
import type { Place } from "../state/elsewhere";
import { takeCard, type TakeCard } from "../state/takeStore";
import { findPlaces, nowhereWords, placeAudience, placeKey, placeName, placeWhere, staysWords, takeWords } from "../state/takeTo";
import { WorkspaceMosaic } from "./sidebar/WorkspaceMosaic";
import "./intents.css";
import "./takeDialog.css";

/** With more places than this there is a field to find one. */
const FIND_ROWS = 7;
const TITLE = "Take to another project";

const PlaceIcon = ({ p }: { p: Place }) => <span class="tk-icon" aria-hidden="true">{p.kind === "project" ? <Icon name="flag" size={15} /> : <WorkspaceMosaic seed={p.context.workspace} />}</span>;

function Card({ card }: { card: TakeCard }) {
  const { ask: { carries, what }, places, stays, choose } = card;
  const [sel, setSel] = useState(0);
  const [q, setQ] = useState("");
  const [mark, setMark] = useState<{ y: number; h: number } | null>(null);
  const find = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useScrollEdges(list, q);
  const finds = places.length > FIND_ROWS;
  const shown = findPlaces(places, q);
  const at = Math.min(sel, shown.length - 1), cur = shown[at];
  const rows = () => list.current?.querySelectorAll<HTMLElement>('[role="option"]');
  useLayoutEffect(() => {
    const row = rows()?.[at];
    setMark(row ? { y: row.offsetTop, h: row.offsetHeight } : null);
  }, [at, q]);
  const move = (i: number) => {
    if (!shown.length) return;
    const j = (i + shown.length) % shown.length;
    setSel(j);
    rows()?.[j]?.scrollIntoView?.({ block: "nearest" });
  };
  const onKey = (e: JSX.TargetedKeyboardEvent<HTMLElement>) => {
    if (e.isComposing || e.keyCode === 229) return; // an input method is choosing text with this press
    const step = { ArrowDown: at + 1, ArrowUp: at - 1, ...(q ? {} : { Home: 0, End: shown.length - 1 }) }[e.key];
    if (step !== undefined) { e.preventDefault(); move(step); }
    else if (e.key === "Enter") { e.preventDefault(); if (!e.repeat && cur) choose(cur); }
    else if (e.key === "Escape" && q) { e.preventDefault(); e.stopPropagation(); setQ(""); setSel(0); }
  };
  const active = { "aria-activedescendant": cur ? `tk-${at}` : undefined, onKeyDown: onKey };
  return (
    <Dialog title={TITLE} sub={takeWords(carries, what)} width={460} onClose={() => choose(null)} canEscape={() => !find.current?.value} first={finds ? ".tk-find input" : places.length ? ".tk-list" : ".ic-foot .btn"}>
      <div class="ic">
        {carries === "words" && !!what.lines?.length && (
          <div class="ic-sent"><div class="ic-sent-lines">{what.lines.map((l, i) => <div key={i} class="ic-line-text">{l}</div>)}</div></div>
        )}
        {finds && (
          <div class="ic-find tk-find">
            <Icon name="search" size={13} color="var(--muted)" />
            <input ref={find} value={q} placeholder="Find a project or workspace" autocomplete="off" spellcheck={false} inputMode="search" role="combobox" aria-label="Find a project or workspace"
              aria-expanded="true" aria-controls="tk-list" aria-autocomplete="list" {...active} onInput={(e) => { setQ(e.currentTarget.value); setSel(0); }} />
          </div>
        )}
        {places.length > 0 && (
          <div class={`ic-list mini-scroll-fade tk-list${shown.length > 2 ? " long" : ""}`} id="tk-list" ref={list} role="listbox" aria-label="Projects and workspaces" {...(finds ? {} : { tabIndex: 0, ...active })}>
            {mark && <div class="tk-mark" aria-hidden="true" style={{ height: mark.h, transform: `translateY(${mark.y}px)` }} />}
            {shown.map((p, i) => (
              <button key={placeKey(p.context)} id={`tk-${i}`} type="button" role="option" aria-selected={i === at} tabIndex={-1} class="ic-row tk-row"
                onPointerMove={() => { if (i !== at) setSel(i); }} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(p)}>
                <PlaceIcon p={p} />
                <span class="ic-text"><span class="ic-app">{placeName(p)}</span><span class="ic-does">{placeWhere(p)}</span></span>
                <span class="tk-who" title={placeAudience(p)}>{placeAudience(p)}</span>
              </button>
            ))}
          </div>
        )}
        {finds && <div class="ic-none" role="status">{shown.length ? "" : `No project or workspace matches “${q.trim()}”.`}</div>}
        {!places.length && stays && <p class="tk-none">{nowhereWords(stays)}</p>}
        {stays && <p class="tk-stays">{staysWords(stays)}</p>}
        <div class="ic-foot">
          <span class="ic-count">{places.length ? "You see it there before anything is added." : ""}</span>
          <Button size="sm" onClick={() => choose(null)}>{places.length ? "Cancel" : "Close"}</Button>
        </div>
      </div>
    </Dialog>
  );
}

/** Mounted once at the shell's root, as the chooser of apps is. */
export function TakeDialog() {
  const card = takeCard.value;
  return card && <Card card={card} />;
}
