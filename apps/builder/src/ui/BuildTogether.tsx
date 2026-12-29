// One app that several people build (docs/design/builder-team-apps.md, "Building it together"): the line over the app that says what the
// others added and what they make now, the look at it before anything of this person's changes, and who builds it.
import { mini } from "@mini/sdk";
import { Avatar, Banner, Button, Dialog, EmptyPanel, Icon, IconButton, LinkButton, Segmented } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { BuildChange, BuildVersion } from "../core/teamBuild";
import type { TeamApp } from "../core/teamApps";
import { fitsBoth, placeOf, type Side } from "../core/teamMerge";
import { quoted } from "../core/teamOwn";
import { asksMore } from "../core/teamSuggest";
import { names } from "../core/teamAsks";
import { type Open, TeamPreview } from "./TeamPreview";
import type { Look, Looked, TeamBuildUi } from "./useTeamBuild";
import { agoInside } from "./when";
import "./BuildTogether.css";

const wrong = (e: unknown) => (e instanceof Error ? e.message : "That didn't work. Try again in a moment.");
const each = <T,>(list: readonly T[], of: (x: T) => string) => [...new Set(list.map(of))];
const LATE = "Someone added something first. Bring that in, then add this.";

/** What the bar says: what the others added comes first, since nothing can be added until that is here too. */
export function buildLine({ standing: s, changes, here, build }: Pick<TeamBuildUi, "standing" | "changes" | "here" | "build">): { text: string; see?: Look; bring?: string } {
  if (!s || !build) return { text: "Getting what your team has…" };
  if (build.offline()) return { text: "You are offline. Your team sees what you make once you are back." };
  const [first] = s.behind;
  if (first) {
    const others = s.behind.filter((v) => !v.mine);
    if (!others.length) return { text: `You added ${quoted(first.note)}, and went back to before it.`, see: { kind: "version" }, bring: "Bring it back" };
    return { text: s.behind.length === 1 ? `${first.by} added ${quoted(first.note)}.` : `${names(each(others, (v) => v.by))} added ${s.behind.length} changes.`, see: { kind: "version" }, bring: s.behind.length === 1 ? "Bring it in" : "Bring them in" };
  }
  const [theirs] = changes;
  if (theirs) return { text: `${theirs.by} made ${quoted(theirs.note)}. It isn't in the app yet.`, see: { kind: "change", owner: theirs.owner } };
  const making = here.find((p) => p.doing);
  if (making) return { text: `${making.by} is making ${quoted(making.doing ?? "")}.` };
  if (s.changed) return { text: s.note.length > 60 ? "Your changes are only in yours. The others can look at them." : `${s.note ? quoted(s.note) : "Your change"} is only in yours. The others can look at it.` };
  return { text: here.length ? `You have the newest version. ${names(each(here, (p) => p.by))} ${here.length === 1 ? "is" : "are"} here too.` : "You have the newest version." };
}

export interface BuildBarProps { ui: TeamBuildUi; /** A change to the app is being made. */ busy: boolean; /** The chat asks about the same now, with the same buttons. */ asked?: boolean; onPeople: () => void; onEnd: () => void }
export function BuildBar({ ui, busy, asked = false, onPeople, onEnd }: BuildBarProps) {
  const [doing, setDoing] = useState(false), [problem, setProblem] = useState<string>();
  const { standing: s, build } = ui, line = buildLine(ui), can = Boolean(build?.canWrite()), away = Boolean(build?.offline());
  useEffect(() => { setProblem(undefined); }, [line.text]);
  if (ui.ended) return <div class="bd-mates" role="status"><Icon name="users" size={16} /><p>This app isn't built together any more. You keep yours as it is.</p><Button size="sm" onClick={onEnd}>OK</Button></div>;
  if (ui.failed) return <div class="bd-mates" role="status"><Icon name="users" size={16} /><p>{ui.failed}</p><Button size="sm" onClick={ui.retry}>Try again</Button></div>;
  const run = async (work: () => Promise<unknown>) => { setDoing(true); setProblem(undefined); try { await work(); } catch (e) { setProblem(wrong(e)); } setDoing(false); };
  const off = busy || doing || away;
  return (
    <section class="bd-mates" aria-label="Building it together" {...(s?.behind.length ? { "data-new": "" } : {})}>
      <IconButton icon="users" size={16} label="Who builds this app" onClick={onPeople} />
      <p role="status" class={line.see || problem ? "" : "muted"}>{problem ?? ui.unseen ?? line.text}</p>
      {line.see && !asked && <Button size="sm" {...(line.bring ? { kind: "ghost" as const } : {})} disabled={busy || doing} onClick={() => ui.onLook(line.see ?? null)}>See it</Button>}
      {line.bring && !asked && <Button size="sm" kind="primary" disabled={off} title="Puts it into your app. What you changed stays, and Undo goes back." onClick={() => void run(ui.bringIn)}>{line.bring}</Button>}
      {s?.changed && !line.bring && can && <Button size="sm" kind="primary" disabled={off} title={`Everyone who builds this app gets it: ${s.note || "your change"}`} onClick={() => void run(async () => { if ((await ui.add()) === "late") throw new Error(LATE); })}>Add mine to the app</Button>}
      {build && !can && !away && <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton>}
    </section>
  );
}

