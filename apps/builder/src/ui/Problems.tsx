import { Icon } from "@mini/kit";
import { counts } from "../core/validate";
import type { Fix, Issue } from "../core/types";

const LABEL = { error: "Error", warn: "Warning", hint: "Tip" } as const;
const ICON = { error: "x", warn: "warn", hint: "info" } as const;

/** The live contract check. Every row says what is wrong in words and, where a repair is safe, offers it as a button. */
export function Problems({ issues, onFix, onFixAll }: { issues: Issue[]; onFix: (f: Fix) => void; onFixAll?: (f: Fix[]) => void }) {
  const c = counts(issues);
  // Every repair here is already marked safe, so one button can take them all (BLD-07).
  const repairs = issues.flatMap((i) => (i.fix ? [i.fix] : []));
  const clean = issues.length === 0;
  return (
    <section class="problems" aria-label="Manifest check">
      <div class="pb-h">
        <h3 class="cap-t">Problems · {issues.length}</h3>
        <span class={`pb-sum ${c.error ? "bad" : "good"}`} role="status" aria-live="polite">
          <Icon name={c.error ? "x" : "check"} size={13} />
          {c.error ? `${c.error} to fix` : "Valid manifest"}
          {c.warn > 0 && <span class="muted"> · {c.warn} to check</span>}
          {c.hint > 0 && <span class="muted"> · {c.hint} tip{c.hint === 1 ? "" : "s"}</span>}
        </span>
      </div>
      {onFixAll && repairs.length > 1 && <div class="pb-all"><button type="button" class="btn primary sm" onClick={() => onFixAll(repairs)}>Repair all safe ones</button></div>}
      {clean ? <p class="muted small">Everything the host checks at install passes, and every permission has a reason.</p> : (
        <ul class="issues">
          {issues.map((i, k) => (
            <li key={`${i.code}-${i.path}-${k}`} class={`issue ${i.severity}`}>
              <span class="sev"><Icon name={ICON[i.severity]} size={12} /><span>{LABEL[i.severity]}</span></span>
              <span class="msg">{i.message}</span>
              {i.fix && <button type="button" class="btn sm" onClick={() => onFix(i.fix!)} aria-label={`Fix: ${i.fix.label}`}>{i.fix.label}</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
