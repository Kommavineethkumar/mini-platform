import { BusyButton, Button, Icon, Sheet } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SmokeResult } from "../core/app/smoke";
import type { AppFace } from "../core/appIcon";
import { inMini, keptThings, reachOf, screensOf, whatItDoes } from "../core/appDetails";
import type { AppDraft } from "../core/types";
import { FaceTile } from "./AppFace";
import { useFolds } from "./motion";
import type { DownloadSaid } from "./useDownload";

// More › About this app (docs/design/builder-no-code.md, part 2): one sheet that answers what the app does, what it keeps, what
// it does in Mini and what it can use, with the few things a person may want to do about it. It takes the place of four studio
// panes for an app made by describing it; the panes themselves are still there under Code, for developers.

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
  /** Opens the app out of sight and reports what went wrong (the same check Publish runs). */
  check: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  /** Write this in the chat box. Nothing is sent. */
  onAsk: (ask: string) => void;
  /** Save the app as a file. */
  onDownload: () => void;
  /** The file is being made, or how that went. The message itself shows over the working screen (ui/useDownload.tsx). */
  downloading?: boolean;
  downloaded?: DownloadSaid | null;
  /** Opens Name and icon. */
  onName?: () => void;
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

/** What the app is, what it keeps, what it does in Mini, what it can use, a check and a copy to keep. */
export function AppDetails({ name, face, version, description, app, check, onAsk, onDownload, downloading = false, downloaded, onName, onClose }: AppDetailsProps) {
  const [state, setState] = useState<Check>({ kind: "idle" });
  const [all, setAll] = useState(false);
  const fold = useFolds();
  const run = useRef<AbortController | null>(null);
  useEffect(() => () => run.current?.abort(), []);

  const does = whatItDoes(app);
  const screens = screensOf(app);
  const kept = keptThings(app);
  const { now, offers } = inMini(app);
  const reach = reachOf(app);
  const ask = (text: string) => { onClose(); onAsk(text); };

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
        {face && onName && (
          <div class="bd-about-id">
            <FaceTile face={face} size={44} />
            <Button size="sm" onClick={() => { onClose(); onName(); }}>Change name or icon</Button>
          </div>
        )}
        {description.trim() && <p class="bd-about-say">{description}</p>}
        {does.length > 0 && (
          <Section title="What you can do">
            <ul class="bd-about-list">{(all ? does : does.slice(0, SHOWN_LINES)).map((l) => <li key={l}>{l}</li>)}</ul>
            {does.length > SHOWN_LINES && <Button kind="ghost" size="sm" expanded={all} onClick={(e) => { fold((e.currentTarget as HTMLElement).previousElementSibling as HTMLElement | null, all, `:scope > li:nth-child(n+${SHOWN_LINES + 1})`); setAll(!all); }}>{all ? "Show less" : `Show all ${does.length}`}</Button>}
          </Section>
        )}
        <Section title="In Mini">
          {now.length > 0
            ? <ul class="bd-about-rows">{now.map((s) => <li key={s}><Icon name="check" size={14} /><span>{s}</span></li>)}</ul>
            : <p class="muted">It opens like any other app. It can do more:</p>}
          {offers.length > 0 && (
            <div class="bd-about-offers">
              {offers.map((o) => <Button key={o.key} size="sm" title="Writes this in the chat. You send it." onClick={() => ask(o.ask)}><Icon name="plus" size={13} />{o.label}</Button>)}
            </div>
          )}
        </Section>
        <Section title="Its screens">
          {screens.length > 0
            ? (
              <dl class="bd-about-kept">
                {screens.map((v) => <Part key={v.name} name={v.name} about={v.about} act="Change" title={`Change the ${v.name} screen`} onPress={() => ask(`On the ${v.name} screen, `)} />)}
              </dl>
            )
            : <p class="muted">As the app grows, give a part of it a screen of its own.</p>}
          <Button size="sm" title={STARTS} onClick={() => ask("Add a screen that shows ")}><Icon name="plus" size={13} />Add a screen</Button>
        </Section>
        {kept.length > 0 && (
          <Section title="What it keeps">
            <dl class="bd-about-kept">
              {kept.map((k) => <Part key={k.name} name={k.name} about={k.fields} act="Add a detail" title={`Keep one more detail in ${k.name}`} onPress={() => ask(`In ${k.name}, also keep `)} />)}
            </dl>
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
          <div class="bd-about-act">
            <div role="status">
              <b>{state.kind === "running" ? "Checking the app…" : state.kind === "passed" ? "No problems found" : state.kind === "failed" ? "It has a problem" : "Check that it works"}</b>
              {state.kind === "failed"
                ? <ul class="bd-about-list">{state.problems.slice(0, 3).map((p) => <li key={p}>{p}</li>)}</ul>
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
        </Section>
      </div>
    </Sheet>
  );
}
