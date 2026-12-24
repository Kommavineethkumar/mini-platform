import { Icon } from "@mini/kit";
import type { Readiness, CheckStatus } from "../core/readiness";
import type { Fix } from "../core/types";

const ICON: Record<CheckStatus, string> = { pass: "check", warn: "warn", fail: "x" };
const WORD: Record<CheckStatus, string> = { pass: "Passed", warn: "To check", fail: "To fix" };

/** Check before sharing: a score, what needs a look with a repair where one is safe, and what passed folded under it. */
export function ReadinessCard({ result, onFix }: { result: Readiness; onFix: (f: Fix) => void }) {
  const open = result.checks.filter((c) => c.status !== "pass");
  const passed = result.checks.filter((c) => c.status === "pass");
  const row = (c: Readiness["checks"][number]) => (
          <li key={c.id} class={`rd ${c.status}`} data-check={c.id}>
            <span class="rd-i"><Icon name={ICON[c.status]} size={12} /><span class="sr">{WORD[c.status]}: </span></span>
            <span class="txt">
              <b>{c.title}</b>
              <span class="muted">{c.detail}</span>
              {c.items.length > 0 && <ul class="rd-items">{c.items.map((t, k) => <li key={k}>{t}</li>)}</ul>}
            </span>
            {c.fix && <button type="button" class="btn sm" onClick={() => onFix(c.fix!)} aria-label={`Fix: ${c.fix.label}`}>{c.fix.label}</button>}
          </li>
  );
  const tone = result.score >= 90 ? "good" : result.score >= 70 ? "mid" : "bad";
  return (
    <section class="rd-ready" aria-label="Checks">
      <div class="pb-h">
        <h3 class="cap-t">{open.length ? `${open.length} to look at` : "Everything looks good"}</h3>
        <span class={`rd-score ${tone}`} role="status" aria-live="polite"><b class="num">{result.score}</b><span class="muted"> of 100 · </span>{result.label}</span>
      </div>
      <progress class="rd-bar" max={100} value={result.score} aria-label="Readiness score" />
      {open.length > 0 && <ul class="rd-list">{open.map(row)}</ul>}
      {passed.length > 0 && (
        <details class="more">
          <summary>{passed.length === 1 ? "1 check passed" : `${passed.length} checks passed`}</summary>
          <ul class="rd-list">{passed.map(row)}</ul>
        </details>
      )}
    </section>
  );
}
