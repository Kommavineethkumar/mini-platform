// Covering for the one who runs a shared recipe (../teamCover.ts), inside "Who runs this" and under Routines: who runs it now and
// until when, for everyone, and the one press that makes sense next for whoever looks. Nothing runs, pauses or stops without a
// press on the Mini it is on, and each press says what it does to the other person's side.
import { Button, DateField, Dialog, Icon } from "@mini/kit";
import { mini } from "@mini/sdk";
import type { ComponentChildren } from "preact";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { type Recipe, type Routine, deviceTzOffset, deviceZone, formatWhen, midLine } from "../core";
import { type Clock, SKIP_MAX_DAYS, dateUntil, dayField, runAt } from "../skip";
import { type Cover, coverWord, coverable, coveringWith, dayWords, quiet } from "../teamCover";
import { type TeamRecipe, standing } from "../teamRecipes";
import { type TeamRunner, inside } from "../teamRuns";
import { type RoutineRow, api } from "./api";
import { useTrying } from "./Suggest";
import type { Team } from "./useTeam";

export const coverOf = (team: Team, item: string, person: string): Cover | undefined => team.covers.find((c) => c.item === item && c.person === person);
const untilDay = (c: Pick<Cover, "day">): string => `until ${dayWords(c.day)}`;
const atWords = (t: number): string => midLine(formatWhen(t, deviceTzOffset(t), Date.now(), deviceZone()));
/** What is wrong with a cover that is on, as far as its own Mini says. */
const troubleWords = (c: Cover): string => (c.word?.trouble === "fails" ? "The last run did not go as it should." : c.word?.trouble === "paused" ? "It is paused for now, so it does not run." : "");
/** Does the one who is covered for have reason to look? Their own runs are skipped, and the cover may not run. */
export const atRisk = (c: Cover): boolean => c.mine && c.skips && (!c.who || !!c.word?.trouble || quiet(c));

/**
 * Tells how this person's covers stand, as the sheet said before each yes: from the computer the routine is on, once that differs
 * from what the team has. `saying`: the ask that a yes is being said to, whose routine is not there yet.
 */
export function useCoverWords(team: Team | null, routines: readonly RoutineRow[] | null, saying: { current: string | null }): void {
  const tried = useRef(new Map<string, number>());
  const covers = team?.covers;
  useEffect(() => {
    if (!team || !routines || team.offline || !team.canWrite || team.phase !== "open") return;
    let live = true;
    void (async () => {
      const mine = team.covers.filter((c) => c.who?.mine && c.word?.tells && c.id !== saying.current);
      const deleted = mine.some((c) => !routines.some((r) => r.cover?.ask === c.id)) ? await api.keptCovers() : [];
      for (const c of mine) {
        const word = live ? coverWord(c, routines, deleted) : null, what = `${team.id} ${c.id} ${word?.on} ${word?.trouble}`;
        // One that was refused is not sent over and over.
        if (!word || c.id === saying.current || Date.now() - (tried.current.get(what) ?? 0) < 60_000) continue;
        tried.current.set(what, Date.now());
        const told = await team.tellCover(c, word).then(() => true, () => false); // else the next time something changes here
        if (told && !word.on) mini.ui.toast(`${c.by} sees that your cover stopped`);
      }
    })().catch(() => undefined);
    return () => { live = false; };
  }, [team?.id, team?.phase, team?.offline, team?.canWrite, covers, routines]);
}

/** Who runs it now: the line teammates read, whoever they are. */
export function RunsNow({ r, c }: { r: Pick<TeamRunner, "by" | "when">; c?: Cover }) {
  const runs = <><bdi>{r.by}</bdi> runs this {inside(r.when)}.</>;
  if (!c) return runs;
  const who = c.who && (c.who.mine ? "You" : <bdi>{c.who.by}</bdi>), verb = c.who?.mine ? "run" : "runs";
  if (who && c.skips) return <>{who} {verb} this {inside(r.when)} {untilDay(c)}, for <bdi>{r.by}</bdi>.{!c.who?.mine && troubleWords(c) && ` ${troubleWords(c)}`}</>;
  if (who) return <>{runs} {who} {c.who?.mine ? "cover" : "covers"} {untilDay(c)}. Both run it until <bdi>{r.by}</bdi> skips theirs.</>;
  return <>{c.skips ? <>Nobody runs this now. <bdi>{r.by}</bdi> ran it {inside(r.when)}, and asks</> : <>{runs} They ask</>} for cover {untilDay(c)}.</>;
}

