// Find on the board (Labs, `labsFind`, off by default; find.ts). Mod+F, or More › Find on the board, drops a small bar
// over the board. Type once and the board answers at once: the cards that match come forward with the words lit, the rest
// step back, each lane's heading counts its matches, and the view glides to the first one. Enter and Shift+Enter walk
// through them in reading order (a narrow window turns to the lane, a closed stack opens for you). A name finds that
// person's cards, and someone who is here shows as a face you can press. The search stays live: a card someone writes
// that matches lands lit, and the count says so. Whoever runs a live session can put the match in view on screen for
// everyone (Alt+Enter), so "the one about pricing" is two keys away. Escape puts the bar away and leaves the keyboard on
// the card, so V, E and L work on it at once.
//
// It only reads the board. Nothing is written but the one "put on screen" a host asks for, which is the session's own act.
// The lights are put on the board's own cards from here (data attributes and the CSS highlight registry), so the board's
// drawing code does not change and nobody else's screen does.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { frameHidden, Icon, IconButton, modKey, motionLevel, peerHue } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { Board } from "./model";
import type { Stacks } from "./stacks";
import {
  countWords, FIND_LABEL, FIND_MAX, findHits, findLab, hitSaid, landedSaid, matchRanges, newHits, peopleFound, perLane, startAt, stepAt,
  type FindHit,
} from "./find";

/** Ask an open session to show its find bar (the More menu's row). */
export const FIND_EVENT = "creative-find-open";
export const openFind = (): void => { dispatchEvent(new CustomEvent(FIND_EVENT)); };
/** The keys that open the bar, as the menu row and the shortcuts sheet write them. */
export const findKeys = (): string => `${modKey()}${modKey() === "⌘" ? "" : "+"}F`;

/** Creative's own `labsFind` setting, followed live. */
export function useFindLab(): boolean {
  const [on, setOn] = useState(() => { try { return findLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(findLab(s))); } catch { return undefined; } }, []);
  return on;
}

/** A colour of their own for someone who is not here now, the same every time. */
function steadyHue(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360;
  return h;
}

