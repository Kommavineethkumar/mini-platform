// The sandbox Test Bench: fire a bot once against a copy of its world and read what it would do. Which trigger took
// the event (or why none did), the prompt it was given, the writes it would make, how its working memory would change,
// the handoffs that would follow, and whether a saved test case's expectations held. Nothing real changes.
import { Button, Checkbox, Chip, EmptyPanel, Icon, IconButton, NumberField, Select, Spinner } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { BOT_LIMITS } from "../../core/bot-limits";
import { MAX_BOT_TEST_CASES } from "../../core/bot-pack";
import type { BotTestCase, BotTestInput, BotTestOutput, Conversation } from "../../core/types";
import { kTokens, preciseDur } from "../common";
import type { Controller, UiState } from "../controller";
import { Confirm } from "./Confirm";
import { errText, runSandbox, saveBotTestCases, testCaseOf, untestable } from "./actions";
import { CodeBox, parseList } from "./Workflow";

export interface BenchSeed { n: number; input: Omit<BotTestInput, "botId">; note?: string }

const json = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v, null, 2) ?? String(v));
const one = (v: unknown) => (v === undefined ? "(not set)" : typeof v === "string" ? v : JSON.stringify(v));

/** What a sandbox run reported, section by section. */
export function BenchOutput({ out }: { out: BotTestOutput }) {
  const tokens = out.metrics.tokens.inputTokens + out.metrics.tokens.outputTokens;
  return (
    <div class="bsx-out" data-status={out.status}>
      <div class={`bsx-verdict ${out.triggerMatched ? "ok" : "warn"}`} data-matched={String(out.triggerMatched)}>
        <Icon name={out.triggerMatched ? "check" : "filter"} size={14} />
        <span>{out.triggerMatched
          ? <>Trigger matched{out.triggerLabel ? <>: <b>{out.triggerLabel}</b></> : " (ad-hoc firing)"}</>
          : <>Skipped{out.triggerLabel ? <> <b>{out.triggerLabel}</b></> : ""}: {out.filterReason ?? "no trigger took this firing"}</>}</span>
        <Chip>Sandbox</Chip>
      </div>
      {out.error && <div class="bs-error" role="alert">{out.error}</div>}
      <dl class="bsx-metrics" aria-label="Test metrics">
        <div><dt>Status</dt><dd>{out.status}</dd></div>
        <div><dt>Duration</dt><dd>{preciseDur(out.metrics.durationMs)}</dd></div>
        <div><dt>Steps</dt><dd>{out.metrics.steps}</dd></div>
        <div><dt>Tokens</dt><dd>{kTokens(tokens)}</dd></div>
        {out.triage && <div><dt>Model</dt><dd>{out.triage.finalModel ?? out.triage.triageModel ?? "default"}{out.triage.escalated ? " (escalated)" : ""}</dd></div>}
      </dl>
      {out.triage?.escalated && <div class="hint">Escalated from {out.triage.triageModel ?? "the check-in model"}{out.triage.reason ? `: ${out.triage.reason}` : ""}.</div>}
      {out.assertions && (
        <section class="bsx-sec" aria-label="Assertions" data-passed={String(out.assertions.passed)}>
          <div class="bs-card-title">Expectations<Chip tone={out.assertions.passed ? "ok" : "danger"}>{out.assertions.passed ? "Passed" : "Failed"}</Chip></div>
          <ul class="bsx-checks">
            {out.assertions.checks.map((k, i) => <li key={i} class={k.ok ? "ok" : "bad"}><Icon name={k.ok ? "check" : "x"} size={12} />{k.label}{k.detail ? <span class="muted"> — {k.detail}</span> : null}</li>)}
          </ul>
        </section>
      )}
      {out.renderedPrompt && (
        <section class="bsx-sec" aria-label="Rendered prompt">
          <div class="bs-card-title">Rendered prompt</div>
          <CodeBox label="Rendered prompt">{out.renderedPrompt}</CodeBox>
        </section>
      )}
      {out.text && (
        <section class="bsx-sec" aria-label="Answer">
          <div class="bs-card-title">Answer</div>
          <div class="bsx-answer">{out.text}</div>
        </section>
      )}
      <section class="bsx-sec" aria-label="Simulated writes">
        <div class="bs-card-title">Simulated writes{out.proposedMutations.length ? <Chip tone="warn">{out.proposedMutations.length}</Chip> : null}</div>
        {out.proposedMutations.length ? (
          <ul class="bsx-list">
            {out.proposedMutations.map((m) => (
              <li key={m.stepId} class="bsx-mutation">
                <div><b>{m.title}</b> <code>{m.action}</code> <span class="muted">not sent</span></div>
                <pre class="bsx-mem-value">{json(m.input)}</pre>
              </li>
            ))}
          </ul>
        ) : <div class="muted">It would write or send nothing.</div>}
      </section>
      <section class="bsx-sec" aria-label="Working memory changes">
        <div class="bs-card-title">Working memory changes</div>
        {out.stateDiff.changedKeys.length ? (
          <ul class="bsx-list">
            {out.stateDiff.changedKeys.map((k) => (
              <li key={k} class="bsx-diff" data-key={k}><code>{k}</code><span class="bsx-before">{one(out.stateDiff.before[k])}</span><Icon name="right" size={12} /><span class="bsx-after">{one(out.stateDiff.after[k])}</span></li>
            ))}
          </ul>
        ) : <div class="muted">Its working memory would stay as it is.</div>}
        <div class="hint">The bot's real memory was not touched.</div>
      </section>
      {out.handoffPreview.length > 0 && (
        <section class="bsx-sec" aria-label="Handoff preview">
          <div class="bs-card-title">Handoffs</div>
          <ul class="bsx-list">
            {out.handoffPreview.map((h) => (
              <li key={h.ruleId} class="bsx-handoff" data-fire={String(h.wouldFire)}>
                <Chip tone={h.wouldFire ? "ok" : "neutral"}>{h.wouldFire ? "Would fire" : "Would not fire"}</Chip>
                <span>to {h.targetBotTitle ?? "a bot that is gone"}{h.reason ? <span class="muted"> — {h.reason}</span> : null}</span>
                {h.wouldFire && h.renderedPrompt && <pre class="bsx-mem-value">{h.renderedPrompt}</pre>}
              </li>
            ))}
          </ul>
        </section>
      )}
      {out.trace.length > 0 && (
        <details class="ag-fold bsx-sec bsx-trace">
          <summary>Step trace ({out.trace.length})</summary>
          <ol class="bsx-list">
            {out.trace.map((t) => <li key={t.stepId}><b>{t.title}</b>{t.action ? <> <code>{t.action}</code></> : null} <span class="muted">{t.status}{t.simulated ? " · simulated" : ""} · {preciseDur(t.durationMs)}</span>{t.summary ? <div class="muted">{t.summary}</div> : null}</li>)}
          </ol>
        </details>
      )}
    </div>
  );
}