type Asked = { kind: "ask"; item: TeamRecipe; when: string } | { kind: "offer"; item: TeamRecipe; to: string; name: string } | { kind: "stop"; item: TeamRecipe; cover: Cover };
type Row = { key: string; say: ComponentChildren; acts: ComponentChildren };

/**
 * The lines about cover, with their buttons and dialogs. `onYes`: look over what would run here, and say yes to it there.
 * `what`: under Routines a line has to name the recipe.
 */
export function useCovering({ team, recipes, routines, onChanged, onYes }: { team: Team; recipes: readonly Recipe[]; /** Null until they are read. */ routines: readonly RoutineRow[] | null; onChanged: () => unknown; onYes?: (copy: Recipe, c: Cover) => void }) {
  const [asked, setAsked] = useState<(Asked & { team: string }) | null>(null);
  const { busy, trying, error } = useTrying();
  const can = team.canWrite && team.linked && routines !== null;
  const rows = routines ?? [];
  const press = (label: string, go: () => void, o: { quiet?: boolean; of?: string } = {}) =>
    <Button size="sm" kind={o.quiet ? "ghost" : undefined} label={o.of && `${label}: ${o.of}`} disabled={busy || team.offline} onClick={go}>{label}</Button>;
  const open = (a: Asked) => setAsked({ ...a, team: team.id });
  const off = (r: Routine) => api.saveRoutine({ ...r, enabled: false, updatedAt: Date.now() });
  const title = (item: TeamRecipe) => `“${item.opened.recipe.title}”`;

  /** Skip this person's own runs, or take them up again, and tell the team; back as it was when the team can't be told. */
  const own = (item: TeamRecipe, until: number | undefined, tell: () => Promise<void>, said: string) => trying(async () => {
    const r = coverable(item, recipes, team.links, rows)?.routine;
    if (r) await api.skipRuns(r.id, until);
    try { await tell(); } catch (e) { if (r) await api.skipRuns(r.id, r.skipUntil).catch(() => undefined); throw e; } finally { void onChanged(); }
    mini.ui.toast(said);
  });

  /** What this person's own cover comes to: their runs that go on beside somebody's, or that nobody does. */
  const mine = (item: TeamRecipe, what = "this", of?: string): Row | null => {
    const c = team.covers.find((x) => x.mine && x.item === item.key);
    if (!c || !routines) return null;
    const r = coverable(item, recipes, team.links, rows)?.routine, skipped = r ? (r.skipUntil ?? 0) >= c.until : c.skips, by = c.who && <bdi>{c.who.by}</bdi>;
    const back = () => void own(item, undefined, () => team.stopCover(c), c.who ? `You run ${title(item)} again. ${c.who.by} sees that, and turns theirs off` : `You run ${title(item)} again`);
    const again = can && press("Run mine again", back, { quiet: !!c.who, of });
    const trouble = troubleWords(c) || (quiet(c) && c.word ? `No word of it has come since ${atWords(c.word.heard)}, so nobody can tell whether it still runs.` : "");
    if (by && skipped && trouble) return { key: c.id, say: <>{by} covers for you {what !== "this" && `with ${what} `}{untilDay(c)}. {trouble}</>, acts: r ? can && press("Run mine again", back, { of }) : null };
    if (by && skipped) return { key: c.id, say: <>{by} covers for you {what !== "this" && `with ${what} `}{untilDay(c)}. Yours goes on by itself that day.</>, acts: r ? again : null };
    if (by) return { key: c.id, say: <>{by} covers for you {what !== "this" && `with ${what} `}{untilDay(c)}. {r?.held ? "All your routines are paused now. Once they are back on yours runs too, until you skip it." : `Yours still runs too, so it runs twice until you skip it${r ? "" : " on the computer it is on"}.`}</>,
      acts: can && r && press(`Skip mine ${untilDay(c)}`, () => void own(item, Math.max(c.until, r.skipUntil ?? 0), () => team.skipsOwn(c), `Skipping your runs of ${title(item)} ${untilDay(c)}`), { of }) };
    const s = c.stopped, over = s && <><bdi>{s.by}</bdi>’s cover {s.at === undefined ? "had stopped by" : "stopped"} {atWords(s.at ?? s.heard)}{s.trouble === "fails" && ", after a run that did not go as it should"}. </>;
    if (skipped && over) return { key: c.id, say: <>{over}Your own runs of {what} are skipped {untilDay(c)}, so nobody runs it now. The team still sees that you ask for cover.</>, acts: r ? again : null };
    if (skipped) return { key: c.id, say: <>Nobody covers for you now, and your own runs of {what} are skipped {untilDay(c)}.</>, acts: r ? again : null };
    return { key: c.id, say: <>{over}{over ? "You still ask" : "You asked"} for cover {untilDay(c)}. {r?.held ? "All your routines are paused now, so yours does not run either." : "Yours goes on until somebody says yes and you skip it."}</>, acts: can && press("Stop asking", () => void trying(() => team.stopCover(c)), { quiet: true, of }) };
  };

  /** Their routine went off, which the team was told, and is on again while nobody else covers. */
  const again = (r: Routine, of?: string) => { const c = team.covers.find((x) => x.id === r.cover?.ask && !x.who && x.stopped?.mine); return can && c && press("Cover again", () => void trying(() => team.coverFor(c)), { of }); };
  /** What still runs here for somebody who is back, or for whom somebody else covers. */
  const leftOn = (item: TeamRecipe, what = "this", of?: string): Row[] => rows.filter((r) => r.cover?.item === item.key && coveringWith([r], r.cover.ask) && !team.covers.some((c) => c.who?.mine && c.id === r.cover?.ask)).map((r) => ({
    key: r.id, say: <>You no longer cover for <bdi>{r.cover?.name}</bdi>, but your routine still runs {what} until {dayWords(r.cover?.day ?? "")}.{again(r) && " Cover again, and the team sees whether it runs."}</>,
    acts: <>{again(r, of)}<Button size="sm" kind={again(r) ? "ghost" : undefined} label={of && `Turn mine off: ${of}`} disabled={busy} onClick={() => void trying(async () => { await off(r); void onChanged(); })}>Turn mine off</Button></>,
  }));

  /** The yes that this person gave, when nothing here does it. */
  const unkept = (c: Cover): boolean => !!c.who?.mine && routines !== null && !coveringWith(rows, c.id);
  const notHere = (c: Cover, what = "this") => <>The team sees that you cover for <bdi>{c.by}</bdi> {untilDay(c)}, but no routine on this computer runs {what}.</>;
  /** It is on, and waits with everything else here (../pauseAll.ts). */
  const waits = (c: Cover): boolean => !!c.who?.mine && !!coveringWith(rows, c.id)?.held;
  const stop = (item: TeamRecipe, c: Cover, of?: string) => can && press("Stop covering…", () => open({ kind: "stop", item, cover: c }), { quiet: true, of });

  return {
    error, mine, leftOn,
    /** Beside a teammate's line. */
    beside: (item: TeamRecipe, r: TeamRunner): { say?: ComponentChildren; acts: ComponentChildren } => {
      const c = coverOf(team, item.key, r.person);
      if (c?.who?.mine) return { say: unkept(c) ? notHere(c) : waits(c) && "All your routines are paused now, so it does not run.", acts: stop(item, c) };
      if (!can || c?.who) return { acts: null };
      if (c) {
        const is = standing(item, recipes, team.links), copy = is.is === "other" ? undefined : is.recipe;
        const differs = is.is === "added" && (is.newer ? "You would run your copy, which is not the newest version." : is.edited && "You would run your copy, with changes of your own.");
        return copy ? { say: differs, acts: onYes && press("Say yes…", () => onYes(copy, c)) } : { say: "To say yes, first add it to your recipes.", acts: null };
      }
      const offer = team.offers.find((o) => o.mine && o.item === item.key && o.to === r.person);
      return offer ? { say: <>You offered to cover for <bdi>{r.by}</bdi>.</>, acts: press("Take it back", () => void trying(() => team.stopOffering(offer)), { quiet: true }) }
        : { acts: press("Offer to cover…", () => open({ kind: "offer", item, to: r.person, name: r.by }), { quiet: true }) };
    },
    /** Beside this person's own line, once the team can see it. */
    ask: (item: TeamRecipe, when: string) => can && !team.covers.some((c) => c.mine && c.item === item.key) && coverable(item, recipes, team.links, rows) && press("Ask for cover…", () => open({ kind: "ask", item, when })),
    offers: (item: TeamRecipe): string[] => (team.covers.some((c) => c.mine && c.item === item.key) ? [] : team.offers.filter((o) => o.item === item.key && team.runners.some((r) => r.mine && r.item === o.item && r.person === o.to)).map((o) => o.by)),
    /** Under Routines: only what is not as both agreed, on the computer it is about. */
    wrong: (item: TeamRecipe): Row[] => {
      const name = item.opened.recipe.title, c = team.covers.find((x) => x.mine && x.item === item.key), r = c && coverable(item, recipes, team.links, rows)?.routine, row = r && (c.who ? (r.skipUntil ?? 0) < c.until || atRisk(c) : (r.skipUntil ?? 0) >= c.until) ? mine(item, title(item), name) : null;
      return [...(row ? [row] : []), ...leftOn(item, title(item), name), ...team.covers.filter((x) => x.item === item.key && waits(x)).map((x) => ({ key: x.id, say: <>You cover for <bdi>{x.by}</bdi> with {title(item)} {untilDay(x)}. It does not run while all your routines are paused.</>, acts: stop(item, x, name) })),
        ...team.covers.filter((x) => x.item === item.key && unkept(x) && rows.some((y) => y.cover?.ask === x.id)).map((x) => ({ key: x.id, say: notHere(x, title(item)), acts: stop(item, x, name) }))];
    },
    dialog: asked?.team === team.id && (asked.kind === "ask" ? <AskCover team={team} item={asked.item} when={asked.when} mine={coverable(asked.item, recipes, team.links, rows)} onDone={() => setAsked(null)} />
      : asked.kind === "offer" ? <OfferCover team={team} item={asked.item} to={asked.to} name={asked.name} onDone={() => setAsked(null)} />
      : <StopCovering team={team} cover={team.covers.find((c) => c.id === asked.cover.id) ?? asked.cover} title={title(asked.item)} onDone={() => setAsked(null)}
          stop={async (c) => { await team.tellCover(c, { on: false, at: Date.now() }); const r = coveringWith(rows, c.id); if (r) await off(r); void onChanged(); }} />),
  };
}

