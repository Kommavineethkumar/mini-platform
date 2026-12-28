// A teammate's app that is still being made (docs/design/builder-team-apps.md): try it on one side, say what you think on the other.
// It runs in the same sealed frame as every preview, with no network, no model and nothing of this person's: what is typed in it
// stays in the frame and is gone with it.
import { mini } from "@mini/sdk";
import { Banner, Button, EmptyPanel, Icon, Segmented, LinkButton, TextArea } from "@mini/kit";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { faceFrom } from "../core/appIcon";
import type { TeamApp, TeamApps, TeamComment, TeamPage, TeamPart } from "../core/teamApps";
import { spotsOf } from "../core/teamSpots";
import { canReword, readWords } from "../core/teamWords";
import type { Together } from "../core/teamMerge";
import type { TeamBase } from "../core/teamBase";
import { asksMore } from "../core/teamSuggest";
import { FaceTile } from "./AppFace";
import { StopShowing } from "./StopShowing";
import { TeamAnswers, TeamComments, TeamPicked, unsent } from "./TeamComments";
import { TeamGone } from "./TeamGone";
import { TeamSuggested } from "./TeamSuggested";
import { useTogether } from "./TeamTogether";
import { type Open, TeamPreview } from "./TeamPreview";
import { Composer } from "./TeamComposer";
import { agoInside } from "./when";
import "./TeamApps.css";

export interface OwnVersion { version: string; page: TeamPage; both?: Together }
export interface TeamAppViewProps {
  team: TeamApps;
  /** The app to show, by its key. */
  appKey: string;
  theme: "light" | "dark";
  /** Where the way back goes, in a word. */
  back: string;
  onBack: () => void;
  /** Makes an app of the person's own from this page. */
  onCopy: (app: TeamApp, page: TeamPage) => Promise<void>;
  /** Carries on with this app in its maker's place, as an app of the person's own that starts from this page. */
  onCarry: (app: TeamApp, page: TeamPage) => Promise<void>;
  /** Opens the person's own of an app that its maker builds together with the team, or makes it. */
  onBuild?: (app: TeamApp) => Promise<void>;
  /** Does what a comment asks for: opens the person's own copy of this app, or makes one from this page, with the comment in the box. */
  onDo: (app: TeamApp, page: TeamPage, c: TeamComment) => Promise<void>;
  /** Shows another of the team's apps, by its key. */
  onOpen: (key: string) => void;
  /** The version that the person's own app is at and its page, by its key here; null when that app is not on this device. For a page that a teammate
   *  made from version `since` of it, also the two together. */
  own: (key: string, theirs?: { since: string; page: TeamPage }) => Promise<OwnVersion | null>;
  /** The person came here from their own copy of this app: the version of it that the copy has everything of. */
  copy?: TeamBase;
  /** Puts a suggested version into the person's own app, or this one into their copy, and opens that; `both`: with what the person changed. */
  onUse: (from: TeamApp, page: TeamPage, both: boolean) => Promise<void>;
  /** The maker came here from their own app: goes back to it with this comment in the box, as a change to ask for. */
  onChange?: (c: TeamComment) => void;
  /** The maker puts the words that a comment suggests into their own app; and the comments whose words it has. */
  onWords?: (c: TeamComment) => Promise<void>;
  worded?: ReadonlySet<string>;
  /** Takes the person's own app away from the team, where the app itself is not on this device: from there its own window does that. */
  onStop?: (app: TeamApp) => Promise<void>;
  /** The person came here to try it together with others. */
  together?: boolean;
}

