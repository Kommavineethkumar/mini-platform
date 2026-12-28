// "With your team" on the home page: what teammates did in this workspace or project since this person last looked. The rules are in
// state/homeTeam.ts, the signals and the mark in state/homeTeamStore.ts. A personal workspace, and a day with no news, draw nothing.
import type { RefObject } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { AppIcon, Avatar, Button, Icon } from "@mini/kit";
import { api } from "../api/client";
import { useMoreRows } from "../pages/common/hooks";
import { AWAY_MS, TEAM_SHOWN, inSight, markSeen, saidOnCards, seenRows, type Look, type Sight, type TeamRow, type Thing } from "../state/homeTeam";
import { pressedHere, readLook, saveSeen, teamNews, teamPlace } from "../state/homeTeamStore";
import { inboxItems, openInboxItem } from "../state/inbox";
import { workKey } from "../state/inboxLogic";
import { activeTeamScope, openDiscussion } from "../state/itemDiscussions";
import { goToPerson } from "../state/peopleHere";
import { activityNews, openActivity } from "../state/teamActivity";
import { focusFrontView } from "./focusReturn";
import { useHomeRows } from "./homeMoves";
import { HomeSection } from "./HomeSection";
import { LayoutPicker } from "./LayoutPicker";

export interface TeamNews {
  rows: readonly TeamRow[];
  all: boolean;
  setAll(all: boolean): void;
  /** What the rows in sight are about. */
  things: readonly Thing[];
  /** One line about what else teammates changed since the person looked at "What changed", or null. */
  changed: string | null;
  /** The person pressed a row: it is no news any more. */
  pressed(row: TeamRow): void;
}

/**
 * The rows, and the mark of what was seen. The mark is read when the page comes up and written when it is left (closed, another
 * workspace, the window hidden or locked), so nothing goes while it is being read. `on`: false while titles are held back.
 * `asked`: the inbox's work that a list above has already.
 * `onCard`: a card above says that this task was given to the person. That is not said here too, nor once the card is gone.
 */
export function useTeamNews(on: boolean, covered: (t: Thing) => boolean, now: number, page: RefObject<HTMLElement>, onCard: (t: Thing) => boolean = () => false, asked?: ReadonlySet<string>): TeamNews {
  const place = on ? teamPlace() : null;
  const [, draw] = useState(0);
  const [all, setAll] = useState(false);
  // The mark this look goes by. It is held here, so writing it (below) takes no row away from under the reader.
  const mark = useRef<{ place: string | null; look: Look | null }>({ place: null, look: null });
  if (mark.current.place !== place) mark.current = { place, look: place ? readLook(place) : null };
  const setLook = (look: Look | null) => { mark.current = { place: mark.current.place, look }; draw((n) => n + 1); };
  // What a card said on this look, by row: it stays said when "Got it" takes the card away.
  const carded = useRef<{ place: string | null; rows: Map<string, TeamRow> }>({ place, rows: new Map() });
  if (carded.current.place !== place) carded.current = { place, rows: new Map() };
  const { rows, said } = saidOnCards(place ? teamNews(mark.current.look, covered, now, asked) : [], (t, stamp) => onCard(t) || carded.current.rows.get(thingRef(t.appId, t.key))?.stamp === stamp);
  for (const r of said) if (r.thing) carded.current.rows.set(thingRef(r.thing.appId, r.thing.key), r);
  const latest = useRef<readonly TeamRow[]>(rows);
  latest.current = rows;
  const sight = useRef<Sight>(new Map());
  const lastInput = useRef(0);
  useEffect(() => { if (document.visibilityState !== "hidden") sight.current = inSight(sight.current, rows, Date.now()); });

  useEffect(() => {
    if (!place) return;
    let hiddenAt = 0;
    const onCards = carded.current.rows;
    const leave = () => { saveSeen(place, [...seenRows(sight.current, lastInput.current), ...onCards.values()]); sight.current = new Map(); };
    const input = () => {
      const t = Date.now();
      if (t - lastInput.current < 250) return;
      // Below the fold it has not been seen.
      const head = page.current?.querySelector('[data-home="team"]')?.getBoundingClientRect(), box = page.current?.getBoundingClientRect();
      if (head && box && head.top <= box.bottom && head.bottom >= box.top) lastInput.current = t;
    };
    const shown = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); leave(); return; }
      // A short look away is the same look, only the rows' time in sight starts over.
      if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) { setAll(false); setLook(readLook(place)); }
      sight.current = inSight(new Map(), latest.current, Date.now());
    };
    const INPUT = ["pointermove", "pointerdown", "keydown", "wheel"] as const;
    for (const type of INPUT) window.addEventListener(type, input, { capture: true, passive: true });
    document.addEventListener("visibilitychange", shown);
    window.addEventListener("pagehide", leave);
    return () => {
      for (const type of INPUT) window.removeEventListener(type, input, { capture: true });
      document.removeEventListener("visibilitychange", shown);
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, [place]);
  // An item with a row here is not counted a second time, also while "Show more" holds its row back.
  const listed = new Set([...rows, ...said].flatMap((r) => (r.thing ? [thingRef(r.thing.appId, r.thing.key)] : [])));
  const inFront = all ? rows : rows.slice(0, TEAM_SHOWN);
  return {
    rows, all, setAll, changed: place ? activityNews((appId, key) => listed.has(thingRef(appId, key))) : null, things: [...inFront, ...said].flatMap((r) => (r.thing ? [r.thing] : [])),
    pressed: (row) => {
      if (row.kind === "here" || row.kind === "talk") pressedHere(row);
      if (row.kind !== "here" && place) { saveSeen(place, [row]); setLook(markSeen(mark.current.look, [row], Date.now())); }
    },
  };
}

