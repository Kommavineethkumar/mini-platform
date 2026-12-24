import { Button, Icon, Sheet } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { SmokeResult } from "../core/app/smoke";
import { inMini, keptThings, reachOf, screensOf, whatItDoes } from "../core/appDetails";
import type { AppDraft } from "../core/types";

// More › About this app (docs/design/builder-no-code.md, part 2): one sheet that answers what the app does, what it keeps, what
// it does in Mini and what it can use, with the few things a person may want to do about it. It takes the place of four studio
// panes for an app made by describing it; the panes themselves are still there under Code, for developers.

/** The most plan lines shown before "Show all". */
const SHOWN_LINES = 6;

type Check = { kind: "idle" } | { kind: "running" } | { kind: "passed" } | { kind: "failed"; problems: string[] };

export interface AppDetailsProps {
  name: string;
  /** "Version 3". */
  version: string;
  description: string;
  app: AppDraft;
  /** Opens the app out of sight and reports what went wrong (the same check Publish runs). */
  check: (html: string, signal: AbortSignal) => Promise<SmokeResult>;
  /** Write this in the chat box. Nothing is sent. */
  onAsk: (ask: string) => void;
  /** Save the app as a file. Rejects with a sentence for the person when it cannot. */
  onDownload: () => Promise<void>;
  onClose: () => void;
}

function Section({ title, children }: { title: string; children: ComponentChildren }) {
  return <section class="bd-about-part"><h3>{title}</h3>{children}</section>;
}

/** What the app is, what it keeps, what it does in Mini, what it can use, a check and a copy to keep. */
export function AppDetails({ name, version, description, app, check, onAsk, onDownload, onClose }: AppDetailsProps) {
  const [state, setState] = useState<Check>({ kind: "idle" });
  const [all, setAll] = useState(false);
  const [saveNote, setSaveNote] = useState<string | null>(null);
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
        {description.trim() && <p class="bd-about-say">{description}</p>}
        {does.length > 0 && (
          <Section title="What you can do">
            <ul class="bd-about-list">{(all ? does : does.slice(0, SHOWN_LINES)).map((l) => <li key={l}>{l}</li>)}</ul>
            {does.length > SHOWN_LINES && <Button kind="ghost" size="sm" expanded={all} onClick={() => setAll(!all)}>{all ? "Show less" : `Show all ${does.length}`}</Button>}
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
        {screens.length > 0 && (
          <Section title="Its screens">
            <dl class="bd-about-kept">
              {screens.map((v) => <div key={v.name}><dt>{v.name}</dt><dd>{v.about}</dd></div>)}
            </dl>
          </Section>
        )}
        {kept.length > 0 && (
          <Section title="What it keeps">
            <dl class="bd-about-kept">
              {kept.map((k) => <div key={k.name}><dt>{k.name}</dt><dd>{k.fields}</dd></div>)}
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
              <span class="muted" role={saveNote ? "alert" : undefined}>{saveNote ?? "A file you can keep, or add to another Mini."}</span>
            </div>
            <Button size="sm" onClick={() => { setSaveNote(null); onDownload().catch((e: unknown) => setSaveNote(e instanceof Error ? e.message : String(e))); }}>Download</Button>
          </div>
        </Section>
      </div>
    </Sheet>
  );
}
