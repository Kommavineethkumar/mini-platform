// Notices: what people in a team workspace put up for everyone, at the very top of the Dashboard (App.tsx), also on one the
// organization fixed. Without a notice there is nothing here at all. A person says Got it, which its writer sees, or hides it,
// which nobody does; either way it folds into one quiet line until it ends. Words and days are in core/notices.ts, the room in
// noticesState.ts, writing one in NoticeDialog.tsx.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, Icon, IconButton, MenuItem, Popover, useListMotion } from "@mini/kit";
import { byWords, foldKey, nameOf, noticesNow, untilWords, type Notice } from "../core/notices";
import { siteShown } from "../core/teamLinks";
import { notices, type Notices } from "../noticesState";
import type { Store } from "../store";
import { openLink } from "./builtins";
import { modal } from "./ctx";
import { audience, showsAll } from "./Redacted";

const MENU_WIDTH = 220;
/** Names shown before "Show all". */
const NAMES = 8;
/** A second press this soon after a notice folded was meant for the one that folded, not for the one that took its place. */
const TWICE_MS = 500;
let foldedAt = -Infinity;

const page = () => document.querySelector<HTMLElement>(".dash .scroll");
/** The pointer or the keyboard is on what a new notice would push down. */
function atPage(): boolean {
  const s = page(), on = document.activeElement;
  if (!s) return false;
  if (on && on !== s && s.contains(on)) return true;
  try { return s.matches(":hover"); } catch { return false; }
}

export function NoticesTop({ store }: { store: Store }) {
  const team = useMemo(() => notices(store), [store]);
  useEffect(() => { team.atPage = atPage; return team.hold(); }, [team]);
  void audience.value; // subscribe: `showsAll` reads the current audience
  const now = store.minute.value, rows = team.rows.value, waiting = team.waiting.value;
  useEffect(() => team.tick(), [team, rows, now, team.failed.value]);
  const box = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null);
  const [unfolded, setUnfolded] = useState(false);
  /** Where the keyboard goes once the page is drawn again: a notice (its id), else the line of the folded ones. */
  const [next, setNext] = useState<{ to: string } | null>(null);

  const shows = !!team.scope.value && !team.shut.value && team.hidden.value !== null && showsAll("private");
  const all = shows ? noticesNow(rows ?? [], now) : [];
  const folded = all.filter((n) => team.folded(n)), late = all.filter((n) => waiting.has(n.id) && !team.folded(n));
  const open = all.filter((n) => !folded.includes(n) && !late.includes(n));
  useListMotion(list, open.map((n) => n.id));
  useEffect(() => { if (!folded.length) setUnfolded(false); }, [folded.length]);
  // What waited comes in by itself once the person is done with the page below it.
  useEffect(() => {
    if (!late.length) return;
    let t: ReturnType<typeof setTimeout> | undefined;
    const look = () => { clearTimeout(t); t = setTimeout(() => { if (!atPage()) team.letIn(); }, 0); };
    for (const e of ["pointerover", "pointerout", "focusin", "focusout"]) document.addEventListener(e, look);
    return () => { clearTimeout(t); for (const e of ["pointerover", "pointerout", "focusin", "focusout"]) document.removeEventListener(e, look); };
  }, [team, late.length > 0]);
  useEffect(() => {
    if (!next) return;
    const at = [...box.current?.querySelectorAll<HTMLElement>("[data-notice]") ?? []].find((r) => r.dataset.notice === next.to);
    (at ?? box.current?.querySelector<HTMLElement>(".nt-fold button") ?? document.querySelector<HTMLElement>('.bar [aria-keyshortcuts="E"]') ?? document.querySelector<HTMLElement>(".bar button"))?.focus();
  }, [next]);
  if (!all.length) return null;

  /** Do something to a notice. When that takes it off the list, the keyboard goes to the one after it, else the one before, else the folded line. */
  const act: Act = async (n, run, e) => {
    if (e?.detail && performance.now() - foldedAt < TWICE_MS) return;
    // A press in a menu of the row counts as one in the row.
    const on = document.activeElement, held = !!on && (!!box.current?.contains(on) || !!on.closest(".mini-menu"));
    const i = open.findIndex((x) => x.id === n.id), to = i < 0 ? n.id : (open[i + 1] ?? open[i - 1])?.id ?? "";
    const why = await run();
    if (typeof why === "string") { store.say(why, "warn"); return; }
    foldedAt = performance.now();
    if (held) setNext({ to });
  };
  const row = (n: Notice) => <Row key={n.id} store={store} team={team} n={n} now={now} act={act} />;
  const last = late[0];
  return (
    <>
      {last && (
        <div class="nt-wait">
          <Button size="sm" onClick={() => { team.letIn(); setNext({ to: last.id }); }}><Icon name="up" size={13} /><span class="nt-cut" dir="auto">{late.length > 1 ? `${late.length} new notices` : `New notice from ${nameOf(last)}`}</span></Button>
        </div>
      )}
      <section ref={box} class="nt" aria-labelledby="nt-title" data-testid="notices" data-mini-region="notices" data-mini-region-label="Notices">
        <h2 id="nt-title" class="sr">Notices</h2>
        {open.length > 0 && <ul ref={list} class="nt-card" aria-label="Notices">{open.map(row)}</ul>}
        {folded.length > 0 && (
          <>
            <span class="nt-fold"><Button size="sm" kind="ghost" icon={unfolded ? "down" : "right"} expanded={unfolded} onClick={() => setUnfolded(!unfolded)}>{folded.length === 1 ? "1 notice folded away" : `${folded.length} notices folded away`}</Button></span>
            {unfolded && <ul class="nt-card" aria-label="Notices folded away">{folded.map(row)}</ul>}
          </>
        )}
        {(open.length > 0 || unfolded) && (team.offline.value || team.failed.value) && <p class="nt-note" role="status">{team.offline.value ? "Offline. This is as you last saw it." : "This is as you last saw it."}</p>}
      </section>
    </>
  );
}

