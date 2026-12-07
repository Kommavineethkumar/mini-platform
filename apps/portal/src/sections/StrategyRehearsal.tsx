import { useEffect, useRef, useState } from "preact/hooks";
import { Button, Dialog, Pill } from "@mini/kit";
import { maxRehearsalBytes, parseRehearsal, replayUsage } from "../strategyRehearsal";

type RehearsalRow = ReturnType<typeof parseRehearsal>["rows"][number];

function comparison({ current, candidate }: RehearsalRow) {
  if (!current || !candidate) {
    if (!current && !candidate) return "Incomplete (neither lane ran).";
    return `Incomplete (${current ? "candidate" : "current"} not run).`;
  }
  if (current.passed && !candidate.passed) {
    return `Regression (passed → failed).${candidate.latencyMs < current.latencyMs ? " Faster local replay still failed." : ""}`;
  }
  if (!current.passed && candidate.passed) return "Required checks recovered (failed → passed).";
  return candidate.passed ? "Both passed." : "Both failed.";
}

export function StrategyRehearsal({ onClose }: { onClose: () => void }) {
  const [report, setReport] = useState<ReturnType<typeof parseRehearsal> | null>(null);
  const [error, setError] = useState("");
  const [reading, setReading] = useState(false);
  const generation = useRef(0);
  useEffect(() => () => { generation.current++; }, []);
  const load = async (file?: File) => {
    const request = ++generation.current;
    setReport(null); setError(""); setReading(false);
    if (!file) return;
    if (file.size > maxRehearsalBytes) { setError("Choose a rehearsal file smaller than 32 KB."); return; }
    setReading(true);
    try {
      const text = await file.text().catch(() => { throw new Error("The file could not be read."); });
      if (request === generation.current) setReport(parseRehearsal(text));
    } catch (e) {
      if (request === generation.current) setError(e instanceof Error ? e.message : "Could not open the rehearsal.");
    } finally {
      if (request === generation.current) setReading(false);
    }
  };
  return <Dialog title="Agent strategy rehearsal" sub="Open an offline rehearsal file to compare fixture results. Nothing is sent, saved to Portal, or promoted." width={700}
    onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
    <label style={{ display: "grid", gap: "var(--sp-15)" }}>
      Rehearsal JSON file
      <input type="file" accept=".json,application/json" onChange={(e) => {
        const file = e.currentTarget.files?.item(0);
        e.currentTarget.value = "";
        void load(file ?? undefined);
      }} />
    </label>
    {reading && <p role="status">Reading rehearsal…</p>}
    {error && <p role="alert">{error}</p>}
    {report && <div>
      <p><strong>Local file preview. Results are not verified by Portal.</strong></p>
      {(["current", "candidate"] as const).map(key => {
        const title = key === "current" ? "Current" : "Candidate";
        const { label, config } = report[key];
        return <section key={key} aria-label={`${title} rehearsal settings`}>
          <p><strong>{title}: {label}</strong></p>
          <p class="muted">
            {config.backend === "anthropic" ? "Anthropic wire replay" : "Codex wire replay"} ·{" "}
            {config.strategy === "full-replay" ? "Full replay" : "Release answer without evidence"} ·{" "}
            {config.maxSteps} maximum steps · {config.tokenBudget.toLocaleString("en")} token budget · {config.maxTokens.toLocaleString("en")} maximum output tokens
          </p>
        </section>;
      })}
      <p><Pill kind={report.failed ? "danger" : report.incomplete ? "warn" : "neutral"}>{report.failed ? "Required checks failed" : report.incomplete ? "Comparison incomplete" : "Fixture checks passed"}</Pill>
        {report.failed && report.incomplete && " Some checks were not run."}</p>
      <p class="muted">Spend: Unknown. Replayed token counts do not show billed spend. Timing measures local replay only.</p>
      <p class="muted" title={report.digest}>Fixture digest: <code>{report.digest.slice(0, 12)}</code></p>
      <section aria-label="Comparison by team">
        <h3>Comparison by team</h3>
        <dl>
          {[...new Set(report.rows.map(row => row.team))].map(team => <div key={team}>
            <dt><strong>{team}</strong></dt>
            {report.rows.filter(row => row.team === team).map(row =>
              <dd key={row.id}>{row.title}: {comparison(row)}</dd>)}
          </div>)}
        </dl>
      </section>
      {report.rows.map(r => <section key={r.id} aria-label={`${r.team}: ${r.title}`} style={{ borderTop: "1px solid var(--hair)", marginTop: "var(--sp-25)", paddingTop: "var(--sp-15)" }}>
        <h3>{r.team}: {r.title}</h3>
        <dl>
          {(["current", "candidate"] as const).map(lane => {
            const s = r[lane];
            return <div key={lane}><dt>{lane === "current" ? "Current" : "Candidate"}</dt>
              <dd>{s ? <><Pill kind={s.passed ? "neutral" : "danger"}>{s.passed ? "Passed" : "Failed"}</Pill>
                {" "}{s.policyDenials} policy {s.policyDenials === 1 ? "denial" : "denials"} · {s.modelCalls} model {s.modelCalls === 1 ? "call" : "calls"} · {s.latencyMs} ms · Usage: {replayUsage(s)}
                {s.failedChecks.length > 0 && <ul aria-label="Failed required checks">{s.failedChecks.map(check => <li key={check}>{check}</li>)}</ul>}
              </> : "Not run"}</dd></div>;
          })}
        </dl>
      </section>)}
    </div>}
  </Dialog>;
}
