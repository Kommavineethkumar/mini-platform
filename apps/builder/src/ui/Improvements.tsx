import { Icon } from "@mini/kit";
import type { Improvement, ImprovementId } from "../core/improve";

/**
 * Interface improvements, drawn the way the readiness checks beside it are: one row per finding with its reason, the blocks it is
 * about, and the repair as one button. `page` is false for a draft whose page is code, which these rules do not read.
 */
export function ImprovementsCard({ found, page, onFix }: { found: Improvement[]; page: boolean; onFix: (id: ImprovementId) => void }) {
  return (
    <section class="rd-ready" aria-label="Interface improvements">
      <div class="pb-h">
        <h3 class="cap-t">Interface improvements</h3>
        <span class={`rd-score ${found.length ? "mid" : "good"}`} role="status" aria-live="polite">{found.length ? `${found.length} to look at` : "Nothing to improve"}</span>
      </div>
      <ul class="rd-list">
        {found.length === 0 && (
          <li class="rd pass" data-improve="none">
            <span class="rd-i"><Icon name="check" size={12} /><span class="sr">Passed: </span></span>
            <span class="txt">
              <b>{page ? "The page reads well" : "No page blocks to check"}</b>
              <span class="muted">{page ? "None of the checks found anything to change." : "These checks read a page made of blocks in Visual. This draft's page is its blueprint's code."}</span>
            </span>
          </li>
        )}
        {found.map((f) => (
          <li key={f.id} class="rd warn" data-improve={f.id}>
            <span class="rd-i"><Icon name="warn" size={12} /><span class="sr">To check: </span></span>
            <span class="txt">
              <b>{f.title}</b>
              <span class="muted">{f.reason}</span>
              {f.items.length > 0 && <ul class="rd-items">{f.items.map((t, k) => <li key={k}>{t}</li>)}</ul>}
            </span>
            <button type="button" class="btn sm" onClick={() => onFix(f.id)} aria-label={`Fix: ${f.fix}`}>{f.fix}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}