/** Re-rendered by its owner whenever the team's apps or comments change. */
export function TeamAppView({ team, appKey, theme, back, onBack, onCopy, onCarry, onBuild, onDo, onOpen, own, copy, onUse, onChange, onWords, worded, onStop, together: at = false }: TeamAppViewProps) {
  const now = team.list().find((a) => a.key === appKey);
  const [open, setOpen] = useState<Open | null>(null);
  const [error, setError] = useState<string>();
  const [text, setText] = useState("");
  const [part, setPart] = useState<TeamPart | null>(null);
  const [pointing, setPointing] = useState(false);
  // The words that the person suggests for the part that they selected, while they write them; and the comment whose words the app shows.
  const [wording, setWording] = useState<string | null>(null), [seeing, setSeeing] = useState<string>();
  useEffect(() => { setWording(null); }, [part]);
  useEffect(() => { if (wording !== null) setSeeing(undefined); }, [wording !== null]);
  const [focus, setFocus] = useState(0);
  const [glow, setGlow] = useState<{ path: string; key: number }>();
  const [lit, setLit] = useState<{ ids: readonly string[]; key: number }>();
  const light = (ids: readonly string[]) => setLit((l) => ({ ids, key: (l?.key ?? 0) + 1 }));
  const [busy, setBusy] = useState<"copy" | "say" | "use" | null>(null);
  const [said, setSaid] = useState<string>(), [stopping, setStopping] = useState(false);
  // The comment that the person just took back, and the way to put it back.
  const [gone, setGone] = useState<{ c: TeamComment; back: () => Promise<void> }>();
  // The version that was on screen before this one, for someone who had it open when the maker showed another.
  const [earlier, setEarlier] = useState<Open>();
  const live = useRef(true), asked = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const load = async (app: TeamApp) => {
    const seq = ++asked.current;
    setError(undefined);
    try { const page = await team.page(app); if (live.current && asked.current === seq) { setEarlier(open && open.app.key === app.key && open.app.version !== app.version ? open : undefined); setOpen({ app, page }); setPart(null); setPointing(false); } }
    catch (e) { if (live.current && asked.current === seq) setError(e instanceof Error ? e.message : "This app could not be opened."); }
  };
  useEffect(() => { if (now) void load(now); }, [appKey, Boolean(now)]);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [appKey]);

  // What only a screen reader needs to be told: the eye sees the comment in the list.
  const [posted, setPosted] = useState("");
  const run = async (kind: "copy" | "say" | "use", work: () => Promise<void>): Promise<boolean> => {
    let went = false;
    setBusy(kind); setSaid(undefined); setPosted("");
    try { await work(); went = true; } catch (e) { if (live.current) setSaid(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); }
    if (live.current) setBusy(null);
    return went;
  };
  const app = now ?? open?.app;
  const canSay = Boolean(now && open) && team.canWrite();
  const answers = app ? team.answers(app.key) : [];
  // The person's own answer counts for the version on screen only: another version asks again.
  const mine = open && answers.find((a) => a.mine && a.version === open.app.version);
  const answer = (good: boolean) => {
    if (!open || !canSay || busy) return;
    const back = mine?.good === good;
    void run("say", async () => { await team.answer(open.app, back ? null : good); if (live.current && !good && !back) setFocus((n) => n + 1); });
  };
  // A suggested version stands beside the app it is for: either can be tried, and that app's maker can use it.
  const of = app?.of, target = of && team.list().find((a) => a.key === of.app), targetKey = target?.key;
  // Every version of the app, a suggested one too, is tried with the same records.
  const tried = useTogether(team, of?.app ?? appKey, at, team.ready() && !team.list().some((a) => a.key === (of?.app ?? appKey)));
  // Where this version can go: into the maker's own app, or into the copy that the person came from. Both start from version `since`.
  const base = target?.mine ? of : !of && !app?.mine ? copy : undefined, since = base?.version, into = base?.app;
  type Side = "theirs" | "other" | "now" | "both";
  const [shown, setShown] = useState<Open | null>(null);
  const [side, setSide] = useState<Side>("theirs");
  const [mineNow, setMineNow] = useState<OwnVersion | null>();
  // The maker asks which of two versions people prefer: the other one, once it is here too.
  const twoOf = now && open && now.version === open.app.version ? now : undefined, second = twoOf?.other, picks = app ? team.picks(app.key) : [];
  const [got, setGot] = useState<Open | null>(null), other = second && got?.app.version === second.version ? got : undefined;
  useEffect(() => {
    if (!twoOf || !second) { setSide((s) => (s === "other" ? "theirs" : s)); return; }
    let gone = false;
    void team.page(twoOf, true).then((page) => { if (!gone) setGot({ app: { ...twoOf, ...second }, page }); }, () => { if (!gone) setSaid(`Version ${second.number} didn't arrive. Open this app again to compare the two.`); });
    return () => { gone = true; };
  }, [appKey, second?.version]);
  const liked = (version: string) => picks.some((p) => p.mine && p.version === version);
  const prefer = (version: string) => { if (twoOf && canSay && !busy) void run("say", () => team.pick(twoOf, liked(version) ? null : version)); };
  useEffect(() => {
    if (!target) { setShown(null); setSide("theirs"); return; }
    let gone = false;
    void team.page(target).then((page) => { if (!gone) setShown({ app: target, page }); }, () => { /* only the suggested one can be tried */ });
    return () => { gone = true; };
  }, [targetKey, target?.version]);
  useEffect(() => {
    if (!into || !since || !open) return;
    let gone = false;
    setSide("theirs");
    void own(into, { since, page: open.page }).then((v) => { if (!gone) setMineNow(v); }, () => { if (!gone) setMineNow(null); });
    return () => { gone = true; };
  }, [into, since, open]);
  const together = mineNow?.both, both = open && typeof together === "object" ? { app: { ...open.app, version: "both" }, page: together.page } : undefined;
  const inUse = Boolean(open && mineNow && (mineNow.version === open.app.version || both?.page.html === mineNow.page.html));
  const moved = Boolean(base && mineNow && !inUse && mineNow.version !== since);
  // A copy has nothing to take in from the version that it has already.
  const canUse = Boolean(base && mineNow && open && (of || open.app.version !== since));
  // One's own is shown as it is here, which can be newer than what the team has.
  const before: Open | null = base && mineNow && app ? { app: { ...(target ?? app), mine: true, version: mineNow.version }, page: mineNow.page } : shown;
  const more = useMemo(() => (open && before ? asksMore(open.page, before.page) : ""), [open, before?.page]);
  const showing = side === "now" && before ? before : side === "both" && both ? both : side === "other" && other ? other : open;
  // What people say, and copy, is about the version on screen, where that is one that the maker shows.
  const on = side === "other" && other ? other : open, shownByMaker = side === "theirs" || on !== open;
  // What the version on screen can be compared with, and what that one is called.
  const beside = showing === open ? other ?? before ?? earlier : showing === other || showing === before ? open : before;
  const compare = beside && showing && beside.page.html !== showing.page.html
    ? { open: beside, name: beside === before ? (before.app.mine ? "yours" : `${before.app.by}'s`) : beside === open && of ? (open.app.mine ? "yours" : `${open.app.by}'s`) : `version ${beside.app.number}` } : undefined;
  /** What this version is to the copy that the person came from. */
  const ownCopy = (): string => {
    if (inUse || open?.app.version === since) return "Your copy has everything in this version.";
    const from = `Your copy has version ${copy?.number}`;
    if (!moved) return `${from}, and you haven't changed it. Use this version to bring it up to date.`;
    if (both) return `${from}. Both has what ${app?.by} changed after that, and your changes. Try it before you use it.`;
    return `${from}.${together === "same" ? ` You and ${app?.by} changed the same part after that, so there is no version with both.` : ""} If you use ${app?.by}'s, it takes the place of yours, and Undo brings yours back.`;
  };
  const send = () => {
    if (!on || !canSay || !text.trim() || busy) return;
    void run("say", async () => { await team.say(on.app, text, part ?? undefined); if (live.current) { setPosted("Comment posted"); setText((now) => unsent(now, text)); setPart((now) => (now === part ? null : now)); } });
  };
  const comments = app ? team.comments(app.key) : [];
  // Words can be suggested for those that stand in the page itself, and shown in the version on screen where that has them still.
  const says = useMemo(() => (on && part && canReword(on.page.html, part.words) ? part.words : undefined), [on?.page, part]);
  const suggesting = comments.filter((c) => c.words && c.part && !c.done), page = shownByMaker ? on?.page : undefined;
  const seeable = useMemo(() => new Set(suggesting.filter((c) => page && canReword(page.html, c.words?.was)).map((c) => c.id)), [page, suggesting.map((c) => c.id).join()]);
  const seen = suggesting.find((c) => c.id === seeing && seeable.has(c.id));
  const shownWords = part && says !== undefined && wording !== null ? { path: part.path, was: says, to: wording.trim() || says } : seen?.words && seen.part ? { path: seen.part.path, ...seen.words } : undefined;
  const see = (c: TeamComment) => {
    const off = seeing === c.id;
    setSeeing(off ? undefined : c.id); if (off) return;
    setWording(null); light([c.id]); setGlow((g) => ({ path: c.part?.path ?? "", key: (g?.key ?? 0) + 1 }));
  };
  const sendWords = () => {
    if (!on || !canSay || busy || !part || says === undefined || wording === null) return;
    const w = readWords({ was: says, to: wording });
    if (w) void run("say", async () => { await team.sayWords(on.app, w, part); if (live.current) { setPosted("Suggestion sent"); setPart((now) => (now === part ? null : now)); } });
  };
  // Marked in the app are the comments on the version that is on screen.
  const spots = on && shownByMaker ? spotsOf(comments, on.app.version) : [];
  const number = on?.app.number ?? app?.number ?? 1;
  const hand = now && team.hand(now.key), next = hand?.next, from = now && team.handedFrom(now.key);
  const newer = now && open && now.version !== open.app.version ? now : undefined;
  return (
    <main class="bd-team" aria-labelledby="bd-team-h">
      <header class="bd-team-head">
        <Button kind="ghost" size="sm" label={back} onClick={onBack}><Icon name="left" size={14} /><span class="bd-team-back">{back}</span></Button>
        {app && <FaceTile face={faceFrom({ id: app.key, name: app.name, ...(app.mark ? { mark: app.mark } : {}) })} size={28} />}
        <div class="bd-team-id">
          <h1 id="bd-team-h" ref={title} tabIndex={-1} class="ell">{app?.name ?? "An app from your team"}</h1>
          {app && <p class="muted small num ell">{of ? "Suggested" : `Version ${number}, shown`} by {app.mine ? "you" : app.by}, {agoInside(open?.app.at ?? app.at)}</p>}
        </div>
        {(before || other) && open && (
          <Segmented label="Which version to try" kind="choice" value={side} onChange={(v) => { setSide(v); setPointing(false); setPart(null); }}
            items={[{ value: "theirs", label: other ? `Version ${open.app.number}` : open.app.mine ? "Yours" : open.app.by }, ...(other ? [{ value: "other" as const, label: `Version ${other.app.number}` }] : []), ...(before ? [{ value: "now" as const, label: before.app.mine ? "Yours" : before.app.by }] : []), ...(both && !inUse ? [{ value: "both" as const, label: "Both" }] : [])]} />
        )}
        {canUse && open && <Button size="sm" kind="primary" disabled={busy !== null || inUse || !now || side === "now" || side === "other"} onClick={() => void run("use", () => onUse(open.app, open.page, side === "both"))}>{inUse ? (of ? "In your app" : "In your copy") : side === "both" ? "Use both" : "Use this version"}</Button>}
        {onBuild && now && !now.mine && team.canWrite() && team.built(now.key) && <Button size="sm" kind="primary" disabled={busy !== null} title={`You each change it in your own Builder and see what the other makes. It is in ${now.by}'s app only when one of you adds it.`} onClick={() => void run("copy", () => onBuild(now))}>Build it with {now.by}</Button>}
        <Button size="sm" disabled={!open || busy !== null} title={app?.mine || !team.canWrite() ? "A new app of your own, starting from this version" : "A new app of your own, starting from this version. You can suggest what you change."} onClick={() => { if (on) void run("copy", () => onCopy(on.app, on.page)); }}>Make my own copy</Button>
        {onStop && now?.mine && team.canWrite() && <Button kind="ghost" size="sm" disabled={busy !== null} onClick={() => setStopping(true)}>Stop showing it…</Button>}
      </header>
      {said && <Banner tone="warn" role="alert" title={said} onDismiss={() => setSaid(undefined)} />}
      {!said && open && !now && <Banner tone="info" role="status" title={`${open.app.mine ? "You" : open.app.by} stopped showing this app.`}>You can still make a copy of what is on screen.</Banner>}
      {!said && newer && <Banner tone="info" role="status" title={`Version ${newer.number} is here.`} action={<Button size="sm" onClick={() => void load(newer)}>Show it</Button>}>{newer.changed}</Banner>}
      {!said && !newer && now && hand && (next
        ? <Banner tone="info" role="status" title={next.mine ? "You carry on with this app." : `${next.by} ${next.by === "You" ? "carry" : "carries"} on with this app.`}
            action={next.app ? <Button size="sm" onClick={() => onOpen(next.key)}>{next.mine ? "Open yours" : "See theirs"}</Button> : next.mine ? <Button size="sm" disabled={busy !== null} onClick={() => void run("say", () => team.leaveHand(now.key))}>Give it back</Button> : undefined}>{next.app ? undefined : next.mine ? "Show yours to the team when it is ready. It takes the place of this one." : "Theirs takes the place of this one once they show it."}</Banner>
        : !now.mine && <Banner tone="info" role="status" title={`${now.by} is looking for someone to carry on with this app.`}
            action={team.canWrite() ? <Button size="sm" disabled={!open || busy !== null} title="An app of your own that starts from this version, with the comments that are open" onClick={() => { if (open) void run("copy", () => onCarry(open.app, open.page)); }}>Carry on with it</Button> : undefined}>{hand.note}</Banner>)}
      <div class="bd-team-work">
        <section class="bd-team-try" aria-label="Try it">
          {open && showing ? <TeamPreview key={`${showing.app.key} ${showing.app.version}`} open={showing} theme={theme} pointing={pointing && shownByMaker} part={shownByMaker ? part : null} {...(glow ? { glow } : {})} {...(compare ? { compare } : {})} together={tried} {...(shownWords ? { words: shownWords } : {})} spots={spots} onSpot={(s) => light(s.ids)}
            onPointed={(p) => { setPart(p); setPointing(false); setFocus((n) => n + 1); }} onPointOff={() => setPointing(false)} />
            : error ? <EmptyPanel kind="error" title="This app can't be shown" body={error} {...(now ? { action: { label: "Try again", onClick: () => void load(now) } } : {})} />
              : app ? <EmptyPanel kind="loading" title={`Getting ${app.name}`} />
                : team.ready() ? <EmptyPanel kind="error" title="This app isn't shown any more" body="Whoever made it may have taken it back." action={{ label: "Go back", onClick: onBack }} />
                  : <EmptyPanel kind="loading" title="Getting your team's apps" />}
        </section>
        {app && (
          <aside class="bd-team-side" aria-label="What people say">
            {(app.question || second) && (
              <p class="bd-team-question">
                <b>{of ? (app.mine ? "You wrote" : `${app.by} wrote`) : app.mine ? "You asked" : `${app.by} asks`}</b> {app.question}
                {second && <span {...(app.question ? { class: "bd-team-which" } : {})}>Which do you prefer, version {twoOf?.number} or version {second.number}?</span>}
              </p>
            )}
            {open?.app.changed && on === open && <p class="bd-team-question"><b>New in version {number}</b> {open.app.changed}</p>}
            {from && <p class="muted small">{app.mine ? "You carry" : `${app.by} carries`} on from the one that {from.mine ? "you" : from.by} made.</p>}
            {of && !target && <p class="muted small">The app that this was suggested for isn't shown any more.</p>}
            {app.used && target && <p class="muted small">{target.mine ? "You" : target.by} used it as version {app.used.number}.</p>}
            {copy && base === copy && mineNow && <p class="muted small">{ownCopy()}</p>}
            {target?.mine && moved && (both
              ? <p class="muted small">{app.by} started from version {of?.number}, and you changed the app after that. Both has your changes and theirs. Try it before you use it.</p>
              : <p class="muted small">{app.by} started from version {of?.number}. What you changed after that isn't in this one{together === "same" ? `, and it can't be added: you and ${app.by} changed the same part` : ""}. If you use it, Undo brings your version back.</p>)}
            {target?.mine && mineNow === null && <p class="muted small">To use this version, open Builder on the device where you make {target.name}.</p>}
            {more && <p class="muted small">New in this version, it asks to: {more}</p>}
            <TeamSuggested versions={team.suggested(app.key)} onTry={(a) => onOpen(a.key)} />
            <TeamPicked picks={picks} />
            <TeamAnswers answers={answers} version={open?.app.version ?? app.version} number={open?.app.number ?? app.number} />
            {gone && <TeamGone key={gone.c.id} text={gone.c.text} busy={busy !== null} onBack={() => void run("say", async () => { await gone.back(); if (live.current) { setGone(undefined); setFocus((n) => n + 1); } })} />}
            <div class="bd-team-list">
              {comments.length
                ? <TeamComments comments={comments} number={number} version={on?.app.version ?? app.version} spots={spots} {...(lit ? { lit } : {})} {...(app.mine && onChange ? { onChange } : {})} onPart={(c) => { if (c.part) light([c.id]); if (c.part) setGlow((g) => ({ path: c.part?.path ?? "", key: (g?.key ?? 0) + 1 })); }}
                  {...(seeable.size ? { onSee: see, seeable, ...(seen ? { seeing: seen.id } : {}) } : {})} {...(app.mine && onWords ? { onWords: (c) => void run("use", () => onWords(c)), ...(worded ? { worded } : {}) } : {})}
                  {...(!app.mine && !of && open && now && team.canWrite() ? { onDo: (c) => void run("copy", () => onDo(open.app, open.page, c)), onLeave: (c) => void run("say", () => team.leaveWork(c.id)) } : {})}
                  {...(app.mine && team.canWrite() ? { onDone: (c, done) => void run("say", () => team.setDone(c.id, done)) } : {})} {...(team.canWrite() ? { onUnsay: (c) => void run("say", async () => { const back = await team.unsay(c.id); if (live.current) setGone(back && { c, back }); }), ...(open && now ? { onReply: (c, text) => run("say", () => team.reply(open.app, c, text)) } : {}) } : {})} />
                : <p class="muted small">No comments yet. Try the app, then say what works and what doesn't.</p>}
            </div>
            {team.canWrite() && !app.mine && (
              // biome-ignore lint/a11y/useSemanticElements: two buttons that answer one question; a fieldset is for form fields
              <div class="bd-team-answer" role="group" aria-label={second ? "Which do you prefer?" : "What do you think of this version?"}>
                {second && twoOf ? [twoOf, second].map((v) => <Button key={v.version} size="sm" {...(liked(v.version) ? { icon: "check" as const } : {})} pressed={liked(v.version)} disabled={!canSay} onClick={() => prefer(v.version)}>I prefer version {v.number}</Button>) : <>
                <Button size="sm" icon="check" pressed={mine?.good === true} disabled={!canSay} onClick={() => answer(true)}>Looks good</Button>
                <Button size="sm" icon="edit" pressed={mine?.good === false} disabled={!canSay} onClick={() => answer(false)}>Needs changes</Button></>}
              </div>
            )}
            <span class="sr-only" role="status">{posted}</span>
            {team.canWrite() ? (
              <Composer text={text} onText={setText} part={part} onUnpart={() => setPart(null)} off={!canSay} busy={busy === "say"} pointing={pointing} onPointing={setPointing} onSend={send} focus={focus} {...(says !== undefined ? { own: says } : {})} other={wording} onOther={setWording} onSendOther={sendWords}
                placeholder={part ? "What about this part?" : app.mine ? "Add a comment" : `Tell ${app.by} what you think`} />
            ) : <>{text.trim() && <div class="bd-team-say"><TextArea ariaLabel="Your comment" rows={3} value={text} onInput={setText} /><p class="muted small" role="status">You can only look at this now, so your comment can't be sent. Copy your words if you still need them.</p></div>}<p class="bd-team-look muted small">You can try the app and read what people say. <LinkButton onClick={() => mini.collab.who?.({ ask: true })}>Ask for access…</LinkButton></p></>}
          </aside>
        )}
      </div>
      {stopping && now && onStop && <StopShowing name={now.name} said={comments.length > 0} suggested={team.suggested(now.key).length > 0} onStop={() => onStop(now)} onStopped={onBack} onClose={() => setStopping(false)} />}
    </main>
  );
}