const thingRef = (appId: string, key: string): string => JSON.stringify([appId, key]);

function TeamIcon({ row }: { row: TeamRow }) {
  if (row.kind === "here") return <Avatar name={row.people[0]?.name ?? ""} size={20} />;
  if (row.kind === "note") return <Avatar name={row.note.who} size={20} />;
  return row.kind === "talk" ? <AppIcon src={api.iconUrl(row.entry.app)} size={18} fallback="chat" /> : <Icon name="columns" size={18} />;
}

export function WithTeam({ news }: { news: TeamNews }) {
  const { rows, all, setAll, changed, pressed } = news;
  const [layouts, setLayouts] = useState<{ x: number; y: number } | null>(null);
  const open = (row: TeamRow, el: HTMLElement) => {
    if (row.kind === "here") { const p = row.people[0]; if (p && goToPerson(p)) focusFrontView(); }
    else if (row.kind === "talk") {
      const scope = activeTeamScope.peek(), e = row.entry;
      if (scope) openDiscussion({ appId: e.app, ...(e.view ? { viewId: e.view } : {}), key: e.key, title: e.title, scope });
    } else if (row.kind === "note") {
      const it = inboxItems.peek().find((i) => i.note.id === row.stamp && workKey(i) === row.note.id);
      if (it) openInboxItem(it.key);
    } else {
      const r = el.getBoundingClientRect();
      setLayouts({ x: Math.max(8, Math.min(r.left, window.innerWidth - 336)), y: r.bottom });
    }
    pressed(row);
  };
  const more = rows.length - TEAM_SHOWN, list = useRef<HTMLUListElement>(null);
  useHomeRows("team", rows.map((r) => r.key));
  useMoreRows(list, all, TEAM_SHOWN, "[data-flip-key]");
  return (
    <>
      {(rows.length > 0 || changed) && (
        <HomeSection title="With your team" name="team" more={more > 0 && (
          <Button size="sm" kind="ghost" expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show ${more} more`}</Button>
        )}>
          <ul ref={list} class="home-list">
            {(all ? rows : rows.slice(0, TEAM_SHOWN)).map((row) => (
              <li key={row.key} data-flip-key={row.key}>
                <button type="button" class="home-row" data-state={row.kind === "here" ? "here" : undefined} onClick={(e) => open(row, e.currentTarget)}>
                  <span class="home-row-icon"><TeamIcon row={row} /></span>
                  <span class="home-row-text">
                    <span class="home-row-title">{row.kind === "here" ? row.names : row.title}</span>
                    <span class="home-row-sub">{row.kind === "here" ? row.place : row.kind === "layout" ? "The team layout changed" : row.sub}</span>
                  </span>
                  {row.kind === "here" && <span class="home-state">Here now</span>}
                </button>
              </li>
            ))}
            {changed && (
              <li>
                <button type="button" class="home-row" onClick={() => openActivity()}>
                  <span class="home-row-icon"><Icon name="history" size={18} /></span>
                  <span class="home-row-text"><span class="home-row-sub">{changed}</span></span>
                </button>
              </li>
            )}
          </ul>
        </HomeSection>
      )}
      {layouts && <LayoutPicker x={layouts.x} y={layouts.y} onClose={() => setLayouts(null)} />}
    </>
  );
}
