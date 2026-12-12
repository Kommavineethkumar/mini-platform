import { Icon } from "@mini/kit";
import type { Readiness, CheckStatus } from "../core/readiness";
import type { Fix } from "../core/types";

const ICON: Record<CheckStatus, string> = { pass: "check", warn: "warn", fail: "x" };
const WORD: Record<CheckStatus, string> = { pass: "Passed", warn: "To check", fail: "To fix" };

/** Readiness and least privilege: a score, and the checks behind it with a repair where one is safe. */
export function ReadinessCard({ result, onFix }: { result: Readiness; onFix: (f: Fix) => void }) {
  const tone = result.score >= 90 ? "good" : result.score >= 70 ? "mid" : "bad";
  return (
    <section class="rd-ready" aria-label="Readiness and least privilege">
      <div class="pb-h">
        <h3 class="cap-t">Readiness and least privilege</h3>
        <span class={`rd-score ${tone}`} role="status" aria-live="polite"><b class="num">{result.score}</b><span class="muted"> of 100 · </span>{result.label}</span>
      </div>
      <progress class="rd-bar" max={100} value={result.score} aria-label="Readiness score" />
      <ul class="rd-list">
        {result.checks.map((c) => (
          <li key={c.id} class={`rd ${c.status}`} data-check={c.id}>
            <span class="rd-i"><Icon name={ICON[c.status]} size={12} /><span class="sr">{WORD[c.status]}: </span></span>
            <span class="txt">
              <b>{c.title}</b>
              <span class="muted">{c.detail}</span>
              {c.items.length > 0 && <ul class="rd-items">{c.items.map((t, k) => <li key={k}>{t}</li>)}</ul>}
            </span>
            {c.fix && <button type="button" class="btn sm" onClick={() => onFix(c.fix!)} aria-label={`Fix: ${c.fix.label}`}>{c.fix.label}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
