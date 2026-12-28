import { BusyButton, Button, Icon, Sheet, useMakesRoom } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { agentSetupOf } from "../core/app/agentSetup";
import { problemLines } from "../core/app/problemWords";
import type { SmokeResult } from "../core/app/smoke";
import { stillWritten, type Tour } from "../core/app/tour";
import type { AppFace } from "../core/appIcon";
import { inMini, keptThings, reachOf, screensOf, whatItDoes } from "../core/appDetails";
import type { AppDraft } from "../core/types";
import { aboutScreen, screensSeen } from "../core/screens";
import { FaceTile } from "./AppFace";
import { AppHero } from "./AppHero";
import { SHOT_HEIGHT, SHOT_WIDTH, ScreenPictureFrame, type ScreenPicture } from "./ScreenPictures";
import type { DownloadSaid } from "./useDownload";

// More › About this app (docs/design/builder-no-code.md, part 2): one sheet that answers what the app does, what it keeps, what
// it does in Mini and what it can use, with the few things a person may want to do about it. It takes the place of four studio
// panes for an app made by describing it; the panes themselves are still there under Code, for developers.

/** How wide a screen's picture is, in CSS pixels: two beside each other in the sheet. */
const SHOT = 194;
/** Two pictures beside each other on a phone too, a little smaller; one of full size where even that does not fit. */
function shotWidth(): number {
  const half = Math.floor((innerWidth - 48) / 2);
  return half >= 150 ? Math.min(SHOT, half) : SHOT;
}
/** The most plan lines shown before "Show all". */
const SHOWN_LINES = 6;

type Check = { kind: "idle" } | { kind: "running" } | { kind: "passed" } | { kind: "failed"; problems: string[] };

export interface AppDetailsProps {
  name: string;
  /** The app's icon. */
  face?: AppFace;
  /** "Version 3". */
  version: string;
  description: string;
  app: AppDraft;
  /** Its screens in pictures, by the name on their tab (ScreenPictures.tsx). Empty: on their way. Absent: a list in words. */
  pictures?: readonly ScreenPicture[];
  /** The names on the tabs of the app on show, in their order: its screens go by them. Absent or empty: by the plan's. */
  names?: readonly string[];
  /** Opens a screen in the app on show. */
  onScreen?: (name: string) => void;
  /** Opens the app out of sight and reports what went wrong (the same check Publish runs). */
  check: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  /** Write this in the chat box. Nothing is sent. */
  onAsk: (ask: string) => void;
  /** Opens the fields of a list, to change them by hand. Absent: a press starts an ask instead. */
  onFields?: (list: string) => void;
  /** Opens the screens to change them by hand: one by its name, or a new one. Absent: a press starts an ask instead. */
  onScreens?: (at: { name?: string; add?: boolean }) => void;
  /** The tour for new people, as its maker left it, and the way to it. */
  tour?: Tour;
  onTour?: () => void;
  /** Save the app as a file. */
  onDownload: () => void;
  /** The file is being made, or how that went. The message itself shows over the working screen (ui/useDownload.tsx). */
  downloading?: boolean;
  downloaded?: DownloadSaid | null;
  /** Opens Name and icon. */
  onName?: () => void;
  /** What the app was made from, with the way back (ui/origins.tsx). Absent: it was made from words alone. */
  origin?: ComponentChildren;
  onClose: () => void;
}

function Section({ title, children }: { title: string; children: ComponentChildren }) {
  return <section class="bd-about-part"><h3>{title}</h3>{children}</section>;
}

/** What a press on a screen or a list does. The person finishes the sentence, so nothing is asked that they did not mean. */
const STARTS = "Starts the sentence in the chat. You finish it.";

/** One screen of the app, or one list it keeps, with the way to change it. A big app is changed one part at a time. */
function Part({ name, about, act, title, onPress }: { name: string; about: string; act: string; title: string; onPress: () => void }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd><span>{about}</span><Button kind="ghost" size="sm" label={title} title={STARTS} onClick={onPress}>{act}</Button></dd>
    </div>
  );
}

