// The story so far of a workspace or project, for someone who joins halfway (docs/design/project-starters.md): where it stands, what is next,
// and what happened week by week. Everything in it opens where it lives. It only reads. What it says is state/storySoFar.ts.
import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Empty, ListRow, Pill, Skeleton, Waiting, useMakesRoom, type IconName } from "@mini/kit";
import type { CollabScope } from "@mini/types";
import { STARTER_APPS } from "../state/starterApps";
import { closeStory, placeName, placeWord, storySheet } from "../state/starters";
import { HEALTH_WORDS, dayWords, hasPast, nextDay, type Goes, type Health, type Kind, type Moment, type Story } from "../state/storySoFar";
import { openMoment, readStory, type Read } from "../state/storySoFarStore";
import { appById, toast } from "../state/store";
import { focusFrontView } from "./focusReturn";
import "./teamSheet.css";
import "./story.css";

export function StoryDialog() {
  const scope = storySheet.value;
  return scope ? <Told key={scope.key} scope={scope} /> : null;
}

const WEEKS = 4, ROWS = 6;
const ICONS: Record<Kind, IconName> = { task: "check", note: "note", meeting: "cal", session: "users", milestone: "flag", kept: "layers", update: "chat", start: "play" };
const TONE: Record<Health, "ok" | "warn" | "danger"> = { on_track: "ok", at_risk: "warn", off_track: "danger" };

/** A row that opens its item, or one that is only read when the app is not here. */
function Row({ icon, title, sub, meta, late, goes }: { icon: IconName; title: string; sub: string; meta?: string; late?: boolean; goes?: Goes }) {
  const here = goes !== undefined && appById.value.get(goes.app)?.enabled === true;
  const open = () => {
    if (!goes) return;
    if (openMoment(goes)) { closeStory(); focusFrontView(); } else toast(`“${title}” could not be opened here`, { icon: "warn" });
  };
  return <ListRow size="lg" icon={icon} title={title} sub={sub} meta={meta && <span class="story-day" data-late={late ? "" : undefined}>{meta}</span>} {...(here ? { onClick: open } : {})} />;
}

function Told({ scope }: { scope: CollabScope }) {
  const place = placeName(scope), word = placeWord(scope), [now] = useState(() => Date.now());
  const [read, setRead] = useState<Read | null>(null), [failed, setFailed] = useState(false), [turn, setTurn] = useState(0);
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => {
    setFailed(false);
    readStory(scope, now).then((r) => { if (live.current) setRead(r); }, () => { if (live.current) setFailed(true); });
  }, [turn]);
  return (
    <Dialog class="story" title={`${place} so far`} sub={`What happened in this ${word} and what is next. Nobody is told that you looked.`} width={620} onClose={closeStory} footer={<Button onClick={closeStory}>Close</Button>}>
      {failed ? <Empty icon="warn" title={`Mini could not read this ${word}`} sub="Check your connection, then try again." action={<Button onClick={() => setTurn(turn + 1)}>Try again</Button>} />
        : !read ? <Waiting class="story-wait" role="status" aria-label={`Reading what happened in ${place}`}><Skeleton width="60%" /><Skeleton /><Skeleton width="80%" /></Waiting>
        : <Parts story={read.story} missing={read.missing} word={word} now={now} />}
    </Dialog>
  );
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** "the notes and the calendar" */
const said = (all: readonly string[]): string => (all.length < 2 ? all.join("") : `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}`);