/** The name the lit words go by in the CSS highlight registry (find.css styles `::highlight(creative-find)`). */
const HIGHLIGHT = "creative-find";
type HighlightRegistry = { set(name: string, h: unknown): void; delete(name: string): void };
const highlights = (): HighlightRegistry | undefined => (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS?.highlights;
const Highlight = (globalThis as { Highlight?: new (...r: Range[]) => unknown }).Highlight;

export interface SessionFindProps {
  board: Board;
  stacks?: Stacks;
  openStacks: ReadonlySet<string>;
  onStackToggle(top: string): void;
  lanesRef: { current: HTMLElement | null };
  /** A narrow window shows one lane at a time: the lane of the match in view is brought in. */
  narrow: boolean;
  showLane(i: number): void;
  /** The people here now, by name, with the colour each has in the header. */
  here: ReadonlyMap<string, number>;
  /** The host of a running session: the match in view can be put on screen. */
  onShow?: (id: string) => void;
  /** The screen's one hidden status line. */
  say(text: string): void;
}

export function SessionFind({ board, stacks, openStacks, onStackToggle, lanesRef, narrow, showLane, here, onShow, say }: SessionFindProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [current, setCurrent] = useState<string | null>(null);
  const [ask, setAsk] = useState(0);
  /** Cards that came to match while the bar was open, lit for a moment as they land. */
  const [landed, setLanded] = useState<{ ids: string[]; n: number } | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  /** The search the view last went to the start of. */
  const lastQuery = useRef("");

  const typed = query.trim().length > 0;
  const hits = useMemo(() => (open && typed ? findHits(board, query, stacks) : []), [open, typed, board, query, stacks]);
  const index = useMemo(() => (current === null ? -1 : hits.findIndex((h) => h.id === current)), [hits, current]);
  const people = useMemo(() => (open ? peopleFound(board, [...here.keys()], query) : []), [open, board, here, query]);
  const counts = useMemo(() => perLane(board, hits), [board, hits]);

  const show = useCallback((open: boolean) => {
    if (open) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && !field.current?.contains(active)) returnTo.current = active;
      setOpen(true);
      setAsk((n) => n + 1);
    } else {
      setOpen(false);
      setLanded(null);
      lastQuery.current = "";
    }
  }, []);

  // Mod+F, and the More menu's row, open the bar (or take the keyboard back to it); a second Mod+F selects what is typed.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "f") return;
      // An open dialog keeps the keyboard; the shortcuts sheet and menus close themselves on their own Escape.
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      show(true);
    };
    const onAsk = () => show(true);
    document.addEventListener("keydown", onKey);
    addEventListener(FIND_EVENT, onAsk);
    return () => { document.removeEventListener("keydown", onKey); removeEventListener(FIND_EVENT, onAsk); };
  }, [show]);
  useEffect(() => { if (open) { field.current?.focus(); field.current?.select(); } }, [ask, open]);

  // Bring a match into view: its lane on a narrow window, its stack opened if it is tucked in one, then the card itself,
  // which rings once as it arrives.
  const ping = useRef(0);
  const goTo = useCallback((hit: FindHit, i: number, count: number) => {
    setCurrent(hit.id);
    if (narrow) showLane(hit.lane);
    if (hit.top && !openStacks.has(hit.top)) onStackToggle(hit.top);
    ping.current += 1;
    const n = ping.current;
    setTimeout(() => {
      if (n !== ping.current) return;
      const el = lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(hit.id)}"]`);
      if (!el) return;
      el.scrollIntoView?.({ block: "nearest", inline: "nearest", behavior: motionLevel() === "full" ? "smooth" : "auto" });
      el.removeAttribute("data-find-ping");
      void el.offsetWidth;
      if (motionLevel() === "full" && !frameHidden()) el.setAttribute("data-find-ping", "");
      const text = el.querySelector(".card-text")?.textContent ?? "";
      say(hitSaid(hit, i, count, text));
    }, 0);
  }, [narrow, showLane, openStacks, onStackToggle, lanesRef, say]);

  // A new search starts at the match in view if it still matches, else at the first; the view goes there as you type.
  useEffect(() => {
    if (!open) return;
    if (query === lastQuery.current) return;
    lastQuery.current = query;
    const i = startAt(hits, current);
    if (i < 0) { setCurrent(null); if (typed) say("No cards match"); return; }
    const hit = hits[i];
    if (hit) goTo(hit, i, hits.length);
  }, [open, query, hits]);

  // Live: cards that come to match while the bar is open land lit, and the status line says how many.
  const was = useRef<{ query: string; ids: Set<string> } | null>(null);
  useEffect(() => {
    if (!open || !typed) { was.current = null; return; }
    const fresh = was.current?.query === query ? newHits(was.current.ids, hits) : [];
    was.current = { query, ids: new Set(hits.map((h) => h.id)) };
    if (fresh.length > 0) {
      setLanded((l) => ({ ids: fresh, n: (l?.n ?? 0) + 1 }));
      say(landedSaid(fresh.length));
    }
  }, [open, typed, hits, query]);

  const step = (dir: 1 | -1) => {
    const i = stepAt(index, hits.length, dir);
    const hit = hits[i];
    if (hit) goTo(hit, i, hits.length);
  };

  const close = (keep: "card" | "back") => {
    const card = current && lanesRef.current?.querySelector<HTMLElement>(`[data-card="${CSS.escape(current)}"]`);
    show(false);
    // Escape lands on the card in view, so its keys work at once; the close button gives the keyboard back.
    setTimeout(() => {
      if (keep === "card" && card && card.isConnected && hits.some((h) => h.id === current)) card.focus({ preventScroll: true });
      else if (returnTo.current?.isConnected) returnTo.current.focus({ preventScroll: true });
    }, 0);
  };

  // The lights on the board: the lanes know a search is on, each card that matches is marked (the one in view as "here",
  // one that just landed as "new"), each lane's heading carries its count, and the matching words are lit. Applied again
  // whenever the board draws a card anew, so a card that moves, opens or arrives keeps its light.
  useLayoutEffect(() => {
    const lanes = lanesRef.current;
    if (!lanes) return;
    const on = open && typed;
    const mark = new Map<string, string>();
    for (const h of hits) mark.set(h.id, h.id === current ? "here" : "hit");
    if (landed) for (const id of landed.ids) if (mark.get(id) === "hit") mark.set(id, "new");
    const ranges: Range[] = [];
    const apply = () => {
      if (on) lanes.setAttribute("data-finding", hits.length ? "" : "none");
      else lanes.removeAttribute("data-finding");
      for (const el of lanes.querySelectorAll<HTMLElement>("[data-card]")) {
        const m = on ? mark.get(el.dataset.card ?? "") : undefined;
        if (m) { if (el.getAttribute("data-find") !== m) el.setAttribute("data-find", m); }
        else if (el.hasAttribute("data-find")) { el.removeAttribute("data-find"); el.removeAttribute("data-find-ping"); }
      }
      const sections = lanes.querySelectorAll<HTMLElement>(":scope > section.lane");
      sections.forEach((s, i) => {
        const n = on ? counts.get(board.lanes[i]?.lane.id ?? "") ?? 0 : 0;
        const h = s.querySelector("h2");
        if (!h) return;
        if (on) h.setAttribute("data-find-n", String(n));
        else h.removeAttribute("data-find-n");
      });
      ranges.length = 0;
      const reg = highlights();
      if (!reg || !Highlight) return;
      if (on) {
        for (const el of lanes.querySelectorAll<HTMLElement>("[data-find] .card-text")) {
          const node = el.firstChild;
          if (!node || node.nodeType !== Node.TEXT_NODE) continue;
          for (const [a, b] of matchRanges(node.textContent ?? "", query)) {
            const r = document.createRange();
            r.setStart(node, a);
            r.setEnd(node, b);
            ranges.push(r);
          }
        }
      }
      if (ranges.length) reg.set(HIGHLIGHT, new Highlight(...ranges));
      else reg.delete(HIGHLIGHT);
    };
    apply();
    if (!on) return;
    let queued = 0;
    const watch = new MutationObserver(() => { if (!queued) queued = requestAnimationFrame(() => { queued = 0; watch.disconnect(); apply(); watch.observe(lanes, { childList: true, subtree: true, characterData: true }); }); });
    watch.observe(lanes, { childList: true, subtree: true, characterData: true });
    return () => { watch.disconnect(); if (queued) cancelAnimationFrame(queued); };
  });
  // Nothing stays lit once the bar has gone or the session closes.
  useEffect(() => () => {
    highlights()?.delete(HIGHLIGHT);
    const lanes = lanesRef.current;
    lanes?.removeAttribute("data-finding");
    for (const el of lanes?.querySelectorAll("[data-find],[data-find-ping]") ?? []) { el.removeAttribute("data-find"); el.removeAttribute("data-find-ping"); }
    for (const el of lanes?.querySelectorAll("[data-find-n]") ?? []) el.removeAttribute("data-find-n");
  }, [lanesRef]);

  if (!open) return null;
  const many = hits.length > 1;
  const hit = index >= 0 ? hits[index] : undefined;
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close("card"); return; }
    if (e.key === "Enter" && e.altKey) { e.preventDefault(); if (hit && onShow) { onShow(hit.id); say("Put on screen for everyone"); } return; }
    if (e.key === "Enter" || e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (hits.length) step(e.key === "ArrowUp" || (e.key === "Enter" && e.shiftKey) ? -1 : 1);
    }
  };
  return (
    <div class="find-slot">
      <search class="session-find" aria-label={FIND_LABEL} data-none={typed && hits.length === 0 ? "" : undefined}>
        <span class="find-glass" aria-hidden="true"><Icon name="search" size={14} /></span>
        <input
          ref={field} class="find-field" type="search" value={query} maxLength={FIND_MAX} placeholder="Find a card, a word or a person"
          aria-label={FIND_LABEL} aria-describedby="creative-find-count" spellcheck={false} autoComplete="off"
          onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value.slice(0, FIND_MAX))} onKeyDown={onKey}
        />
        <span id="creative-find-count" class="find-count" aria-live="off">
          {landed && <span key={landed.n} class="find-landed" aria-hidden="true">+{landed.ids.length}</span>}
          {countWords(index, hits.length, typed)}
          {hit && <span class="find-where"> · {hit.laneTitle}{hit.top ? ", in a stack" : ""}</span>}
        </span>
        {many && <IconButton icon="up" label="Previous match" size={14} onClick={() => step(-1)} />}
        {many && <IconButton icon="down" label="Next match" size={14} onClick={() => step(1)} />}
        {hit && onShow && (
          <button type="button" class="find-show" title="Put this card on screen for everyone (Alt+Enter)" onClick={() => { onShow(hit.id); say("Put on screen for everyone"); }}>
            <Icon name="eye" size={13} />On screen
          </button>
        )}
        <IconButton icon="x" label="Close find" size={13} onClick={() => close("back")} />
      </search>
      {people.length > 0 && (
        <div class="find-people">
          {people.map((p) => (
            <button key={p.name} type="button" class="find-person" data-here={here.has(p.name) ? "" : undefined}
              data-peer-hue={peerHue(here.get(p.name) ?? steadyHue(p.name))}
              onClick={() => { setQuery(p.name); setAsk((n) => n + 1); }}>
              <span class="find-face" aria-hidden="true">{p.name.trim().charAt(0).toUpperCase()}</span>
              <span>{p.name}</span>
              <span class="find-person-n">{here.has(p.name) ? (p.cards ? `Here · ${p.cards === 1 ? "1 card" : `${p.cards} cards`}` : "Here") : p.cards === 1 ? "1 card" : `${p.cards} cards`}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
