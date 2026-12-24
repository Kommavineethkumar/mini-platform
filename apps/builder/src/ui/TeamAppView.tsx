// A teammate's app that is still being made (docs/design/builder-team-apps.md): try it on one side, say what you think on the other.
// It runs in the same sealed frame as every preview, with no network, no model and nothing of this person's: what is typed in it
// stays in the frame and is gone with it.
import { ago, Banner, Button, Chip, EmptyPanel, Icon, IconButton, Segmented, TextArea } from "@mini/kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { faceFrom } from "../core/appIcon";
import { DEFAULT_BLUEPRINT, draftOf } from "../core/blueprints";
import { pinLabel, readPointed } from "../core/point";
import { MAX_COMMENT, type TeamApp, type TeamApps, type TeamPage, type TeamPart } from "../core/teamApps";
import type { Together } from "../core/teamMerge";
import type { TeamBase } from "../core/teamBase";
import { asksMore } from "../core/teamSuggest";
import type { Draft } from "../core/types";
import { FaceTile } from "./AppFace";
import { TeamAnswers, TeamComments, TeamPicked } from "./TeamComments";
import { TeamSuggested } from "./TeamSuggested";
import { useEnterSend } from "./useEnterSend";
import { usePreview } from "./usePreview";
import "./TeamApps.css";

/** What a teammate's page may do in its frame: what every preview may, but for saving files to this computer. */
const TEAM_SANDBOX = "allow-scripts allow-forms allow-modals";

/** A page on screen, and the card as it was when the page was read. */
interface Open { app: TeamApp; page: TeamPage }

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
  /** Shows another of the team's apps, by its key. */
  onOpen: (key: string) => void;
  /** The version that the person's own app is at and its page, by its key here; null when that app is not on this device. For a page that a teammate
   *  made from version `since` of it, also the two together. */
  own: (key: string, theirs?: { since: string; page: TeamPage }) => Promise<OwnVersion | null>;
  /** The person came here from their own copy of this app: the version of it that the copy has everything of. */
  copy?: TeamBase;
  /** Puts a suggested version into the person's own app, or this one into their copy, and opens that; `both`: with what the person changed. */
  onUse: (from: TeamApp, page: TeamPage, both: boolean) => Promise<void>;
}