const Sees = ({ children }: { children: ComponentChildren }) => (
  <section class="rc-group" aria-label="What teammates see"><div class="lbl rf-lbl">What teammates see</div><div class="rv-text">{children}</div></section>
);
/** Why the buttons rest. */
export const Offline = ({ team }: { team: Team }) => (team.offline ? <div class="rf-note quiet" role="status"><Icon name="cloudoff" size={14} /><span>You are offline. Cover needs a connection, so that you both see the same.</span></div> : null);

/** Until when, and just what goes. */
function AskCover({ team, item, when, mine, onDone }: { team: Team; item: TeamRecipe; when: string; mine: ReturnType<typeof coverable<RoutineRow>>; onDone: () => void }) {
  const clock = useMemo<Clock>(() => ({ zone: deviceZone(), tz: deviceTzOffset() }), []);
  const [now] = useState(() => Date.now());
  const [day, setDay] = useState(() => dayField(clock, now, 7));
  const { busy, trying, error } = useTrying();
  const until = dateUntil(clock, now, day), next = mine ? runAt(mine.routine, now, now) : undefined;
  const problem = typeof until === "string" ? until : next !== undefined && next >= until ? "No run is due before that day. Choose a later one." : undefined;
  const ask = () => trying(async () => {
    if (!mine || typeof until !== "number") throw new Error("No routine on this computer runs this any more, so there is nothing to cover.");
    await team.askCover(item, mine.times, { until, day });
    mini.ui.toast(`Asked ${team.name} for cover ${untilDay({ day })}`);
    onDone();
  });
  const cancel = () => { if (!busy) onDone(); };
  return (
    <Dialog title={`Ask ${team.name} for cover`} label="Ask for cover" width={440} onClose={cancel}
      sub="A teammate runs this while you are away, on their own Mini, with their own answers and permissions. Yours goes on until one says yes and you skip it here."
      footer={<><Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" icon="users" onClick={() => void ask()} disabled={busy || team.offline || !!problem}>{busy ? "Asking…" : "Ask for cover"}</Button></>}>
      <div class="rf">
        <DateField label="You run it again from" value={day} onInput={setDay} min={dayField(clock, now, 1)} max={dayField(clock, now, SKIP_MAX_DAYS)} error={problem} />
        {!problem && <Sees><bdi>{team.me}</bdi> runs this {inside(when)}. They ask for cover {untilDay({ day })}.</Sees>}
        <Offline team={team} />
        {error}
      </div>
    </Dialog>
  );
}

function OfferCover({ team, item, to, name, onDone }: { team: Team; item: TeamRecipe; to: string; name: string; onDone: () => void }) {
  const { busy, trying, error } = useTrying();
  const offer = () => trying(async () => {
    await team.offerCover(item, to);
    mini.ui.toast(`Offered to cover for ${name}`);
    onDone();
  });
  const cancel = () => { if (!busy) onDone(); };
  return (
    <Dialog title={`Offer to cover for ${name}`} label="Offer to cover" width={440} onClose={cancel}
      sub={`Nothing is turned on yet. When ${name} asks for cover until a day, you look over what would run and say yes to it.`}
      footer={<><Button onClick={cancel} disabled={busy}>Cancel</Button><Button kind="primary" icon="users" onClick={() => void offer()} disabled={busy || team.offline}>{busy ? "Offering…" : "Offer to cover"}</Button></>}>
      <div class="rf">
        <Sees><bdi>{team.me}</bdi> offers to cover for <bdi>{name}</bdi>.</Sees>
        <Offline team={team} />
        {error}
      </div>
    </Dialog>
  );
}

function StopCovering({ team, cover: c, title, stop, onDone }: { team: Team; cover: Cover; title: string; stop: (c: Cover) => Promise<void>; onDone: () => void }) {
  const { busy, trying, error } = useTrying();
  const go = () => trying(async () => { await stop(c); mini.ui.toast(`You no longer cover for ${c.by}`); onDone(); });
  const cancel = () => { if (!busy) onDone(); };
  return (
    <Dialog title={`Stop covering for ${c.by}?`} label="Stop covering" width={420} onClose={cancel}
      sub={`${c.by} sees that you stopped, and when. ${c.skips ? `${c.by} skips their own runs of ${title} ${untilDay(c)}. Nobody runs it then, unless another teammate says yes or ${c.by} takes it up again.` : `Your routine for ${title} is turned off. ${c.by}’s own goes on.`}`}
      footer={<><Button onClick={cancel} disabled={busy}>Keep covering</Button><Button kind="danger" onClick={() => void go()} disabled={busy || team.offline}>{busy ? "Stopping…" : "Stop covering"}</Button></>}>
      <Offline team={team} />
      {error}
    </Dialog>
  );
}
