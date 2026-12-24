// The rows of a before and after check, shared by "Move to another model" (ModelCheck.tsx) and a bot's "Check this change"
// (bots/ChangeCheck.tsx): one input, what the two sides did with it, and the two answers next to each other. The label counts only
// what the Noticed rules can count; which answer reads better is the person's to judge.
import { Pill, Spinner, textPx } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { CHECK_LIMITS, type CheckSide, type CheckVerdict } from "../core/check-side";
import { kTokens, preciseDur } from "./common";
import { Markdown } from "./markdown";

const VERDICT: Record<CheckVerdict, { words: string; kind: "ok" | "neutral" | "warn" }> = {
  better: { words: "Fewer problems", kind: "ok" },
  same: { words: "No difference in problems", kind: "neutral" },
  worse: { words: "More problems", kind: "warn" },
};

/** Said before a check. */
export const CHECK_TERMS = `Nothing is sent, saved or changed, and it can take up to ${CHECK_LIMITS.sideMs / 60_000} minutes an answer.`;
/** Said with every result. */
export const CHECK_CAVEAT = "One answer from each, so another try can differ. Changes were only simulated, and anything read is as it is today.";

export const checkUsd = (n: number) => (n <= 0 ? "$0" : n < 0.01 ? "under $0.01" : `$${n.toFixed(2)}`);
/** What a check is expected to cost, inside a sentence: "for about $0.04 at estimated prices", "for under $0.01". */
export const checkCost = (c: { usd: number; estimated: boolean }) => `for ${c.usd > 0 && c.usd < 0.01 ? "" : "about "}${checkUsd(c.usd)}${c.estimated ? " at estimated prices" : ""}`;

/** What these runs cost. A call that failed before the provider said what it used is counted at the most it could have cost (`pricing.ts`). */
export function sidesUsd(sides: readonly CheckSide[]): string {
  const atMost = sides.some((x) => x.usd > 0 && x.tokens.inputTokens + x.tokens.outputTokens === 0);
  const usd = sides.reduce((n, x) => n + x.usd, 0);
  return `${atMost && usd >= 0.01 ? "up to " : ""}${checkUsd(usd)}`;
}

export function sideFacts(x: CheckSide): string {
  return [
    `${x.steps} ${x.steps === 1 ? "step" : "steps"}`,
    `${kTokens(x.tokens.inputTokens + x.tokens.outputTokens)} tokens`,
    sidesUsd([x]),
    preciseDur(x.durationMs),
    x.simulated ? `${x.simulated} ${x.simulated === 1 ? "change" : "changes"} not made` : "",
    x.problems.length ? `${x.problems.length} ${x.problems.length === 1 ? "problem" : "problems"}` : "",
  ].filter(Boolean).join(" · ");
}

function Side({ name, x, busy }: { name: string; x?: CheckSide; busy: boolean }) {
  return (
    <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)", padding: "var(--sp-2) var(--sp-25)", borderRadius: "var(--c-card-r, var(--r-md))", background: "var(--fill)" }}>
      <div style={{ fontWeight: "var(--fw-semibold)", fontSize: textPx(12.5) }}>{name}</div>
      {!x ? <div class="muted">{busy ? <Spinner size={12} /> : "Not run."}</div> : <>
        <div class="muted" style={{ fontSize: textPx(11.5), fontVariantNumeric: "tabular-nums" }}>{sideFacts(x)}</div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
        <section aria-label={`${name}'s answer`} tabIndex={0} style={{ maxHeight: 220, overflow: "auto", overflowWrap: "anywhere", lineHeight: 1.45, fontSize: textPx(12.5) }}>
          {x.error ? <span class="muted">It stopped: {x.error}</span> : x.text ? <Markdown text={x.text} /> : <span class="muted">No answer.</span>}
        </section>
      </>}
    </div>
  );
}

/** One input. `skipped` says why it was not run; `busy` while answers may still come; `children` go under its name (what it held). */
export function CheckRow({ title, r, now, next, busy, children }: { title: string; r: { now?: CheckSide; next?: CheckSide; verdict?: CheckVerdict; skipped?: string }; now: string; next: string; busy: boolean; children?: ComponentChildren }) {
  return (
    <li style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", padding: "var(--sp-3) 0", borderTop: "1px solid var(--hair)" }}>
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "baseline" }}>
        <span style={{ flex: 1, minWidth: 0, fontWeight: "var(--fw-medium)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={title}>{title}</span>
        {r.verdict && <Pill kind={VERDICT[r.verdict].kind}>{VERDICT[r.verdict].words}</Pill>}
      </div>
      {children}
      {r.skipped ? <div class="muted">{r.skipped}</div>
        : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--sp-2)" }}><Side name={now} x={r.now} busy={busy} /><Side name={next} x={r.next} busy={busy} /></div>}
    </li>
  );
}