/** Re-rendered by its owner whenever the team's apps or comments change. */
export function TeamAppView({ team, appKey, theme, back, onBack, onCopy, onOpen, own, copy, onUse }: TeamAppViewProps) {
  const now = team.list().find((a) => a.key === appKey);
  const [open, setOpen] = useState<Open | null>(null);
  const [error, setError] = useState<string>();
  const [text, setText] = useState("");
  const [part, setPart] = useState<TeamPart | null>(null);
  const [pointing, setPointing] = useState(false);
  const [focus, setFocus] = useState(0);
  const [glow, setGlow] = useState<{ path: string; key: number }>();
  const [busy, setBusy] = useState<"copy" | "say" | "use" | null>(null);
  const [said, setSaid] = useState<string>();
  const live = useRef(true), asked = useRef(0);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const load = async (app: TeamApp) => {
    const seq = ++asked.current;
    setError(undefined);
    try { const page = await team.page(app); if (live.current && asked.current === seq) { setOpen({ app, page }); setPart(null); setPointing(false); } }
    catch (e) { if (live.current && asked.current === seq) setError(e instanceof Error ? e.message : "This app could not be opened."); }
  };
  useEffect(() => { if (now) void load(now); }, [appKey, Boolean(now)]);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus({ preventScroll: true }); }, [appKey]);

  const run = async (kind: "copy" | "say" | "use", work: () => Promise<void>): Promise<boolean> => {
    let went = false;
    setBusy(kind); setSaid(undefined);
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
  const prefer = (version: string) => { if (twoOf && canSay && !busy) void run("say", () => team.pick(twoOf, picks.some((p) => p.mine && p.version === version) ? null : version)); };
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
  /** What this version is to the copy that the person came from. */
  const ownCopy = (): string => {
    if (inUse || open?.app.version === since) return "Your copy has everything in this version.";
    const from = `Your copy has version ${copy?.number}`;
    if (!moved) return `${from}, and you haven't changed it. Use this version to bring it up to date.`;
    if (both) return `${from}. Both has what ${app?.by} changed after that, and your changes. Try it before you use it.`;
    return `${from}.${together === "same" ? ` You and ${app?.by} changed the same part after that, so there is no version with both.` : ""} If you use this one, it takes the place of yours, and Undo brings yours back.`;
  };
  const send = () => {
    if (!on || !canSay || !text.trim() || busy) return;
    void run("say", async () => { await team.say(on.app, text, part ?? undefined); if (live.current) { setText(""); setPart(null); } });
  };
  const comments = app ? team.comments(app.key) : [];
  const number = on?.app.number ?? app?.number ?? 1;
  const newer = now && open && now.version !== open.app.version ? now : undefined;
  return (
    <main class="bd-team" aria-labelledby="bd-team-h">
      <header class="bd-team-head">
        <Button kind="ghost" size="sm" label={back} onClick={onBack}><Icon name="left" size={14} /><span class="bd-team-back">{back}</span></Button>
        {app && <FaceTile face={faceFrom({ id: app.key, name: app.name, ...(app.mark ? { mark: app.mark } : {}) })} size={28} />}
        <div class="bd-team-id">
          <h1 id="bd-team-h" ref={title} tabIndex={-1} class="ell">{app?.name ?? "An app from your team"}</h1>
          {app && <p class="muted small num ell">{of ? "Suggested" : `Version ${number}, shown`} by {app.mine ? "you" : app.by}, {ago(open?.app.at ?? app.at).toLowerCase()}</p>}
        </div>
        {(before || other) && open && (
          <Segmented label="Which version to try" kind="choice" value={side} onChange={(v) => { setSide(v); setPointing(false); setPart(null); }}
            items={[{ value: "theirs", label: other ? `Version ${open.app.number}` : open.app.mine ? "Yours" : open.app.by }, ...(other ? [{ value: "other" as const, label: `Version ${other.app.number}` }] : []), ...(before ? [{ value: "now" as const, label: before.app.mine ? "Yours" : before.app.by }] : []), ...(both && !inUse ? [{ value: "both" as const, label: "Both" }] : [])]} />
        )}
        {canUse && open && <Button size="sm" kind="primary" disabled={busy !== null || inUse || !now || side === "now" || side === "other"} onClick={() => void run("use", () => onUse(open.app, open.page, side === "both"))}>{inUse ? (of ? "In your app" : "In your copy") : side === "both" ? "Use both" : "Use this version"}</Button>}
        <Button size="sm" disabled={!open || busy !== null} title={app?.mine ? "A new app of your own, starting from this version" : "A new app of your own, starting from this version. You can suggest what you change."} onClick={() => { if (on) void run("copy", () => onCopy(on.app, on.page)); }}>Make my own copy</Button>
      </header>
      {said && <Banner tone="warn" role="alert" title={said} onDismiss={() => setSaid(undefined)} />}
      {!said && open && !now && <Banner tone="info" role="status" title={`${open.app.mine ? "You" : open.app.by} stopped showing this app.`}>You can still make a copy of what is on screen.</Banner>}
      {!said && newer && <Banner tone="info" role="status" title={`Version ${newer.number} is here.`} action={<Button size="sm" onClick={() => void load(newer)}>Show it</Button>}>{newer.changed}</Banner>}
      <div class="bd-team-work">
        <section class="bd-team-try" aria-label="Try it">
          {open && showing ? <TeamPreview key={`${showing.app.key} ${showing.app.version}`} open={showing} theme={theme} pointing={pointing && shownByMaker} part={shownByMaker ? part : null} {...(glow ? { glow } : {})}
            onPointed={(p) => { setPart(p); setPointing(false); setFocus((n) => n + 1); }} onPointOff={() => setPointing(false)} />
            : error ? <EmptyPanel kind="error" title="This app can't be shown" body={error} {...(now ? { action: { label: "Try again", onClick: () => void load(now) } } : {})} />
              : app ? <EmptyPanel kind="loading" title={`Getting ${app.name}`} />
                : team.ready() ? <EmptyPanel kind="error" title="This app isn't shown any more" body="Whoever made it may have taken it back." action={{ label: "Go back", onClick: onBack }} />
                  : <EmptyPanel kind="loading" title="Getting your team's apps" />}
        </section>
        {app && (
          <aside class="bd-team-side" aria-label="What people say">
            {app.question && <p class="bd-team-question"><b>{of ? (app.mine ? "You changed" : `${app.by} changed`) : app.mine ? "You asked" : `${app.by} asks`}</b> {app.question}</p>}
            {second && <p class="bd-team-question"><b>{app.mine ? "You asked" : `${app.by} asks`}</b> Which do you prefer, version {twoOf?.number} or version {second.number}?</p>}
            {open?.app.changed && on === open && <p class="bd-team-question"><b>New in version {number}</b> {open.app.changed}</p>}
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
            <TeamAnswers answers={answers} version={open?.app.version ?? app.version} />
            <div class="bd-team-list">
              {comments.length
                ? <TeamComments comments={comments} number={number} onPart={(c) => { if (c.part) setGlow((g) => ({ path: c.part?.path ?? "", key: (g?.key ?? 0) + 1 })); }}
                  {...(app.mine && team.canWrite() ? { onDone: (c, done) => void run("say", () => team.setDone(c.id, done)) } : {})} {...(team.canWrite() ? { onUnsay: (c) => void run("say", () => team.unsay(c.id)), ...(open && now ? { onReply: (c, text) => run("say", () => team.reply(open.app, c, text)) } : {}) } : {})} />
                : <p class="muted small">No comments yet. Try the app, then say what works and what doesn't.</p>}
            </div>
            {team.canWrite() && !app.mine && (
              // biome-ignore lint/a11y/useSemanticElements: two buttons that answer one question; a fieldset is for form fields
              <div class="bd-team-answer" role="group" aria-label={second ? "Which do you prefer?" : "What do you think of this version?"}>
                {second && twoOf ? [twoOf, second].map((v) => <Button key={v.version} size="sm" icon="check" pressed={picks.some((p) => p.mine && p.version === v.version)} disabled={!canSay} onClick={() => prefer(v.version)}>I prefer version {v.number}</Button>) : <>
                <Button size="sm" icon="check" pressed={mine?.good === true} disabled={!canSay} onClick={() => answer(true)}>Looks good</Button>
                <Button size="sm" icon="edit" pressed={mine?.good === false} disabled={!canSay} onClick={() => answer(false)}>Needs changes</Button></>}
              </div>
            )}
            {team.canWrite() ? (
              <Composer text={text} onText={setText} part={part} onUnpart={() => setPart(null)} off={!canSay} busy={busy === "say"} pointing={pointing} onPointing={setPointing} onSend={send} focus={focus}
                placeholder={part ? "What about this part?" : app.mine ? "Add a comment" : `Tell ${app.by} what you think`} />
            ) : <p class="bd-team-look muted small">You can try the app and read what people say. Ask someone who manages this team to let you comment.</p>}
          </aside>
        )}
      </div>
    </main>
  );
}

/** What the person writes: Enter sends it, as in the chat. `focus` changes when the box should take the keyboard. */
function Composer({ text, onText, part, onUnpart, off, busy, pointing, onPointing, onSend, placeholder, focus }: {
  text: string; onText: (t: string) => void; part: TeamPart | null; onUnpart: () => void; off: boolean; busy: boolean;
  pointing: boolean; onPointing: (on: boolean) => void; onSend: () => void; placeholder: string; focus: number;
}) {
  const box = useEnterSend(onSend);
  useEffect(() => { if (focus) box.current?.querySelector("textarea")?.focus(); }, [focus, box]);
  return (
    <div class="bd-team-say" ref={box}>
      {part && <Chip size="sm" removeLabel="Not about this part" onRemove={onUnpart}>{part.label}</Chip>}
      <TextArea ariaLabel="Your comment" rows={3} maxLength={MAX_COMMENT} disabled={off} value={text} onInput={onText} placeholder={placeholder} />
      <div class="bd-team-say-foot">
        <Button kind="ghost" size="sm" icon="cursor" pressed={pointing} disabled={off} title="Press a part of the app, then say what you think of it." onClick={() => onPointing(!pointing)}>{pointing ? "Stop selecting" : "Select a part"}</Button>
        <Button kind="primary" size="sm" disabled={off || busy || !text.trim()} onClick={onSend}>Comment</Button>
      </div>
    </div>
  );
}

function TeamPreview({ open, theme, pointing, part, glow, onPointed, onPointOff }: {
  open: Open; theme: "light" | "dark"; pointing: boolean; part: TeamPart | null; glow?: { path: string; key: number }; onPointed: (p: TeamPart) => void; onPointOff: () => void;
}) {
  const draft = useMemo((): Draft => ({
    ...draftOf(DEFAULT_BLUEPRINT), id: "team.preview", name: open.app.name,
    app: { html: open.page.html, header: open.page.header, turns: [], head: -1, snapshots: {} },
  }), [open]);
  const p = usePreview(draft, theme, true, true, 0, undefined, {
    point: true,
    onEvent: (e) => {
      if (e.type === "point-off") { onPointOff(); return; }
      const got = e.type === "pointed" ? readPointed(e) : null;
      if (got) onPointed({ label: pinLabel(got), path: got.path });
    },
  });
  const { command } = p;
  // The frame forgets everything on a reload, so where the pointer stands is said again on every load.
  const sync = useCallback(() => { command("point", { on: pointing }); command("pins", { paths: part ? [part.path] : [] }); }, [command, pointing, part?.path]);
  useEffect(sync, [sync]);
  useEffect(() => { if (glow) command("glow", { paths: [glow.path] }); }, [glow?.key]);
  return (
    <>
      <div class="bd-team-frame" {...(pointing ? { "data-pointing": "" } : {})}>
        <iframe ref={p.frame} title={`${open.app.name}, to try`} sandbox={TEAM_SANDBOX} srcDoc={p.doc} onLoad={() => { p.loaded(); sync(); }} />
      </div>
      <div class="bd-team-under">
        <p class="muted small" role="status">{pointing ? "Press a part of the app to comment on it. Esc stops." : p.toast || (p.errors.length ? "Something in this version doesn't work. Tell whoever made it." : "What you type in it stays here and is not kept.")}</p>
        <IconButton icon="refresh" size={14} label="Start the app again" onClick={p.reload} />
      </div>
    </>
  );
}
