// "Check this change": what it would run and cost, one button, then a row for each input with the two answers side by side
// (changeCheck.ts). It has no Save: that is the tab's own button, under this sheet.
import { Button, Dialog, ErrorNote, Icon, Spinner, textPx } from "@mini/kit";
import { useEffect, useRef } from "preact/hooks";
import type { CheckSide, CheckVerdict } from "../../core/check-side";
import { stampText } from "../bot";
import { CHECK_CAVEAT, CHECK_TERMS, CheckRow, checkUsd } from "../CheckRows";
import { kTokens } from "../common";
import type { ChangeCheck, ChangeCheckEdit, ChangeCheckPlan, ChangeCheckRow } from "./changeCheck";

const small = { fontSize: textPx(12.5) };

/** What will run, how often and for how much. */
export function planWords(plan: ChangeCheckPlan, title: string): string {
  const what = plan.from === "cases" ? (plan.count === 1 ? "test case" : `${plan.count} test cases`) : plan.count === 1 ? "latest input" : `${plan.count} latest inputs`;
  const cost = plan.cost ? `, for about ${checkUsd(plan.cost.usd)}${plan.cost.estimated ? " at estimated prices" : ""}` : "";
  return `Runs ${title}'s ${what} on the saved bot and on your edited one${cost}.${plan.cost ? "" : " There is no earlier run to tell the price from."} It uses the bot's own model, outside the daily limit for background AI.`;
}

/** The whole check in one line for each side: how many got better or worse, then tokens and cost. */
export function totals(rows: readonly ChangeCheckRow[]): string[] {
  const both = rows.filter((r): r is ChangeCheckRow & { now: CheckSide; next: CheckSide; verdict: CheckVerdict } => !!r.now && !!r.next && !!r.verdict);
  if (!both.length) return [];
  const count = (v: CheckVerdict) => both.filter((r) => r.verdict === v).length;
  const line = (name: string, sides: CheckSide[]) => `${name}: ${kTokens(sides.reduce((n, x) => n + x.tokens.inputTokens + x.tokens.outputTokens, 0))} tokens, ${checkUsd(sides.reduce((n, x) => n + x.usd, 0))}`;
  return [`${count("same")} the same, ${count("better")} better, ${count("worse")} worse`, line("Before", both.map((r) => r.now)), line("After", both.map((r) => r.next))];
}

const nameOf = (r: ChangeCheckRow) => (r.label ? [r.label, r.at === undefined ? "" : stampText(r.at)].filter(Boolean).join(", ") : `“${r.given ?? ""}”`);

function Row({ r, busy }: { r: ChangeCheckRow; busy: boolean }) {
  return (
    <CheckRow title={nameOf(r)} r={r} now="Before" next="After" busy={busy}>
      {r.label && r.given && <details class="ag-fold" style={small}><summary>What it was given</summary><pre class="bsx-mem-value">{r.given}</pre></details>}
    </CheckRow>
  );
}

export function ChangeCheckSheet({ check, title, edit, onClose }: { check: ChangeCheck; title: string; edit: ChangeCheckEdit; onClose: () => void }) {
  const { plan, result, checking, error } = check.state;
  // Worked out each time the sheet opens and whenever the bot or the edit is another one; never under a check that is running.
  const planned = useRef("");
  useEffect(() => {
    if (checking || planned.current === edit.key) return;
    planned.current = edit.key;
    void check.plan(edit);
  }, [edit.key, checking]);
  // The button pressed is replaced by another: the keyboard goes with it.
  const acts = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useEffect(() => { if (pressed.current) acts.current?.querySelector("button")?.focus(); }, [checking]);
  const go = () => { pressed.current = true; void check.check(); };
  const old = !!result && result.key !== edit.key;
  const rows = result ? result.rows.filter((r) => checking || r.now || r.skipped) : plan?.rows ?? [];
  const sums = result ? totals(result.rows) : [];
  return (
    <Dialog title="Check this change" sub={`${title} before and after your edit`} label="Check this change" width={680} onClose={onClose} footer={<Button size="sm" onClick={onClose}>Close</Button>}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-3)" }}>
        {!plan && !error && !checking && <div class="muted" role="status"><Spinner size={12} /> Looking at what {title} was given before…</div>}
        {plan?.refused && <div role="note">{plan.refused}</div>}
        {plan && !plan.refused && !plan.count && <div role="note">With your change {title} would not run on any of these, so there is nothing to compare.</div>}
        {!!plan?.count && !plan.refused && <div class="muted" style={small}>{planWords(plan, title)} {CHECK_TERMS}</div>}
        <div ref={acts} style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
          {checking ? <><Button size="sm" onClick={() => check.stop()}>Stop</Button><Spinner size={14} /><span role="status">{result?.done ?? 0} of {result?.total ?? 0} answers</span></>
            : plan?.count && !plan.refused ? <Button size="sm" kind="primary" onClick={go}>{result ? "Check again" : "Check"}</Button>
              : error && !plan ? <Button size="sm" onClick={() => void check.plan(edit)}>Try again</Button> : null}
        </div>
        {error && <ErrorNote error={error} />}
        {result && !checking && (old
          ? <div class="bsx-verdict warn" role="status"><Icon name="warn" size={13} /><span>Out of date. {title} or your edit has changed since this check on {stampText(result.at)}.</span></div>
          : <div role="status" style={small}>{result.stopped ? "Stopped before all of them finished. " : "Finished. "}Nothing was saved. To keep your change, close this and save.</div>)}
        {sums.length > 0 && <ul aria-label="Totals" style={{ margin: 0, padding: 0, listStyle: "none", ...small }}>{sums.map((x) => <li key={x}>{x}</li>)}</ul>}
        {result && <div class="muted" style={{ fontSize: textPx(11.5) }}>{CHECK_CAVEAT} Better and worse count problems only: it failed, gave no answer or went in circles.</div>}
        {rows.length > 0 && <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{rows.map((r) => (result || r.skipped ? <Row key={r.id} r={r} busy={checking} /> : <li key={r.id} style={small}>{nameOf(r)}</li>))}</ul>}
      </div>
    </Dialog>
  );
}