/** One list the app keeps: its name, what it holds of each, and the way to keep more. */
function List({ name, fields, byHand, onPress }: { name: string; fields: string; byHand: boolean; onPress: () => void }) {
  return (
    <div>
      <dt>{name}</dt>
      <dd>
        <ul class="bd-about-fields">{fields.split(", ").map((f) => <li key={f}>{f}</li>)}</ul>
        {byHand
          ? <Button kind="ghost" size="sm" label={`Change what ${name} keeps`} title="Add, rename or hide what is kept" onClick={onPress}>Change</Button>
          : <Button kind="ghost" size="sm" label={`Keep one more detail in ${name}`} title={STARTS} onClick={onPress}>Add a detail</Button>}
      </dd>
    </div>
  );
}

/** The screens as they look. A press on one opens it in the app; an app with one screen shows that, and where a second would go. */
function Screens({ screens, pictures, onScreen, onChange, onAdd, starts }: {
  screens: readonly { name: string; about: string }[]; pictures: readonly ScreenPicture[]; onScreen?: (name: string) => void; onChange: (name: string) => void; onAdd: () => void; /** What a press on Change or Add does. */ starts: string;
}) {
  const one = screens.length === 0;
  const wide = shotWidth();
  const pictureOf = (name: string) => pictures.find((p) => p.name.toLowerCase() === name.toLowerCase());
  return (
    <ul class="bd-about-screens" style={{ "--bd-about-shot": `${wide}px` }}>
      {one && (
        <li>
          <ScreenPictureFrame {...(pictures[0] ? { doc: pictures[0].doc } : {})} width={wide} />
          <span class="muted">As the app grows, give a part of it a screen of its own.</span>
        </li>
      )}
      {screens.map((s) => {
        const picture = pictureOf(s.name);
        const about = aboutScreen(s.name, screens);
        const shot = <ScreenPictureFrame {...(picture ? { doc: picture.doc } : {})} width={wide} />;
        return (
          <li key={s.name}>
            {picture && onScreen ? <button type="button" class="bd-map-open" aria-label={`Open the ${s.name} screen`} onClick={() => onScreen(picture.name)}>{shot}</button> : shot}
            <span class="bd-map-foot">
              <span class="bd-map-text"><b class="ell">{s.name}</b>{about && <span class="bd-map-about muted">{about}</span>}</span>
              <Button size="sm" label={`Change the ${s.name} screen`} title={starts} onClick={() => onChange(s.name)}>Change</Button>
            </span>
          </li>
        );
      })}
      <li>
        <button type="button" class="bd-map-add" style={{ width: `${wide}px`, aspectRatio: `${SHOT_WIDTH} / ${SHOT_HEIGHT}` }} title={starts} onClick={onAdd}><Icon name="plus" size={16} />Add a screen</button>
      </li>
    </ul>
  );
}

