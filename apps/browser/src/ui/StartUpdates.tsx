// What is new, on the new tab page, right under the search: pages that changed, pages back from Snooze (startUpdates.ts) and what the
// team shared. Nothing is drawn while there is no news. At most three rows, the rest one press away. News that arrives while the
// page is being looked at does not push the page down under the pointer: a small button under the search says how much, and shows it.
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Icon, IconButton, ago, useKeepFocus } from "@mini/kit";
import { mini } from "../mini";
import { startUpdates, type StartNews } from "../startUpdates";
import { SiteBadge } from "./common";
import { teamNewsLine } from "./StartTeam";

export const START_UPDATES_MAX = 3;
/** News that comes this soon after the page opened is still part of opening it. */
export const START_UPDATES_SETTLE_MS = 1500;
const TEAM = "team";

const run = (step: () => unknown) => { void Promise.resolve().then(step).catch(() => mini.ui.toastError("Couldn't open that page. Try again.")); };

/** What this page shows of the news, and how many came since. `hidden`: a private or an agent's tab shows none. */
export function useStartNews(hidden: boolean) {
  const all = hidden ? [] : startUpdates.value;
  const team = hidden ? null : teamNewsLine();
  const keys = [...all.map((u) => u.key), ...(team ? [TEAM] : [])];
  const [opened] = useState(() => Date.now());
  const [taken, setTaken] = useState<ReadonlySet<string>>(() => new Set(keys));
  const late = keys.filter((k) => !taken.has(k));
  const latest = useRef(keys);
  latest.current = keys;
  const take = () => setTaken(new Set(latest.current));
  /** The button that showed them goes with the press: the keyboard goes on to the first row. */
  const toFirst = useRef(false);
  useLayoutEffect(() => { if (late.length && Date.now() - opened < START_UPDATES_SETTLE_MS) take(); }, [late.join("\n")]);
  // Back on this page after another: everything is in its place again.
  useEffect(() => {
    const shown = () => { if (!document.hidden) take(); };
    document.addEventListener("visibilitychange", shown);
    return () => document.removeEventListener("visibilitychange", shown);
  }, []);
  return { rows: all.filter((u) => taken.has(u.key)), team: team && taken.has(TEAM) ? team : null, late: late.length, take, toFirst };
}

export type StartNewsShown = ReturnType<typeof useStartNews>;

/** Under the search, over the space between it and what follows, so nothing moves when it comes. */
export function StartLate({ news }: { news: StartNewsShown }) {
  return (
    <div class="start-late" role="status">
      {news.late > 0 && <button type="button" class="start-late-btn" onClick={() => { news.toFirst.current = true; news.take(); }}>{news.late === 1 ? "Show 1 update" : `Show ${news.late} updates`}</button>}
    </div>
  );
}

function NewsRow({ u, now }: { u: StartNews; now: number }) {
  const what = u.what || (u.kind === "back" ? "Back from Snooze" : "Changed");
  const when = ago(u.at, now);
  return (
    <li class="start-new-item">
      <button type="button" class="start-new-row" title={`${u.title}\n${u.url}`} onClick={() => run(u.open)}>
        <SiteBadge url={u.url} title={u.title} />
        <span class="tx"><span class="n" dir="auto">{u.title}</span><span class="w"><Icon name={u.kind === "back" ? "clock" : "eye"} size={12} /><span dir="auto">{what}</span></span></span>
        <span class="start-new-when">{when}</span>
      </button>
      <span class="start-new-clear"><IconButton icon="x" size={13} label={`Clear ${u.title} from this list`} onClick={() => run(u.dismiss)} /></span>
    </li>
  );
}

export function StartUpdates({ news, onTeam }: { news: StartNewsShown; onTeam(): void }) {
  const [whole, setWhole] = useState(false);
  const box = useRef<HTMLUListElement>(null);
  const { rows, team, toFirst } = news;
  useLayoutEffect(() => {
    if (!toFirst.current) return;
    toFirst.current = false;
    box.current?.querySelector<HTMLElement>(".start-new-row")?.focus({ preventScroll: true });
  });
  const now = Date.now();
  if (!rows.length && !team) return null;
  const room = START_UPDATES_MAX - (team ? 1 : 0);
  const shown = whole || rows.length <= room ? rows : rows.slice(0, room);
  return (
    <section class="start-picks start-new" aria-labelledby="start-new-title" data-flip-key="new">
      <div class="start-picks-head">
        <h2 id="start-new-title" class="start-picks-title">New for you</h2>
        {shown.length < rows.length && <button type="button" class="start-link" onClick={() => setWhole(true)}>Show all {rows.length}</button>}
      </div>
      <ul ref={box} class="start-new-list">
        <KeepPlace within={box} />
        {shown.map((u) => <NewsRow key={u.key} u={u} now={now} />)}
        {team && <li class="start-new-item" key={TEAM}>
          <button type="button" class="start-new-row" onClick={onTeam}>
            <span class="site-badge" aria-hidden="true"><Icon name="users" size={14} /></span>
            <span class="tx"><span class="n" dir="auto">{team}</span></span>
            <Icon name="right" size={12} />
          </button>
        </li>}
      </ul>
    </section>
  );
}

/** A row that is cleared takes its button with it: the keyboard goes on to the row beside it. */
function KeepPlace({ within }: { within: { current: HTMLElement | null } }) {
  useKeepFocus(within);
  return null;
}