function Parts({ story: s, missing, word, now }: { story: Story; missing: readonly string[]; word: string; now: number }) {
  const [all, setAll] = useState(false), [wide, setWide] = useState<ReadonlySet<number>>(new Set());
  const box = useRef<HTMLDivElement>(null), went = useRef("");
  // Asking for more takes the button away: the keyboard goes to the first row that came.
  useEffect(() => { if (went.current) box.current?.querySelector<HTMLElement>(went.current)?.focus(); went.current = ""; });
  // What was asked for drops in, and what is under it makes room.
  const [came, setCame] = useState<number | "weeks" | null>(null);
  useMakesRoom(box, came === null ? "" : `${all} ${wide.size}`, "[data-came]");
  const lost = missing.length > 0 && <p class="story-lost" role="status">Mini could not read {said(missing)}, so this is not all of it.</p>;
  if (!hasPast(s) && !s.next.length && !s.under.length) return <>{lost}<Empty icon="history" title="Nothing has happened here yet" sub={`What gets finished, written and planned in this ${word} is told here.`} /></>;
  const weeks = all ? s.weeks : s.weeks.slice(0, WEEKS), earlier = s.weeks.length - weeks.length;
  const row = (m: Moment) => <Row icon={ICONS[m.kind]} title={m.title} sub={m.sub} goes={m.goes} />;
  return (
    <div class="story-parts" ref={box}>
      {lost}
      {s.stands && (
        <section class="story-stands" aria-labelledby="story-stands">
          <h3 id="story-stands">Where it stands{s.stands.health && <Pill kind={TONE[s.stands.health]}>{HEALTH_WORDS[s.stands.health]}</Pill>}</h3>
          <p>{s.stands.title}</p>
          {s.stands.body && <p class="story-body">{s.stands.body}</p>}
          <small>{s.stands.by}, {dayWords(new Date(s.stands.at), now)}</small>
        </section>
      )}
      {s.done + s.open > 0 && <p class="story-count">{s.done ? `${count(s.done, "task", "tasks")} finished, ${s.open} still open.` : `${count(s.open, "task is", "tasks are")} open. None is finished yet.`}</p>}
      {s.under.length > 0 && (
        <section aria-labelledby="story-under">
          <h3 id="story-under">Under way now</h3>
          <ul class="team-list">{s.under.map((n) => <li key={n.key}><Row icon="clock" title={n.title} sub={n.sub} meta={n.day && nextDay(n, now)} late={n.late} goes={n.goes} /></li>)}</ul>
          {s.moreUnder > 0 && <p class="story-more">{s.moreUnder} more on the board.</p>}
        </section>
      )}
      {s.next.length > 0 && (
        <section aria-labelledby="story-next">
          <h3 id="story-next">What is next</h3>
          <ul class="team-list">{s.next.map((n) => <li key={n.key}><Row icon={ICONS[n.kind]} title={n.title} sub={n.sub} meta={nextDay(n, now)} late={n.late} goes={n.goes} /></li>)}</ul>
          {s.moreNext > 0 && <p class="story-more">{s.moreNext} more in the next three weeks, on the board and in {STARTER_APPS.event.name}.</p>}
        </section>
      )}
      {weeks.map((w, n) => {
        const id = `story-w${w.start}`, open = wide.has(w.start) || w.moments.length <= ROWS + 1, shown = open ? w.moments : w.moments.slice(0, ROWS);
        return (
          <section key={w.start} aria-labelledby={id} data-came={came === "weeks" && n >= WEEKS ? "" : undefined}>
            <h3 id={id}>{w.name}{w.said && <small>{w.said}</small>}</h3>
            <ul class="team-list">{shown.map((m, i) => <li key={m.key} data-at={`${w.start}-${i}`} data-came={came === w.start && i >= ROWS ? "" : undefined}>{row(m)}</li>)}</ul>
            {!open && <Button size="sm" kind="ghost" onClick={() => { went.current = `[data-at="${w.start}-${ROWS}"] button`; setWide(new Set([...wide, w.start])); setCame(w.start); }}>Show {w.moments.length - ROWS} more from {w.name.replace(/^(This|Last)/, (x) => x.toLowerCase()).replace(/^Week/, "the week")}</Button>}
          </section>
        );
      })}
      {earlier > 0 && <Button size="sm" onClick={() => { went.current = `[data-at="${s.weeks[WEEKS].start}-0"] button`; setAll(true); setCame("weeks"); }}>Show {count(earlier, "earlier week", "earlier weeks")}</Button>}
    </div>
  );
}
