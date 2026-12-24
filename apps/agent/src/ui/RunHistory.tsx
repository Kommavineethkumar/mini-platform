// "What it did" on a run's page: the run told in plain lines (run/history.ts), each with its time and its cost, and each
// opening to the steps behind it. With it, the two things a person can do with the record: save it as a file a developer
// can run again offline (core/run-recording.ts), and delete it. Everything technical is folded below (RunView.tsx).
import { Button, Icon } from "@mini/kit";
import { useEffect, useMemo, useState } from "preact/hooks";
import { recordingOf } from "../core/run-recording";
import { redactRun } from "../core/redact-run";
import { readHookLog, type HookLogEntry } from "../core/hook-log";
import type { Run, Step } from "../core/types";
import { stepTitleWords } from "../core/virtual-names";
import { Confirm } from "./bots/Confirm";
import { dur, toast } from "./common";
import type { Controller } from "./controller";
import { downloadText } from "./export";
import { hookBy, hookDid } from "./hookWords";
import { onToNew } from "./keyFocus";
import { shownMasked, stepTitleMasked } from "./numbersShown";
import { StepList } from "./parts";
import { historyOf, type HistoryKind, type HistoryLine } from "./run/history";
import { isLiveRun, useNow } from "./run/RunClock";
import { runTrace } from "./trace-export";
import "./runHistory.css";

const ICON: Record<HistoryKind, string> = { looked: "search", did: "edit", asked: "chat", helper: "agent", check: "shield", said: "chat", you: "chat", warning: "warn", tidied: "layers", answer: "check" };
/** How many lines a long run shows before the rest wait behind a press. */
const FEW = 40;

/** Words from the run as they may be shown: card and account numbers masked, passwords and keys taken out. */
const shown = (text: string): string => String(redactRun(shownMasked(text)));
/** A step's title. It is read against its own input, so a number the title was cut through is hidden too. */
const titleShown = (s: Step): string => shown(stepTitleMasked({ ...s, title: stepTitleWords(s) }));
const hidden = new WeakMap<Step, Step>();
/** A step whose input, output and error show no password or key. The same object for the same step, so a row keeps its state. */
export function stepShown(s: Step): Step {
  const had = hidden.get(s);
  // A live step is changed in place: it is read again each time.
  if (had && s.endedAt !== undefined) return had;
  const next = { ...s, title: titleShown(s), ...(s.input === undefined ? {} : { input: redactRun(s.input) }), ...(s.output === undefined ? {} : { output: redactRun(s.output) }), ...(s.error ? { error: shown(s.error) } : {}) };
  hidden.set(s, next);
  return next;
}

const money = (usd: number, about: boolean): string => (usd >= 0.01 ? `${about ? "about " : ""}$${usd.toFixed(2)}` : usd > 0 ? "under $0.01" : "");

/** What the automatic checks did, read again when the run ends. */
function useChecks(c: Controller, run: Run): readonly HookLogEntry[] {
  const [log, setLog] = useState<readonly HookLogEntry[]>([]);
  useEffect(() => {
    let live = true;
    void c.hooks?.log?.().then((l) => { if (live) setLog(readHookLog(l).filter((e) => e.runId === run.id)); }, () => {});
    return () => { live = false; };
  }, [c, run.id, run.status, run.cleared]);
  return log;
}

function Line({ c, run, line }: { c: Controller; run: Run; line: HistoryLine }) {
  const [open, setOpen] = useState(false);
  const price = line.usd >= 0.01 ? `$${line.usd.toFixed(2)}` : "";
  const time = line.ms >= 1000 || line.steps.length ? dur(line.ms) : "";
  const meta = [time, price].filter(Boolean).join(" · ");
  const body = (
    <>
      <span class="rh-icon" aria-hidden="true"><Icon name={line.bad ? "warn" : ICON[line.kind]} size={14} /></span>
      <span class="rh-words">
        <span>{line.words}</span>
        {line.note && <span class="rh-note">{line.note}</span>}
      </span>
      {meta && <span class="rh-meta num">{meta}</span>}
    </>
  );
  return (
    <li class="rh-line" data-kind={line.kind} data-bad={line.bad ? "" : undefined} data-live={line.live ? "" : undefined}>
      {line.steps.length
        ? <button type="button" class="rh-row" aria-expanded={open} onClick={() => setOpen(!open)}>{body}<span class="rh-chev" aria-hidden="true"><Icon name={open ? "down" : "right"} size={12} /></span></button>
        : <div class="rh-row">{body}</div>}
      {open && <div class="steps rh-steps"><StepList steps={line.steps.map(stepShown)} run={run} c={c} trace /></div>}
    </li>
  );
}