/** What the app is, what it keeps, what it does in Mini, what it can use, a check and a copy to keep. */
export function AppDetails({ name, face, version, description, app, pictures, names = [], onScreen, check, onAsk, onFields, onScreens, tour, onTour, onDownload, downloading = false, downloaded, onName, origin, onClose }: AppDetailsProps) {
  const [state, setState] = useState<Check>({ kind: "idle" });
  const [all, setAll] = useState(false);
  const lines = useRef<HTMLUListElement>(null);
  useMakesRoom(lines, all ? "all" : "", `:scope > li:nth-child(n + ${SHOWN_LINES + 1})`);
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);

  const does = whatItDoes(app);
  const screens = screensSeen(screensOf(app), names);
  const kept = keptThings(app);
  const setup = agentSetupOf(app.html);
  const { now, offers } = inMini(app);
  const reach = reachOf(app);
  const lostSteps = tour?.off ? 0 : (tour?.steps ?? []).filter((s) => s.at && !stillWritten(app.html, s.at)).length;
  const ask = (text: string) => { onClose(); onAsk(text); };
  const changeScreen = (n: string) => { if (onScreens) { onClose(); onScreens({ name: n }); } else ask(`On the ${n} screen, `); };
  const addScreen = () => { if (onScreens) { onClose(); onScreens({ add: true }); } else ask("Add a screen that shows "); };
  const starts = onScreens ? "Opens it beside your app" : STARTS;

  const start = async () => {
    run.current?.abort();
    const ctl = new AbortController();
    run.current = ctl;
    setState({ kind: "running" });
    let problems: string[];
    try {
      const result = await check(app.html, ctl.signal);
      problems = result.problems.filter((p) => p.severity !== "warn").map((p) => p.message);
      if (!result.run.passed && problems.length === 0) problems = ["The app did not start."];
    } catch (e) {
      problems = [e instanceof Error ? e.message : String(e)];
    }
    if (!ctl.signal.aborted) setState(problems.length > 0 ? { kind: "failed", problems } : { kind: "passed" });
  };

  return (
    <Sheet title={name} sub={version} label="About this app" scrim width={440} onClose={onClose}>
      <div class="bd-about">
        {face ? (
          <AppHero face={face}>
            <div class="bd-about-hero">
              <FaceTile face={face} size={52} />
              <div class="grow">
                {description.trim() && <p class="bd-about-say">{description}</p>}
                {onName && <Button size="sm" onClick={() => { onClose(); onName(); }}>Change name or icon</Button>}
              </div>
            </div>
          </AppHero>
        ) : description.trim() && <p class="bd-about-say">{description}</p>}
        {origin}
        {does.length > 0 && (
          <Section title="What you can do">
            <ul ref={lines} class="bd-about-list">{(all ? does : does.slice(0, SHOWN_LINES)).map((l) => <li key={l}>{l}</li>)}</ul>
            {does.length > SHOWN_LINES && <Button kind="ghost" size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${does.length}`}</Button>}
          </Section>
        )}
        <Section title={pictures && screens.length === 0 ? "Its screen" : "Its screens"}>
          {pictures ? (
            <Screens screens={screens} pictures={pictures} {...(onScreen ? { onScreen: (n: string) => { onClose(); onScreen(n); } } : {})}
              onChange={changeScreen} onAdd={addScreen} starts={starts} />
          ) : <>
          {screens.length > 0
            ? (
              <dl class="bd-about-kept">
                {screens.map((v) => <Part key={v.name} name={v.name} about={v.about} act="Change" title={`Change the ${v.name} screen`} onPress={() => changeScreen(v.name)} />)}
              </dl>
            )
            : <p class="muted">As the app grows, give a part of it a screen of its own.</p>}
          <Button size="sm" title={starts} onClick={addScreen}><Icon name="plus" size={14} />Add a screen</Button>
          </>}
        </Section>
        {kept.length > 0 && (
          <Section title="What it keeps">
            <dl class="bd-about-kept">
              {kept.map((k) => <List key={k.name} name={k.name} fields={k.fields} byHand={Boolean(onFields)} onPress={() => { if (onFields) { onClose(); onFields(k.name); } else ask(`In ${k.name}, also keep `); }} />)}
            </dl>
          </Section>
        )}
        {setup && (
          <Section title="Agent setup">
            <ul class="bd-about-rows">
              <li><Icon name="sliders" size={14} /><span><b>{setup.name}</b> — {setup.spec.about}</span></li>
              {setup.spec.stages?.length ? <li><Icon name="check" size={14} /><span>Canvas stages: {setup.spec.stages.map((s) => s.label).join(" → ")}</span></li> : null}
              {setup.spec.controls?.length ? <li><Icon name="check" size={14} /><span>Live controls: {setup.spec.controls.map((c) => c.label).join(", ")}</span></li> : null}
              {typeof setup.kit?.name === "string" && setup.kit.name.trim() ? <li><Icon name="grid" size={14} /><span>Canvas board kit: {setup.kit.name}</span></li> : null}
            </ul>
            <div class="bd-about-offers">
              <Button size="sm" title={STARTS} onClick={() => ask("In this Agent setup, change the stages or controls so that ")}>Change stages or controls</Button>
              <Button size="sm" title={STARTS} onClick={() => ask("In this Agent setup, update the Canvas board kit look to ")}>Change Canvas look</Button>
            </div>
          </Section>
        )}
        <Section title="In Mini">
          {now.length > 0
            ? <ul class="bd-about-rows">{now.map((s) => <li key={s}><Icon name="check" size={14} /><span>{s}</span></li>)}</ul>
            : <p class="muted">It opens like any other app. It can do more:</p>}
          {offers.length > 0 && (
            <div class="bd-about-offers">
              {offers.map((o) => <Button key={o.key} size="sm" title="Writes this in the chat. You send it." onClick={() => ask(o.ask)}><Icon name="plus" size={14} />{o.label}</Button>)}
            </div>
          )}
        </Section>
        {onTour && (
          <Section title="For new people">
            <div class="bd-about-acts">
              <div class="bd-about-act">
                <div>
                  <b>{tour?.off ? "No tour" : "A short tour"}</b>
                  <span class="muted">{tour?.off ? "People who open it for the first time are not shown around." : lostSteps ? `${lostSteps === 1 ? "One step points" : `${lostSteps} steps point`} at a part the app no longer has, so people skip ${lostSteps === 1 ? "it" : "them"}.` : "Shown once, when someone opens an app you shared for the first time."}</span>
                </div>
                <Button size="sm" label="See or change the tour" onClick={() => { onClose(); onTour(); }}>{tour?.off ? "Change" : "See it"}</Button>
              </div>
            </div>
          </Section>
        )}
        <Section title="What it can use">
          {reach.length === 0
            ? <p class="muted">Nothing outside the app itself.</p>
            : (
              <ul class="bd-about-rows">
                {reach.map((r) => <li key={r.id}><Icon name={r.asks ? "shield" : "check"} size={14} /><span>{r.sentence}{r.asks && <span class="muted"> Mini asks you first.</span>}</span></li>)}
              </ul>
            )}
        </Section>
        <Section title="Check and keep">
          <div class="bd-about-acts">
            <div class="bd-about-act">
              <div role="status">
                <b>{state.kind === "running" ? "Checking the app…" : state.kind === "passed" ? "No problems found" : state.kind === "failed" ? "It has a problem" : "Check that it works"}</b>
                {state.kind === "failed"
                  ? <ul class="bd-about-list">{problemLines(state.problems).slice(0, 3).map((p) => <li key={p.words} title={p.exact}>{p.words}</li>)}</ul>
                  : <span class="muted">{state.kind === "passed" ? "It started and its buttons ran without an error." : "Opens the app out of sight and looks for errors."}</span>}
              </div>
              {state.kind === "failed"
                ? <Button size="sm" onClick={() => ask(`Fix this: ${state.problems[0]}`)}>Ask for a fix</Button>
                : <Button size="sm" disabled={state.kind === "running"} onClick={() => { void start(); }}>{state.kind === "passed" ? "Check again" : "Check"}</Button>}
            </div>
            <div class="bd-about-act">
              <div>
                <b>Download a copy</b>
                <span class="muted">A file you can keep, or add to another Mini.</span>
                {/* The sheet is modal, so a screen reader hears how it went from here and not from the message beside the sheet. */}
                <span class="sr-only" role="status">{downloaded ? `${downloaded.text}. ${downloaded.sub}` : ""}</span>
              </div>
              <BusyButton size="sm" busy={downloading} busyLabel="Making the file…" onClick={onDownload}>Download</BusyButton>
            </div>
          </div>
        </Section>
      </div>
    </Sheet>
  );
}
