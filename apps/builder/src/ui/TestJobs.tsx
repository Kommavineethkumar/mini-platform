// What the app should do (docs/design/builder-tests.md): the tests that travel with it, in Test. Each says what a person can do with
// the app and whether that works; a press shows its steps. One can be taken away, and one more asked for in plain words.
import { useEffect, useState } from "preact/hooks";
import { Button, Icon, Spinner } from "@mini/kit";
import { hasTests, JOB_LIMITS, type JobResult, readTests, stepWords } from "../core/app/jobTests";
import type { Tester } from "./useTestFix";

const SIGN = { works: { icon: "check", tone: "ok", words: "Works" }, broken: { icon: "x", tone: "broken", words: "Doesn't work" }, unclear: { icon: "info", tone: "", words: "Could not be tried" } } as const;

export function TestJobs({ t, html }: { t: Tester; html: string }) {
  const tests = readTests(html), results = t.result?.jobs ?? [];
  const [open, setOpen] = useState<string | null>(null);
  const [words, setWords] = useState("");
  const [writing, setWriting] = useState(false);
  const [note, setNote] = useState("");
  useEffect(() => setNote(""), [html]);
  if (tests.length === 0 && !t.model) return null;
  const write = async (said?: string) => {
    if (writing || !t.free) return;
    setNote("");
    setWriting(true);
    const ok = await t.writeJobs(said).catch(() => false);
    setWriting(false);
    if (ok) setWords(""); else setNote("Nothing was added. “Chat and versions” says why.");
  };
  return (
    <section class="bd-tj" aria-labelledby="bd-tj-h">
      <h3 class="bd-tf-h" id="bd-tj-h">What it should do</h3>
      {tests.length > 0 ? (
        <ul class="bd-tf-items">
          {tests.map((x) => {
            const r = results.find((y) => y.job === x.job), on = open === x.job;
            return (
              <li key={x.job} class="bd-tf-item" data-on={on ? "true" : undefined}>
                <button type="button" class="bd-tf-pick" aria-expanded={on} onClick={() => setOpen(on ? null : x.job)}>
                  <Sign r={r} busy={t.testing !== null} />
                  <span class="bd-tf-words"><b>{x.job}</b><span class="muted small">{r ? SIGN[r.state].words : t.testing ? "Trying it" : "Not tried yet"}</span></span>
                </button>
                {on && (
                  <div class="bd-tf-more small">
                    <ol class="bd-tj-steps">{x.steps.map((s, i) => <li key={i} data-bad={r?.state === "broken" && r.at === i ? "true" : undefined}>{stepWords(s)}</li>)}</ol>
                    <Button size="sm" kind="ghost" disabled={!t.free} onClick={() => t.dropJob(x.job)} label={`Stop testing: ${x.job}`}>Stop testing this</Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : <p class="bd-tj-none muted small">{hasTests(html) ? "This app's tests can't be read. Builder can write them again." : "Builder can write tests for the main things this app does, and run them after every change."}</p>}
      {t.model && (tests.length === 0
        ? <div class="bd-tj-add"><Button size="sm" icon="wand" disabled={!t.free || writing} onClick={() => { void write(); }}>{writing ? "Writing tests" : "Write tests"}</Button></div>
        : tests.length < JOB_LIMITS.tests && (
          <form class="bd-tj-add" onSubmit={(e) => { e.preventDefault(); if (words.trim()) void write(words); }}>
            <input class="inp" value={words} onInput={(e) => setWords(e.currentTarget.value)} maxLength={200} autocomplete="off" aria-label="Something else it should do" placeholder="Something else it should do" disabled={writing} />
            {(words.trim() || writing) && <Button size="sm" type="submit" disabled={!t.free || writing}>{writing ? "Adding" : "Add"}</Button>}
          </form>
        ))}
      {note && <p class="bd-tf-note bad" role="status"><Icon name="warn" size={13} /> {note}</p>}
    </section>
  );
}

function Sign({ r, busy }: { r: JobResult | undefined; busy: boolean }) {
  if (!r) return <span class="bd-tf-sev" aria-hidden="true">{busy ? <Spinner size={12} label="" /> : <Icon name="list" size={13} />}</span>;
  return <span class={`bd-tf-sev ${SIGN[r.state].tone}`} aria-hidden="true"><Icon name={SIGN[r.state].icon} size={13} /></span>;
}