export function RunHistory({ c, run }: { c: Controller; run: Run }) {
  const live = isLiveRun(run);
  const now = useNow(live);
  const checks = useChecks(c, run);
  const [all, setAll] = useState(false);
  const runs = c.state.runs;
  const actions = c.state.actions;
  const h = useMemo(() => historyOf(run, {
    dur, text: shown,
    title: titleShown,
    check: (e) => `${hookBy(e)}: ${hookDid(e, actions).replace(/^./, (x) => x.toLowerCase())}`,
  }, now, checks, runs), [run, checks, actions, runs, live ? now : 0, live ? run.steps.length : 0]);
  const cost = money(h.usd, h.about);
  const lines = all ? h.lines : h.lines.slice(-FEW);
  const earlier = h.lines.length - lines.length;
  return (
    <section class="rh" aria-label="What it did">
      <p class="rh-head">{h.headline}{cost && ` It cost ${cost}.`}</p>
      {run.cleared
        ? <p class="muted rh-gone">You deleted the details of this run. Its answer, time and cost are still here.</p>
        : h.lines.length > 0 && (
          <>
            {earlier > 0 && <Button size="sm" kind="ghost" onClick={(e) => { onToNew(e, ".rh", "button.rh-row", 0); setAll(true); }}>Show {earlier} earlier</Button>}
            <ol class="rh-lines">{lines.map((l) => <Line key={l.key} c={c} run={run} line={l} />)}</ol>
          </>
        )}
    </section>
  );
}

/** The record as a file, and its deletion: at the end of the technical part. */
export function RunRecordActions({ c, run }: { c: Controller; run: Run }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [asking, setAsking] = useState(false);
  if (isLiveRun(run) || run.cleared) return null;
  const save = async () => {
    if (busy) return;
    setBusy(true);
    setNote("");
    try {
      const conv = await c.store.getConversation(run.rootConversationId ?? run.conversationId).catch(() => undefined);
      const recording = await recordingOf({
        run, history: conv?.history, contextWindow: conv?.context?.window, actions: c.state.actions, agent: (c.init as { app?: { version?: string } } | undefined)?.app?.version,
        output: async (ref) => { const doc = await c.store.kv.get<{ text?: unknown }>(ref); return typeof doc?.text === "string" ? doc.text : undefined; },
        helper: (id) => c.store.getRun(id, { readOnly: true }),
      });
      const day = new Date(run.startedAt).toISOString().slice(0, 10);
      const ok = downloadText(`mini-run-${day}-${run.id.replace(/[^A-Za-z0-9]/g, "").slice(-6)}.json`, JSON.stringify(recording, null, 1), "application/json");
      setNote(ok ? "Saved as a file on this computer." : "Could not save the file here.");
    } catch {
      setNote("Could not read this run to save it.");
    } finally { setBusy(false); }
  };
  return (
    <div class="rh-record">
      <div class="rh-record-row">
        <Button size="sm" icon="download" disabled={busy} onClick={() => void save()}>Save for replay</Button>
        <Button size="sm" onClick={() => setNote(downloadText(`${run.id}.jsonl`, runTrace(run), "application/x-ndjson") ? "Saved as a file on this computer." : "Could not export the trace.")}>Export trace</Button>
        <Button size="sm" kind="ghost" icon="trash" onClick={() => setAsking(true)}>Delete details…</Button>
      </div>
      <p class="muted rh-note">A developer can replay the file without a model and without doing anything again. Passwords and card numbers are left out; other words from the run are in it.</p>
      <p class="muted rh-note" role="status">{note}</p>
      {asking && (
        <Confirm title="Delete the details of this run?" confirmLabel="Delete details"
          body="What each step read, wrote and sent is deleted from this list. The answer, the time and the cost stay. Going back in the chat can no longer undo what it did in other apps. The chat still remembers what it was told, and Mini’s Activity has its own list: delete the chat to remove the first. You cannot undo this."
          onConfirm={async () => {
            const next = await c.store.clearRunRecord(run.id);
            if (!next) throw new Error("Could not delete the details. The run may still be going, or be gone.");
            c.set({ runs: { ...c.state.runs, [next.id]: next } });
            setAsking(false);
            toast(c, "Details deleted");
          }}
          onCancel={() => setAsking(false)} />
      )}
    </div>
  );
}
