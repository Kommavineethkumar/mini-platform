// Sessions in your other projects (Labs, elsewhere.ts holds the rules): the quiet button under the list of sessions, and
// the section its press opens. A row there opens the session in its own project, as an invite link does (invite.ts): the
// list of that place says what it is, and nothing is written.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, Skeleton, useFieldId } from "@mini/kit";
import { mini, PLACES_HIDE, type MiniPlaces } from "@mini/sdk";
import {
  ELSEWHERE_TITLE, elsewhereLab, failedWords, foundWords, groupsOf, LOOK, LOOK_HINT, momentWords, moreWords, NONE_MATCH, NONE_THERE, OPENING_HINT,
  PLACE_CAP, readLook, REFUSED_WORDS, rowsOf, type Group, type Looked, type Seen,
} from "./elsewhere";
import { shortLinks } from "./CardWords";
import { KIND_ICON, KIND_LABEL, sessionCount, SESSIONS_ROOM, type Listed, type SessionList } from "./model";
import "./elsewhere.css";

/** An older SDK or a frame that is not hosted has no places to ask about. */
export const placesApi = (): MiniPlaces | undefined => { try { return (mini as { places?: MiniPlaces }).places; } catch { return undefined; } };

/** Creative's `labsElsewhere` switch, followed live. */
function useElsewhereLab(): boolean {
  const [on, setOn] = useState(() => { try { return elsewhereLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => { try { return mini.on("settings", (s) => setOn(elsewhereLab(s))); } catch { return undefined; } }, []);
  return on;
}

type Look = { reading: true; was: Seen | null } | { reading: false; got: Looked };
interface Held { at: string | null; count: number; look: Look | null }
const NOTHING: Held = { at: null, count: 0, look: null };

export interface ElsewhereState {
  /** The lab is on and the person has other places, so the button may show. */
  offer: boolean;
  look: Look | null;
  seen: Seen | null;
  groups: Group[];
  read: () => void;
  putAway: () => void;
}

/**
 * The person's other places, for the list of sessions called `scope` (null while it opens). How many there are is asked
 * once for each list; their sessions are read only by `read`. Another list, or the lab going off, forgets everything.
 */
export function useElsewhere(scope: string | null, now: number): ElsewhereState {
  const on = useElsewhereLab();
  const at = on ? scope : null;
  const [held, setHeld] = useState<Held>(NOTHING);
  // Goes up whenever a look under way no longer matters, so a late answer never lands in another list.
  const turn = useRef(0);
  useEffect(() => {
    if (at === null) return;
    let live = true;
    setHeld({ at, count: 0, look: null });
    void Promise.resolve().then(() => placesApi()?.count()).then((n) => {
      if (live && typeof n === "number" && n > 0) setHeld((h) => (h.at === at ? { ...h, count: n } : h));
    }, () => undefined);
    return () => { live = false; turn.current++; setHeld(NOTHING); };
  }, [at]);
  // Someone else may be looking from now on: what is shown goes, and the section says why.
  useEffect(() => {
    if (at === null) return;
    try {
      return mini.on("command", (cmd) => {
        if (cmd?.name !== PLACES_HIDE) return;
        turn.current++;
        setHeld((h) => (h.look ? { ...h, look: { reading: false, got: { ok: false, reason: "hidden" } } } : h));
      });
    } catch { return undefined; }
  }, [at]);
  // What was read for one list never shows over another, not even for the one render before the effect above runs.
  const mine = at !== null && held.at === at ? held : NOTHING;
  const { look } = mine;
  const seen = look ? (look.reading ? look.was : look.got.ok ? look.got.seen : null) : null;
  const groups = useMemo(() => groupsOf(seen, now), [seen, now]);
  const read = useCallback(() => {
    if (at === null) return;
    const mineTurn = ++turn.current;
    const put = (next: Look) => setHeld((h) => (h.at === at ? { ...h, look: next } : h));
    // A second look keeps the rows of the first until it has an answer.
    setHeld((h) => (h.at === at ? { ...h, look: { reading: true, was: h.look && !h.look.reading && h.look.got.ok ? h.look.got.seen : h.look?.reading ? h.look.was : null } } : h));
    void Promise.resolve().then(() => placesApi()?.read(SESSIONS_ROOM)).then(readLook, (): Looked => ({ ok: false, reason: "failed" }))
      .then((got) => { if (mineTurn === turn.current) put({ reading: false, got }); });
  }, [at]);
  const putAway = useCallback(() => { turn.current++; setHeld((h) => ({ ...h, look: null })); }, []);
  return { offer: mine.count > 0, look, seen, groups, read, putAway };
}

/** The button that looks. In the empty search it stands beside Clear search, as the second choice. */
export function LookElsewhere({ onLook, second }: { onLook: () => void; second?: boolean }) {
  return <Button kind="ghost" size="sm" class="look-elsewhere" icon="layers" title={second ? LOOK_HINT : undefined} onClick={onLook}>{LOOK}</Button>;
}

/** Opens a session where it lives. Only its id goes along, so the list there says what it is and nothing is written. */
function openThere(group: Group, row: Listed): void {
  try { mini.ui.openView({ view: "main", params: { session: row.session }, context: group.context }); } catch { /* a host without views */ }
}

/** When a row's session is, and the exact time for its tooltip (the list's own words, Home.tsx). */
export type WhenWords = (row: Listed, live: boolean) => { text: string; title?: string };

/** What a press on a row does, where that is not to open the session there. */
export type PickRow = (group: Group, row: Listed) => void;

function OtherRow({ group, row, live, when, pick }: { group: Group; row: Listed; live: boolean; when: WhenWords; pick?: PickRow }) {
  const time = when(row, live);
  return (
    <li class={`session-row ${row.kind}`} data-other={row.session}>
      <button type="button" class="session-open" title={pick ? undefined : `Opens in ${group.name}`} onClick={() => (pick ?? openThere)(group, row)}>
        <span class="session-title">
          <span class="t">{shortLinks(row.title)}</span>
          <span class="sr-only">{`, in ${group.name}`}</span>
          {live && !pick && <span class="join">Join</span>}
        </span>
        <span class="session-meta">
          {live && <span class="live-mark"><span class="live-dot" aria-hidden="true" />Live</span>}
          <span class="kind-chip"><Icon name={KIND_ICON[row.kind]} size={12} />{KIND_LABEL[row.kind]}</span>
          <span class="when" title={time.title}>{time.text}</span>
        </span>
      </button>
    </li>
  );
}

export function PlaceGroup({ group, list, i, now, all, arrive, when, order = rowsOf, pick }: { group: Group; list: SessionList; i: number; now: number; all: boolean; arrive: boolean; when: WhenWords; order?: (list: SessionList) => Listed[]; pick?: PickRow }) {
  const id = useFieldId("other-place");
  const box = useRef<HTMLElement>(null);
  const [opened, setOpened] = useState(false);
  // The button that showed the rest goes away with its press, so the keyboard moves to the first row it brought.
  const next = useRef<string>();
  useLayoutEffect(() => {
    const to = next.current;
    next.current = undefined;
    if (to) box.current?.querySelector<HTMLElement>(`[data-other="${CSS.escape(to)}"] .session-open`)?.focus();
  }, [opened]);
  const rows = order(list);
  const shown = opened || all ? rows : rows.slice(0, PLACE_CAP);
  const hidden = rows.length - shown.length;
  return (
    <section ref={box} data-place={group.key} class={`other-place${arrive ? " arrive" : ""}`} aria-labelledby={id} style={{ "--i": Math.min(i, 8) }}>
      <div class="other-place-head">
        <h3 id={id}>{group.name}</h3>
        {group.where && <span class="other-place-where">{group.where}</span>}
        {/* The whole place's moment, whatever a search leaves of its rows. */}
        <span class={`other-place-moment${group.list.now.length > 0 ? " live" : ""}`}>{momentWords(group.list, now)}</span>
      </div>
      <ul>{shown.map((row) => <OtherRow key={row.session} group={group} row={row} live={list.now.includes(row)} when={when} pick={pick} />)}</ul>
      {hidden > 0 && <Button kind="ghost" size="sm" class="more-rows" label={`Show ${hidden} more in ${group.name}`} onClick={() => { next.current = rows[shown.length]?.session; setOpened(true); }}>Show {hidden} more</Button>}
    </section>
  );
}

/**
 * The button's row and, once it was pressed, the section. `narrow` is the list's own search and chips, `narrowed` changes
 * with them; `offered` says that the empty search already shows the button, so it is not shown twice.
 */
export function Elsewhere({ st, now, narrow, narrowed, all, offered, when }: {
  st: ElsewhereState; now: number; narrow: (list: SessionList) => SessionList; narrowed: string; all: boolean; offered: boolean; when: WhenWords;
}) {
  const { look, seen, groups } = st;
  const open = look !== null;
  const heading = useRef<HTMLHeadingElement>(null);
  const statusId = useFieldId("elsewhere-status");
  // Looking takes the keyboard to the section's heading, which says "Looking…"; putting it away gives it back to the button.
  const closing = useRef(false);
  useLayoutEffect(() => {
    if (open) heading.current?.focus();
    else if (closing.current) document.querySelector<HTMLElement>(".look-elsewhere")?.focus();
    closing.current = false;
  }, [open]);
  // The places come in one after another when they are first read. One a search hid and shows again just comes back.
  const [still, setStill] = useState(false);
  const was = useRef(narrowed);
  useEffect(() => {
    if (was.current === narrowed) return;
    was.current = narrowed;
    setStill(true);
  }, [narrowed]);
  useEffect(() => { setStill(false); }, [open]);

  if (!look) {
    if (!st.offer || offered) return null;
    return <div class="elsewhere-offer"><LookElsewhere onLook={st.read} /><span class="muted">{LOOK_HINT}</span></div>;
  }
  const refused = !look.reading && !look.got.ok ? look.got.reason : null;
  const kept = groups.map((group) => ({ group, list: narrow(group.list) })).filter((g) => sessionCount(g.list) > 0);
  const rows = kept.reduce((n, g) => n + sessionCount(g.list), 0);
  const none = !look.reading && seen !== null && groups.length === 0 && seen.failed === 0;
  // With rows or a line at the foot to read, the status is for screen readers alone.
  const status = look.reading ? "Looking…" : refused ? REFUSED_WORDS[refused]
    : none ? (seen?.more ? `No sessions there. ${moreWords(seen)}` : NONE_THERE)
    : groups.length > 0 && kept.length === 0 ? NONE_MATCH
    : seen ? foundWords(groups, seen) : "";
  const quiet = !look.reading && !refused && !none && !(groups.length > 0 && kept.length === 0);
  const again = () => { heading.current?.focus(); st.read(); };
  const foot = !look.reading && seen && !none ? [failedWords(seen), moreWords(seen)].filter(Boolean).join(" ") : "";
  return (
    <section class="sessions elsewhere" aria-labelledby={`${statusId}-h`}>
      <div class="elsewhere-head">
        <h2 ref={heading} id={`${statusId}-h`} tabIndex={-1} aria-describedby={statusId}>{ELSEWHERE_TITLE}{rows > 0 && <span class="section-count" aria-hidden="true">{rows}</span>}</h2>
        <span class="grow" />
        {(seen || refused === "hidden") && <Button kind="ghost" size="sm" icon="refresh" busy={look.reading} onClick={() => { if (!look.reading) st.read(); }}>Look again</Button>}
        <IconButton icon="x" size={14} label="Put away" onClick={() => { closing.current = true; st.putAway(); }} />
      </div>
      {rows > 0 && <p class="elsewhere-hint">{OPENING_HINT}</p>}
      <p id={statusId} role="status" class={quiet ? "sr-only" : "elsewhere-line"}>{status}</p>
      {(refused === "failed" || refused === "refused") && <Button size="sm" class="elsewhere-again" onClick={again}>Try again</Button>}
      {look.reading && !seen && <div class="elsewhere-wait"><Skeleton height={56} radius={8} /><Skeleton height={56} radius={8} /></div>}
      {kept.map(({ group, list }, i) => <PlaceGroup key={group.key} group={group} list={list} i={i} now={now} all={all} arrive={!still} when={when} />)}
      {foot && <p class="elsewhere-foot"><span>{foot}</span>{seen && seen.failed > 0 && <Button kind="ghost" size="sm" onClick={again}>Try again</Button>}</p>}
    </section>
  );
}