type Shown = "theirs" | "mine" | "both";
export interface BuildLookProps {
  ui: TeamBuildUi;
  look: Look;
  /** The app as the team's list has it, for its name and its picture. */
  card: Pick<TeamApp, "key" | "name" | "mark">;
  theme: "light" | "dark";
  onBack: () => void;
}
/** What someone added or made, in the app itself, before anything of this person's own changes. */
export function BuildLook({ ui, look, card, theme, onBack }: BuildLookProps) {
  const [got, setGot] = useState<Looked>(), [error, setError] = useState<string>(), [said, setSaid] = useState<string>();
  const [sides, setSides] = useState<(Side | undefined)[]>([]), [shown, setShown] = useState<Shown>("theirs"), [busy, setBusy] = useState(false);
  const alive = useRef(true), title = useRef<HTMLHeadingElement>(null);
  const load = async () => {
    setError(undefined); setSaid(undefined);
    try {
      const l = await ui.read(look);
      if (!alive.current) return;
      setGot(l); setSides(l.met?.places.map((p) => (fitsBoth(p) ? "both" : undefined)) ?? []); setShown(l.met && !l.met.places.length && "has" in l.of ? "both" : "theirs");
    } catch (e) { if (alive.current) setError(wrong(e)); }
  };
  useEffect(() => { alive.current = true; void load(); title.current?.focus({ preventScroll: true }); return () => { alive.current = false; }; }, []);
  const build = ui.build, newest = build?.versions()[0], of = got?.of, version = of && "has" in of ? of : undefined, change = of && !version ? of as BuildChange : undefined;
  const by = of?.by ?? "", theirs = of?.mine ? "The one you added" : by, places = got?.met?.places ?? [];
  // What is looked at can go on meanwhile: someone adds another one, or whoever made it changes it.
  const now = !of ? undefined : version ? newest : build?.changes().find((c) => c.owner === of.owner), stale = Boolean(of && now?.version !== of.version);
  const chosen = sides.every((s) => s !== undefined), full = useMemo(() => sides.map((s) => s ?? "theirs"), [sides]);
  const both = useMemo(() => got?.met?.put(full), [got, full]);
  const labels = useMemo(() => {
    const found = places.map((p) => placeOf(got?.base ?? "", p)), word = { words: "The words here", look: "How it looks", works: "How it works", all: "The whole app" };
    return found.map((f, i) => { const same = found.filter((x) => x.about === f.about), n = found.slice(0, i + 1).filter((x) => x.about === f.about).length; return { ...f, title: `${word[f.about]}${same.length > 1 ? `, ${n} of ${same.length}` : ""}` }; });
  }, [got]);
  const page = got && (shown === "mine" ? got.mine : shown === "both" && both ? both : got.page), open = useMemo<Open | null>(() => (got && page ? { app: { key: card.key, name: card.name, about: "", by, mine: false, at: got.of.at, number: got.of.n, version: `${shown} ${got.of.version} ${full.join()}`, question: "" }, page } : null), [got, page]);
  const beside = got && (shown === "theirs" ? { html: got.base, name: "the one it was made from" } : shown === "mine" ? { html: got.page.html, name: of?.mine ? "the one you added" : `${by}'s` } : { html: got.mine.html, name: "yours" });
  const compare = open && beside && beside.html !== open.page.html ? { open: { app: { ...open.app, version: `beside ${shown} ${got?.of.version}` }, page: { ...open.page, html: beside.html } }, name: beside.name } : undefined;
  const more = got ? asksMore(got.page, got.mine) : "", away = Boolean(build?.offline());
  const run = async (work: () => Promise<unknown>) => { setBusy(true); setSaid(undefined); try { await work(); } catch (e) { if (alive.current) setSaid(wrong(e)); } if (alive.current) setBusy(false); };
  const canAdd = Boolean(change && newest?.n === change.n && build?.canWrite()), ready = Boolean(got && !stale && !busy && !away && chosen && (!got.met || both));
  const take = () => { if (got) void run(() => ui.take(got, full)); };
  return (
    <main class="bd-team bd-theirs" aria-labelledby="bd-theirs-h">
      <header class="bd-team-head">
        <Button kind="ghost" size="sm" label="Back to your app" onClick={onBack}><Icon name="left" size={14} /><span class="bd-team-back">Your app</span></Button>
        <div class="bd-team-id">
          <h1 id="bd-theirs-h" ref={title} tabIndex={-1} class="ell">{of ? `${of.mine ? "You" : of.by} ${version ? "added" : "made"} ${quoted(of.note, 60)}` : card.name}</h1>
          {of && <p class="muted small ell">{version ? "In the app that you all have" : "Not in the app yet"}, {agoInside(of.at)}</p>}
        </div>
        {got && (got.met || got.mine.html !== got.page.html) && (
          <Segmented<Shown> label="Which one to try" kind="choice" value={shown} onChange={setShown}
            items={[{ value: "theirs", label: theirs }, { value: "mine", label: "Yours" }, ...(got.met ? [{ value: "both" as const, label: "Together" }] : [])]} />
        )}
        {change && <Button size="sm" {...(canAdd ? {} : { kind: "primary" as const })} disabled={!ready} title="Only your app changes. Undo goes back." onClick={take}>Put it in mine</Button>}
        {canAdd && change && <Button size="sm" kind="primary" disabled={stale || busy || away} title={`Everyone who builds this app gets what ${by} made`} onClick={() => void run(async () => { if ((await ui.addTheirs(change)) === "late") throw new Error(LATE); })}>Add it to the app</Button>}
        {version && <Button size="sm" kind="primary" disabled={!ready} title="Only your app changes. Undo goes back." onClick={take}>{version.mine ? "Bring it back" : "Bring it in"}</Button>}
      </header>
      {said && <Banner tone="warn" role="alert" title={said} onDismiss={() => setSaid(undefined)} />}
      {!said && stale && (now ? <Banner tone="info" role="status" title={version ? `${now.mine ? "You" : now.by} added ${quoted(now.note)} just now.` : `${now.by} went on with it.`} action={<Button size="sm" onClick={() => void load()}>Show it</Button>} />
        : <Banner tone="info" role="status" title={newest && change && [newest.version, ...newest.has].includes(change.version) ? "It is in the app now." : `${by} took it back.`} action={<Button size="sm" onClick={onBack}>Go to your app</Button>} />)}
      <div class="bd-team-work">
        <section class="bd-team-try" aria-label="Try it">
          {open ? <TeamPreview key={open.app.version} open={open} theme={theme} pointing={false} part={null} {...(compare ? { compare } : {})} onPointed={() => {}} onPointOff={() => {}} />
            : error ? <EmptyPanel kind="error" title="This can't be shown" body={error} action={{ label: "Try again", onClick: () => void load() }} /> : <EmptyPanel kind="loading" title="Getting it" />}
        </section>
        {got && of && (
          <aside class="bd-team-side" aria-label="What it does to yours">
            <div class="bd-theirs-list">
              {of.note.length > 60 && <p class="bd-team-question"><b>{of.mine ? "You" : by} asked for</b> {of.note}</p>}
              {version && "left" in version && version.left && <p class="muted small">{by} kept their own where two of you had changed the same.</p>}
              {ui.standing && version && ui.standing.behind.length > 1 && <Before list={ui.standing.behind.slice(1)} />}
              {places.length > 0 ? (
                <>
                  <p>You and {of.mine ? "the one you added" : by} changed the same {places.length === 1 ? "part" : `${places.length} parts`}. Choose what goes into yours. Everything else that either of you changed stays.</p>
                  {labels.map((l, i) => (
                    <div key={l.title} class="bd-theirs-place">
                      <b id={`bd-place-${i}`}>{l.title}</b>
                      {(l.mine || l.theirs) && <p class="muted small">Yours: {l.mine || "taken out"}<br />{of.mine ? "Added" : by}: {l.theirs || "taken out"}</p>}
                      <Segmented<Side | "none"> label={l.title} kind="choice" value={sides[i] ?? "none"} onChange={(v) => { if (v !== "none") { setSides((s) => s.map((x, j) => (j === i ? v : x))); setShown("both"); } }}
                        items={[{ value: "mine", label: "Yours" }, { value: "theirs", label: of.mine ? "Added" : by }, ...(places[i] && fitsBoth(places[i]) ? [{ value: "both" as const, label: "Both" }] : [])]} />
                    </div>
                  ))}
                  {!chosen ? <p class="muted small" role="status">{sides.filter((s) => !s).length === 1 ? "1 part is" : `${sides.filter((s) => !s).length} parts are`} still to choose.</p>
                    : !both ? <p class="bd-theirs-warn small" role="alert">These don't work together. Choose the others.</p>
                      : <p class="muted small">Try it together before you use it. Undo brings yours back whole.</p>}
                </>
              ) : got.met && !both ? <p class="bd-theirs-warn small" role="alert">Yours and this one don't work together.</p>
                : got.met ? <p>You changed other parts than {of.mine ? "that" : by}, so both fit. Together shows {change ? "what you get when you put it in yours" : "what you get"}.</p>
                  : <p>{version ? "You changed nothing of your own since, so yours becomes this one." : canAdd ? "Add it to the app for everyone, or put it in yours first and go on from there." : "Put it in yours to go on from there."}</p>}
              {change && newest && newest.n !== change.n && <p class="muted small">{by} made it before {newest.mine ? "your" : `${newest.by}'s`} {quoted(newest.note)} was added, so {by} brings that in before adding this.</p>}
              {more && <p class="muted small">New in this one, it asks to: {more}</p>}
            </div>
          </aside>
        )}
      </div>
    </main>
  );
}
const Before = ({ list }: { list: readonly BuildVersion[] }) => <ul class="bd-theirs-before muted small">{list.slice(0, 6).map((v) => <li key={v.version + v.n}>{v.mine ? "You" : v.by} also added {quoted(v.note)}</li>)}</ul>;