export function TestBench({ c, s, conv, seed, onChanged }: { c: Controller; s: UiState; conv: Conversation; seed?: BenchSeed; onChanged?: () => void }) {
  const triggers = conv.botTriggers ?? [];
  const cases = conv.botTestCases ?? [];
  const [draft, paintDraft] = useState({ triggerId: "", event: "", payload: "", prompt: "" });
  const latestDraft = useRef(draft);
  const setDraft = (next: typeof draft) => {
    latestDraft.current = next;
    paintDraft(next);
  };
  const edit = (field: keyof typeof draft, value: string) => setDraft({ ...latestDraft.current, [field]: value });
  const { triggerId, event, payload, prompt } = draft;
  const [out, setOut] = useState<BotTestOutput | undefined>();
  const [ran, setRan] = useState("");
  const [resultDraft, setResultDraft] = useState<typeof draft>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [caseDraft, paintCaseDraft] = useState({ name: "", contains: "", lacks: "", maxSteps: "", noWrites: false });
  const latestCase = useRef(caseDraft);
  const setCase = <K extends keyof typeof caseDraft>(key: K, value: (typeof caseDraft)[K]) => {
    latestCase.current = { ...latestCase.current, [key]: value };
    paintCaseDraft(latestCase.current);
  };
  const { name, contains, lacks, maxSteps, noWrites } = caseDraft;
  const [asking, setAsking] = useState<{ botId: string; test: BotTestCase }>();
  const [results, setResults] = useState<Record<string, boolean>>({});
  const abort = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    if (!seed) return;
    const i = seed.input;
    setDraft({ triggerId: i.triggerId ?? "", event: i.event ?? "", payload: i.payload === undefined ? "" : json(i.payload), prompt: i.prompt ?? "" });
    setOut(undefined);
    setError("");
    setNote(seed.note ?? "");
  }, [seed?.n]);
  const validatePayload = (value: string) => {
    if (!value.trim()) return "";
    try {
      const v: unknown = JSON.parse(value);
      return !v || typeof v !== "object" || Array.isArray(v) ? "The sample must be a JSON object." : "";
    } catch {
      return "The sample is not valid JSON.";
    }
  };
  const payloadError = validatePayload(payload);
  const formInput = ({ triggerId, event, payload, prompt }: typeof draft): Omit<BotTestInput, "botId"> => ({
    ...(triggerId ? { triggerId } : event.trim() ? { event: event.trim() } : {}),
    ...(payload.trim() ? { payload } : {}),
    ...(prompt.trim() ? { prompt: prompt.trim() } : {}),
  });
  const inFlight = useRef(false);
  const exclusively = async (fn: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try { await fn(); }
    finally { inFlight.current = false; setBusy(false); }
  };
  const fire = async (input: Omit<BotTestInput, "botId">, label: string, signal: AbortSignal, testedDraft?: typeof draft): Promise<BotTestOutput | undefined> => {
    const current = () => !signal.aborted && (!testedDraft || latestDraft.current === testedDraft);
    try {
      const res = await runSandbox(c, conv, input, signal);
      if (!current()) return undefined;
      setOut(res);
      setRan(label);
      setResultDraft(testedDraft);
      return res;
    } catch (e) {
      if (current()) setError(errText(e));
      return undefined;
    }
  };
  const test = (run: (signal: AbortSignal) => Promise<unknown>) => exclusively(async () => {
    const ac = new AbortController();
    abort.current = ac;
    setError("");
    setNote("");
    try {
      await run(ac.signal);
      if (ac.signal.aborted) setNote("Test stopped.");
    } finally {
      abort.current = undefined;
    }
  });
  const run = () => {
    if (inFlight.current) return;
    const current = latestDraft.current;
    if (validatePayload(current.payload)) return;
    const input = formInput(current);
    if (!input.triggerId && !input.event && !input.prompt) { setError("Pick a trigger, or enter an event topic or a prompt."); return; }
    void test(signal => fire(input, "", signal, current));
  };
  const runCase = async (t: BotTestCase, signal: AbortSignal) => {
    const res = await fire({ testCaseId: t.id }, t.label, signal);
    if (res?.assertions) setResults((r) => ({ ...r, [t.id]: res.assertions!.passed }));
    return res;
  };
  const runAll = () => test(async (signal) => {
    let passed = 0, failed = 0;
    for (const t of cases) {
      if (signal.aborted) return;
      const res = await runCase(t, signal);
      if (!res) return;
      if (res.status === "error" || res.assertions?.passed === false) failed++;
      else if (res.status === "done" && res.assertions?.passed === true) passed++;
    }
    if (signal.aborted) return;
    const unverified = cases.length - passed - failed;
    setNote(unverified ? `${passed} passed, ${failed} failed, ${unverified} unverified.`
      : failed ? `${failed} of ${cases.length} test cases failed.` : `All ${cases.length} test cases passed.`);
  });
  const store = async (next: BotTestCase[], done: string): Promise<boolean> => {
    setError("");
    try {
      await saveBotTestCases(c, conv.id, next, cases);
      setResults((r) => Object.fromEntries(Object.entries(r).filter(([id]) => {
        const was = cases.find((t) => t.id === id);
        const now = next.find((t) => t.id === id);
        return !!was && !!now && JSON.stringify(was) === JSON.stringify(now);
      })));
      setNote(done);
      onChanged?.();
      return true;
    } catch (e) {
      const m = errText(e);
      setError(/active or interrupted run/i.test(m) ? `${conv.title} is busy right now. Save again when it is idle.` : m);
      return false;
    }
  };
  const saveCase = () => {
    if (inFlight.current) return;
    const reviewedCase = latestCase.current;
    const { name, contains, lacks, maxSteps, noWrites } = reviewedCase;
    if (!name.trim()) { setError("Name the test case."); return; }
    const current = latestDraft.current;
    const problem = validatePayload(current.payload);
    if (problem) { setError(problem); return; }
    const input = formInput(current);
    if (!input.triggerId && !input.event && !input.prompt) { setError("Pick a trigger, or enter an event topic or a prompt."); return; }
    const steps = Number(maxSteps);
    if (maxSteps.trim() && (!Number.isSafeInteger(steps) || steps < 1)) {
      setError("Use a whole number of at least 1 for the step limit, or leave it blank.");
      return;
    }
    const expect: NonNullable<BotTestCase["expect"]> = {
      ...(parseList(contains).length ? { contains: parseList(contains) } : {}),
      ...(parseList(lacks).length ? { notContains: parseList(lacks) } : {}),
      ...(maxSteps.trim() ? { maxSteps: steps } : {}),
      ...(noWrites ? { noMutations: true } : {}),
    };
    const made = testCaseOf(name, input, expect, cases);
    const replaces = cases.some((t) => t.id === made.id);
    if (!replaces && cases.length >= MAX_BOT_TEST_CASES) { setError(`A bot keeps at most ${MAX_BOT_TEST_CASES} test cases.`); return; }
    void exclusively(async () => {
      const saved = await store(replaces ? cases.map((t) => (t.id === made.id ? made : t)) : [...cases, made], `Saved test case “${made.label}”.`);
      if (saved && latestCase.current === reviewedCase) setCase("name", "");
    });
  };
  const picked = triggers.find((t) => t.id === triggerId);
  const outside = untestable(s, conv);
  return (
    <div class="bsx-bench">
      <section class="bs-card" aria-label="Sandbox test bench">
        <div class="bs-card-title"><Icon name="shield" size={14} />Sandbox test bench<span class="muted">Nothing it writes or sends leaves the sandbox</span></div>
        {outside && <div class="bsx-verdict warn" role="note"><Icon name="shield" size={14} /><span>{conv.title} runs on {outside.name ?? outside.id}, which works with its own tools. Mini can't hold those back in a test. Choose another model for {conv.title} to test it.</span></div>}
        <div class="bs-fields">
          <Select label="Fire as" value={triggerId} options={[{ value: "", label: "Ad-hoc event or prompt" }, ...triggers.map((t) => ({ value: t.id, label: `${t.label}${t.enabled ? "" : " (off)"}` }))]} onChange={(v) => { edit("triggerId", v); setError(""); }} />
          {!triggerId && <div><label class="lbl">Event topic (optional)<input class="inp" value={event} maxLength={BOT_LIMITS.eventTopic} placeholder="deploy.finished" onInput={(e) => edit("event", e.currentTarget.value)} /></label></div>}
        </div>
        {picked?.filter && <div class="hint">This trigger only takes events where {Object.entries(picked.filter).map(([k, v]) => `${k}=${v}`).join(", ")}.</div>}
        <textarea class="inp bs-payload" rows={4} spellcheck={false} aria-label="Test sample data" aria-invalid={!!payloadError || undefined} value={payload} placeholder={'Sample data (optional JSON), such as { "status": "failed", "branch": "main" }'} onInput={(e) => { edit("payload", e.currentTarget.value); setError(""); }} />
        {payloadError && <div class="bs-error" role="alert">{payloadError}</div>}
        <textarea class="inp" rows={2} aria-label="Test prompt override" value={prompt} maxLength={BOT_LIMITS.triggerPrompt} placeholder={triggerId ? "Prompt override (optional). Given, it runs even when the trigger's filter would skip." : "What to tell the bot (needed without an event topic)"} onInput={(e) => { edit("prompt", e.currentTarget.value); setError(""); }} />
        <div class="bs-row">
          <Button kind="primary" icon="play" disabled={busy || !!payloadError || !!outside} onClick={run}>{busy ? "Testing…" : "Run sandbox test"}</Button>
          <Button icon="stop" disabled={!busy || !abort.current} onClick={() => abort.current?.abort()}>Stop test</Button>
          {busy && <Spinner size={12} />}
        </div>
        {note && <div class="bs-ok" role="status">{note}</div>}
        {error && <div class="bs-error" role="alert">{error}</div>}
        <fieldset class="bs-group bs-add">
          <legend class="lbl">Save as a regression test case</legend>
          <div class="bs-fields">
            <div><label class="lbl">Name<input class="inp" value={name} maxLength={120} placeholder="Failed deploy on main" onInput={(e) => setCase("name", e.currentTarget.value)} /></label></div>
            <div><label class="lbl">Answer must contain<input class="inp" value={contains} placeholder="rollback, main" onInput={(e) => setCase("contains", e.currentTarget.value)} /></label></div>
            <div><label class="lbl">Answer must not contain<input class="inp" value={lacks} placeholder="all clear" onInput={(e) => setCase("lacks", e.currentTarget.value)} /></label></div>
            <div><NumberField label="At most this many steps" min={1} step={1} steppers={false} placeholder="No limit" value={maxSteps.trim() === "" || !Number.isFinite(Number(maxSteps)) ? null : Number(maxSteps)} onInput={(v) => setCase("maxSteps", v === null ? "" : String(v))} /></div>
          </div>
          <Checkbox checked={noWrites} onChange={value => setCase("noWrites", value)} label="Must not write or send anything" />
          <div class="bs-row"><Button size="sm" icon="bookmark" disabled={busy} onClick={saveCase}>Save test case</Button><span class="muted">{cases.length} of {MAX_BOT_TEST_CASES} saved</span></div>
        </fieldset>
      </section>
      <section class="bs-card" aria-label="Test cases">
        <div class="bs-card-title">Regression test cases{cases.length > 1 ? <Button size="sm" kind="ghost" icon="play" disabled={busy || !!outside} onClick={() => void runAll()}>Run all cases</Button> : null}</div>
        {cases.length ? (
          <ul class="bsx-list">
            {cases.map((t) => (
              <li class="bsx-case" key={t.id} data-case={t.id}>
                <span class="bd-text">
                  <span class="bd-t">{t.label}</span>
                  <span class="bd-s">{[
                    t.triggerId ? `trigger ${triggers.find((x) => x.id === t.triggerId)?.label ?? "that is gone"}` : t.event ? `event ${t.event}` : "ad-hoc prompt",
                    t.expect?.contains?.length ? `contains ${t.expect.contains.join(", ")}` : "",
                    t.expect?.notContains?.length ? `lacks ${t.expect.notContains.join(", ")}` : "",
                    t.expect?.maxSteps ? `≤ ${t.expect.maxSteps} steps` : "",
                    t.expect?.noMutations ? "no writes" : "",
                  ].filter(Boolean).join(" · ")}</span>
                </span>
                {t.id in results && <Chip tone={results[t.id] ? "ok" : "danger"}>{results[t.id] ? "Passed" : "Failed"}</Chip>}
                <Button size="sm" icon="play" label={`Run test case: ${t.label}`} disabled={busy || !!outside} onClick={() => void test(signal => runCase(t, signal))}>Run case</Button>
                <IconButton icon="trash" label={`Delete test case: ${t.label}`} disabled={busy} onClick={() => setAsking({ botId: conv.id, test: t })} />
              </li>
            ))}
          </ul>
        ) : <EmptyPanel size="compact" icon={null} title="No test cases yet." body={<>Run a test, then save it to check {conv.title} the same way after every change.</>} />}
      </section>
      {asking && (
        <Confirm
          title={`Delete the test "${asking.test.label}"?`}
          body="It will no longer be checked after changes. This cannot be undone."
          confirmLabel="Delete test"
          onCancel={() => setAsking(undefined)}
          onConfirm={() => exclusively(async () => {
            const t = asking.test;
            setAsking(undefined);
            const current = cases.find(x => x.id === t.id);
            if (asking.botId !== conv.id || !current || JSON.stringify(current) !== JSON.stringify(t)) {
              setError("This test case changed. Review it again before deleting.");
              return;
            }
            await store(cases.filter((x) => x.id !== t.id), `Deleted “${t.label}”.`);
          })}
        />
      )}
      <section class="bs-card bsx-bench-out" aria-label="Sandbox result">
        <div class="visually-hidden" role="status">{busy ? "Running in the sandbox…" : out ? `Sandbox test finished. ${out.triggerMatched ? "Trigger matched" : "Skipped"}, status ${out.status}${out.assertions ? `, expectations ${out.assertions.passed ? "passed" : "failed"}` : ""}.` : ""}</div>
        <div class="bs-card-title">Sandbox result{ran ? <span class="muted">{ran}</span> : null}</div>
        {out && (!resultDraft || resultDraft === draft) ? <BenchOutput out={out} /> : <div class="muted">{busy ? "Running in the sandbox…" : s.sessions[conv.id]?.running ? `${conv.title} is running for real right now; a sandbox test does not disturb it.` : "Run a test to see the trigger match, the prompt, simulated writes, memory changes and handoffs."}</div>}
      </section>
    </div>
  );
}
