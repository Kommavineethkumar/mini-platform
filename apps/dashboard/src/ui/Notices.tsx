// Notices: what people in a team workspace put up for everyone, at the very top of the Dashboard (App.tsx), also on one the
// organization fixed. Without a notice there is nothing here at all. A person says Got it, which its writer sees, or hides it,
// which nobody does; either way it folds into one quiet line until it ends. Words and days are in core/notices.ts, the room in
// noticesState.ts, writing one in NoticeDialog.tsx.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Button, MenuItem, useListMotion, useMakesRoom } from "@mini/kit";
import { byWords, foldKey, nameOf, noticesNow, untilWords, type Notice } from "../core/notices";
import { notices, type Notices } from "../noticesState";
import type { Store } from "../store";
import { modal } from "./ctx";
import { useWanted } from "./goto";
import { MoreMenu } from "./MoreMenu";
import { audience, showsAll } from "./Redacted";
import { SiteLink } from "./SiteLink";
import { Waits, atPage, useRows, useWaiting, type Act } from "./topList";

/** Names shown before "Show all". */
const NAMES = 8;
export function NoticesTop({ store }: { store: Store }) {
  const team = useMemo(() => notices(store), [store]);
  useEffect(() => { team.atPage = atPage; return team.hold(); }, [team]);
  void audience.value; // subscribe: `showsAll` reads the current audience
  const now = store.minute.value, rows = team.rows.value, waiting = team.waiting.value;
  useEffect(() => team.tick(), [team, rows, now, team.failed.value]);
  const box = useRef<HTMLElement>(null), list = useRef<HTMLUListElement>(null);
  const [unfolded, setUnfolded] = useState(false);

  const shows = !!team.scope.value && !team.shut.value && team.hidden.value !== null && showsAll("private");
  const all = shows ? noticesNow(rows ?? [], now) : [];
  const folded = all.filter((n) => team.folded(n)), late = all.filter((n) => waiting.has(n.id) && !team.folded(n));
  const open = all.filter((n) => !folded.includes(n) && !late.includes(n));
  useListMotion(list, open.map((n) => n.id));
  useMakesRoom(box, unfolded && folded.length ? "folded" : "", ".nt-fold ~ .nt-card");
  useEffect(() => { if (!folded.length) setUnfolded(false); }, [folded.length]);
  useWaiting(team, late.length > 0);
  const { act, goTo } = useRows(store, box, open.map((n) => n.id));
  useWanted("notices", (id) => { team.letIn(); if (folded.some((n) => n.id === id)) setUnfolded(true); });
  if (!all.length) return null;

  const row = (n: Notice) => <Row key={n.id} store={store} team={team} n={n} now={now} act={act} />;
  const last = late[0];
  return (
    <>
      {last && <Waits words={late.length > 1 ? `${late.length} new notices` : `New notice from ${nameOf(last)}`} onShow={() => { team.letIn(); goTo(last.id); }} />}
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

function Row({ store, team, n, now, act }: { store: Store; team: Notices; n: Notice; now: number; act: Act }) {
  const mine = n.by === team.me(), got = team.got(n), folded = team.folded(n), writes = team.canWrite.value, offline = team.offline.value;
  const { who, did } = byWords(n, team.me(), now), id = `nt-${foldKey(n)}`, url = n.url, name = nameOf(n);
  return (
    <li class="nt-row line-in" data-top={n.id} data-flip-key={n.id} tabIndex={-1} aria-labelledby={`${id}-t ${id}-m`}>
      <div class="nt-main">
        <p id={`${id}-t`} class="nt-text" dir="auto">{n.text}</p>
        {url !== undefined && <SiteLink store={store} url={url} />}
        <p id={`${id}-m`} class="nt-meta">{mine && n.pending && offline ? "This goes up when Mini is back online." : <><bdi class="nt-who">{who}</bdi> {did} {untilWords(n.until, now)}</>}</p>
        {mine && <Seen n={n} />}
      </div>
      {mine ? <More team={team} n={n} folded={folded} act={act} /> : (
        <div class="nt-acts">
          {got ? <Button size="sm" kind="ghost" describedBy={`${id}-w`} onClick={(e) => void act(n.id, () => team.takeBack(n), e)}>Take it back</Button>
            : writes && <Button size="sm" describedBy={`${id}-w`} onClick={(e) => void act(n.id, () => team.gotIt(n), e)}>Got it</Button>}
          {!folded && <Button size="sm" kind="ghost" describedBy={`${id}-w`} onClick={(e) => void act(n.id, () => { store.announce.value = "Folded away. Nobody is told."; return team.hide(n); }, e)}>Hide</Button>}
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
  const writes = team.canWrite.value;
  if (!writes && folded) return null;
  return (
    <div class="nt-acts">
      <MoreMenu label="More for your notice" width={220}>{(pick) => (
        <>
          {writes && <MenuItem icon="edit" onClick={pick(() => { modal.value = { t: "notice", id: n.id }; })}>Edit…</MenuItem>}
          {!folded && <MenuItem icon="eyeoff" onClick={pick(() => void act(n.id, () => team.hide(n)))}>Hide for me</MenuItem>}
          {writes && <MenuItem icon="trash" danger onClick={pick(() => void act(n.id, () => team.takeDown(n)))}>Take down for everyone</MenuItem>}
        </>
      )}</MoreMenu>
    </div>
  );
}