export interface BuildPeopleProps {
  ui: TeamBuildUi;
  name: string;
  /** The person shows the app to the team: they can stop it for everyone. */
  maker: boolean;
  busy: boolean;
  onClose: () => void;
}
/** Who builds it, what waits and what was added. */
export function BuildPeople({ ui, name, maker, busy, onClose }: BuildPeopleProps) {
  const [stopping, setStopping] = useState(false), [doing, setDoing] = useState(false), [error, setError] = useState<string>();
  const { build, here, changes, standing: s } = ui, versions = build?.versions() ?? [];
  const seen = each(here, (p) => p.id).flatMap((id) => here.find((p) => p.id === id) ?? []);
  if (stopping) {
    const stop = async () => { setDoing(true); setError(undefined); try { await ui.stop(); onClose(); } catch (e) { setError(wrong(e)); setDoing(false); } };
    return (
      <Dialog title={maker ? "Stop building it together?" : `Stop building ${name} with the others?`} alert width={420} onClose={() => setStopping(false)}
        sub={maker ? "Everyone keeps the app that they have now, as their own. What was made and not added is seen by nobody else any more." : "You keep the app that you have now, as your own. What you made and didn't add is seen by nobody else any more."}
        footer={<><Button onClick={() => setStopping(false)}>Go on together</Button><Button kind="danger" disabled={doing || busy} onClick={() => void stop()}>{maker ? "Stop for everyone" : "Stop"}</Button></>}>
        <div class="bd-team-dialog">{error && <Banner tone="warn" role="alert" title={error} />}</div>
      </Dialog>
    );
  }
  return (
    <Dialog title={`${name}, built together`} width={480} onClose={onClose} sub="Each of you has the whole app. What someone makes shows here at once, and is in the app once one of you adds it."
      footer={<><Button kind="ghost" onClick={() => setStopping(true)}>Stop building it together…</Button><Button onClick={onClose}>Close</Button></>}>
      <div class="bd-team-dialog">
        <section aria-labelledby="bd-mates-here">
          <h3 id="bd-mates-here" class="lbl">Here now</h3>
          {seen.length ? <ul class="bd-mates-list">{seen.map((p) => <li key={p.id}><Avatar name={p.by} size={24} /><span>{p.by}{p.doing && <span class="muted small">Making {quoted(p.doing)}</span>}</span></li>)}</ul>
            : <p class="muted">Nobody else has it open. They find “Build it with {maker ? "you" : "the maker"}” on the app, on Builder's first screen.</p>}
        </section>
        {(changes.length > 0 || s?.changed) && (
          <section aria-labelledby="bd-mates-new">
            <h3 id="bd-mates-new" class="lbl">Not in the app yet</h3>
            <ul class="bd-mates-list">
              {s?.changed && <li><span>You made {quoted(s.note)}</span></li>}
              {changes.map((c) => <li key={c.owner}><span>{c.by} made {quoted(c.note)}<span class="muted small">{agoInside(c.at)}</span></span><Button size="sm" disabled={busy} label={`See what ${c.by} made`} onClick={() => { onClose(); ui.onLook({ kind: "change", owner: c.owner }); }}>See it</Button></li>)}
            </ul>
          </section>
        )}
        {versions.length > 0 && (
          <section aria-labelledby="bd-mates-had">
            <h3 id="bd-mates-had" class="lbl">Added</h3>
            <ul class="bd-mates-list">{versions.map((v) => <li key={v.n}><span>{addedLine(v)}<span class="muted small">{agoInside(v.at)}{v.left ? ", with their own where two changed the same" : ""}</span></span></li>)}</ul>
          </section>
        )}
      </div>
    </Dialog>
  );
}
/** Who put a version there, and whose it is. */
export const addedLine = (v: BuildVersion): string => (v.n === 1 ? `${v.by} started it` : v.of ? `${v.by} added what ${v.of} made: ${quoted(v.note)}` : `${v.by} added ${quoted(v.note)}`);
