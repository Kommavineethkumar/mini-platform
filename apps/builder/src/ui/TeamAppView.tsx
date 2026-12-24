// A teammate's app that is still being made (docs/design/builder-team-apps.md): try it on one side, say what you think on the other.
// It runs in the same sealed frame as every preview, with no network, no model and nothing of this person's: what is typed in it
// stays in the frame and is gone with it.
import { ago, Banner, Button, Chip, EmptyPanel, Icon, IconButton, TextArea } from "@mini/kit";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { faceFrom } from "../core/appIcon";
import { DEFAULT_BLUEPRINT, draftOf } from "../core/blueprints";
import { pinLabel, readPointed } from "../core/point";
import { MAX_COMMENT, type TeamApp, type TeamApps, type TeamPage, type TeamPart } from "../core/teamApps";
import type { Draft } from "../core/types";
import { FaceTile } from "./AppFace";
import { TeamAnswers, TeamComments } from "./TeamComments";
import { useEnterSend } from "./useEnterSend";
import { usePreview } from "./usePreview";
import "./TeamApps.css";

/** What a teammate's page may do in its frame: what every preview may, but for saving files to this computer. */
const TEAM_SANDBOX = "allow-scripts allow-forms allow-modals";

/** A page on screen, and the card as it was when the page was read. */
interface Open { app: TeamApp; page: TeamPage }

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
}

/** Re-rendered by its owner whenever the team's apps or comments change. */
export function TeamAppView({ team, appKey, theme, back, onBack, onCopy }: TeamAppViewProps) {
  const now = team.list().find((a) => a.key === appKey);
  const [open, setOpen] = useState<Open | null>(null);
  const [error, setError] = useState<string>();
  const [text, setText] = useState("");
  const [part, setPart] = useState<TeamPart | null>(null);
  const [pointing, setPointing] = useState(false);
  const [focus, setFocus] = useState(0);
  const [glow, setGlow] = useState<{ path: string; key: number }>();
  const [busy, setBusy] = useState<"copy" | "say" | null>(null);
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

  const run = async (kind: "copy" | "say", work: () => Promise<void>) => {
    setBusy(kind); setSaid(undefined);
    try { await work(); } catch (e) { if (live.current) setSaid(e instanceof Error ? e.message : "That didn't work. Try again in a moment."); }
    if (live.current) setBusy(null);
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
  const send = () => {
    if (!open || !canSay || !text.trim() || busy) return;
    void run("say", async () => { await team.say(open.app, text, part ?? undefined); if (live.current) { setText(""); setPart(null); } });
  };
  const comments = app ? team.comments(app.key) : [];
  const number = open?.app.number ?? app?.number ?? 1;
  const newer = now && open && now.version !== open.app.version ? now : undefined;
  return (
    <main class="bd-team" aria-labelledby="bd-team-h">
      <header class="bd-team-head">
        <Button kind="ghost" size="sm" label={back} onClick={onBack}><Icon name="left" size={14} /><span class="bd-team-back">{back}</span></Button>
        {app && <FaceTile face={faceFrom({ id: app.key, name: app.name, ...(app.mark ? { mark: app.mark } : {}) })} size={28} />}
        <div class="bd-team-id">
          <h1 id="bd-team-h" ref={title} tabIndex={-1} class="ell">{app?.name ?? "An app from your team"}</h1>
          {app && <p class="muted small num ell">Version {number}, shown by {app.mine ? "you" : app.by}, {ago(open?.app.at ?? app.at).toLowerCase()}</p>}
        </div>
        <Button size="sm" disabled={!open || busy !== null} title="A new app of your own, starting from this version" onClick={() => { if (open) void run("copy", () => onCopy(open.app, open.page)); }}>Make my own copy</Button>
      </header>
      {said && <Banner tone="warn" role="alert" title={said} onDismiss={() => setSaid(undefined)} />}
      {!said && open && !now && <Banner tone="info" role="status" title={`${open.app.mine ? "You" : open.app.by} stopped showing this app.`}>You can still make a copy of what is on screen.</Banner>}
      {!said && newer && <Banner tone="info" role="status" title={`Version ${newer.number} is here.`} action={<Button size="sm" onClick={() => void load(newer)}>Show it</Button>} />}
      <div class="bd-team-work">
        <section class="bd-team-try" aria-label="Try it">
          {open ? <TeamPreview key={open.app.version} open={open} theme={theme} pointing={pointing} part={part} {...(glow ? { glow } : {})}
            onPointed={(p) => { setPart(p); setPointing(false); setFocus((n) => n + 1); }} onPointOff={() => setPointing(false)} />
            : error ? <EmptyPanel kind="error" title="This app can't be shown" body={error} {...(now ? { action: { label: "Try again", onClick: () => void load(now) } } : {})} />
              : app ? <EmptyPanel kind="loading" title={`Getting ${app.name}`} />
                : team.ready() ? <EmptyPanel kind="error" title="This app isn't shown any more" body="Whoever made it may have taken it back." action={{ label: "Go back", onClick: onBack }} />
                  : <EmptyPanel kind="loading" title="Getting your team's apps" />}
        </section>
        {app && (
          <aside class="bd-team-side" aria-label="What people say">
            {app.question && <p class="bd-team-question"><b>{app.mine ? "You asked" : `${app.by} asks`}</b> {app.question}</p>}
            <TeamAnswers answers={answers} version={open?.app.version ?? app.version} />
            <div class="bd-team-list">
              {comments.length
                ? <TeamComments comments={comments} number={number} onPart={(c) => { if (c.part) setGlow((g) => ({ path: c.part?.path ?? "", key: (g?.key ?? 0) + 1 })); }}
                  {...(app.mine && team.canWrite() ? { onDone: (c, done) => void run("say", () => team.setDone(c.id, done)) } : {})} {...(team.canWrite() ? { onUnsay: (c) => void run("say", () => team.unsay(c.id)) } : {})} />
                : <p class="muted small">No comments yet. Try the app, then say what works and what doesn't.</p>}
            </div>
            {team.canWrite() && !app.mine && (
              // biome-ignore lint/a11y/useSemanticElements: two buttons that answer one question; a fieldset is for form fields
              <div class="bd-team-answer" role="group" aria-label="What do you think of this version?">
                <Button size="sm" icon="check" pressed={mine?.good === true} disabled={!canSay} onClick={() => answer(true)}>Looks good</Button>
                <Button size="sm" icon="edit" pressed={mine?.good === false} disabled={!canSay} onClick={() => answer(false)}>Needs changes</Button>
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