type Act = (n: Notice, run: () => Promise<unknown>, e?: MouseEvent) => Promise<void>;

function Row({ store, team, n, now, act }: { store: Store; team: Notices; n: Notice; now: number; act: Act }) {
  const mine = n.by === team.me(), got = team.got(n), folded = team.folded(n), writes = team.canWrite.value, offline = team.offline.value;
  const { who, did } = byWords(n, team.me(), now), id = `nt-${foldKey(n)}`, url = n.url, name = nameOf(n);
  return (
    <li class="nt-row line-in" data-notice={n.id} data-flip-key={n.id} tabIndex={-1} aria-labelledby={`${id}-t ${id}-m`}>
      <div class="nt-main">
        <p id={`${id}-t`} class="nt-text" dir="auto">{n.text}</p>
        {url !== undefined && (
          <button type="button" class="nt-link" title={url} aria-label={`Open ${siteShown(url)}`} onClick={() => void openLink(store, { url })}>
            <Icon name="globe" size={14} /><span dir="ltr">{siteShown(url)}</span>
          </button>
        )}
        <p id={`${id}-m`} class="nt-meta">{mine && n.pending && offline ? "This goes up when Mini is back online." : <><bdi class="nt-who">{who}</bdi> {did} {untilWords(n.until, now)}</>}</p>
        {mine && <Seen n={n} />}
      </div>
      {mine ? <More team={team} n={n} folded={folded} act={act} /> : (
        <div class="nt-acts">
          {got ? <Button size="sm" kind="ghost" describedBy={`${id}-w`} onClick={(e) => void act(n, () => team.takeBack(n), e)}>Take it back</Button>
            : writes && <Button size="sm" describedBy={`${id}-w`} onClick={(e) => void act(n, () => team.gotIt(n), e)}>Got it</Button>}
          {!folded && <Button size="sm" kind="ghost" describedBy={`${id}-w`} onClick={(e) => void act(n, () => { store.announce.value = "Folded away. Nobody is told."; return team.hide(n); }, e)}>Hide</Button>}
        </div>
      )}
      {!mine && (
        <p id={`${id}-w`} class="nt-tell">
          {got ? got.pending && offline ? <><bdi>{name}</bdi> is told that you have seen this when Mini is back online.</> : <><bdi>{name}</bdi> sees that you have seen this.</>
            : folded ? <>You hid this, and nobody was told.{writes && <> If you press Got it, <bdi>{name}</bdi> sees that you have seen this.</>}</>
            : writes ? <>If you press Got it, <bdi>{name}</bdi> sees that you have seen this. Hide tells nobody.</> : "Hide folds this away for you and tells nobody."}
        </p>
      )}
    </li>
  );
}

/** For the writer: who pressed Got it. Never who has not. */
function Seen({ n }: { n: Notice }) {
  const [every, setEvery] = useState(false);
  const shown = every || n.seen.length <= NAMES + 1 ? n.seen : n.seen.slice(0, NAMES);
  if (!n.seen.length) return <p class="nt-meta">The names of people who press Got it show here.</p>;
  return (
    <div class="nt-meta nt-seen">
      <span>Got it: {shown.map((s, i) => <span key={s.by}>{i > 0 && ", "}<bdi>{nameOf(s)}</bdi></span>)}</span>
      {n.seen.length > NAMES + 1 && <Button size="sm" kind="ghost" expanded={every} onClick={() => setEvery(!every)}>{every ? "Show fewer" : `Show all ${n.seen.length}`}</Button>}
    </div>
  );
}

function More({ team, n, folded, act }: { team: Notices; n: Notice; folded: boolean; act: Act }) {
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const writes = team.canWrite.value;
  if (!writes && folded) return null;
  return (
    <div class="nt-acts">
      <IconButton icon="more" label="More for your notice" haspopup="menu" expanded={!!menu} onClick={(e) => {
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
        setMenu(menu ? null : { x: Math.max(8, r.right - MENU_WIDTH), y: r.bottom + 4 });
      }} />
      {menu && (
        <Popover x={menu.x} y={menu.y} width={MENU_WIDTH} label="More for your notice" onClose={() => setMenu(null)}>
          {writes && <MenuItem icon="edit" onClick={() => { setMenu(null); modal.value = { t: "notice", id: n.id }; }}>Edit…</MenuItem>}
          {!folded && <MenuItem icon="eyeoff" onClick={() => { void act(n, () => team.hide(n)); setMenu(null); }}>Hide for me</MenuItem>}
          {writes && <MenuItem icon="trash" onClick={() => { void act(n, () => team.takeDown(n)); setMenu(null); }}>Take down for everyone</MenuItem>}
        </Popover>
      )}
    </div>
  );
}
