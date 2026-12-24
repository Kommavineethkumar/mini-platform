// "Move to another model": one sheet, four numbered steps, in the same order every time (controllerModelCheck.ts). A step shows
// only what it needs, and the person can switch without checking. The two answers are shown side by side, because which one reads
// better is theirs to judge; the counted lines say only what the Noticed rules can count.
import { Button, Checkbox, ErrorNote, Pill, Select, Sheet, Spinner, textPx } from "@mini/kit";
import type { ComponentChildren } from "preact";
import { CHECK_LIMITS, type CheckSide, type CheckVerdict } from "../core/chat-test";
import { modelKey } from "../core/tools";
import { displayModelName, modelLabel } from "./Composer";
import { kTokens, preciseDur } from "./common";
import type { Controller, UiState } from "./controller";
import { NO_CHECK } from "./controllerModelCheck";
import { EFFORT_INFO, EFFORT_LEVELS } from "./effort";
import { Markdown } from "./markdown";
import type { ModelCheckRow } from "./uiState";

const VERDICT: Record<CheckVerdict, { words: string; kind: "ok" | "neutral" | "warn" }> = {
  better: { words: "Fewer problems", kind: "ok" },
  same: { words: "No difference in problems", kind: "neutral" },
  worse: { words: "More problems", kind: "warn" },
};

const usd = (n: number) => (n <= 0 ? "$0" : n < 0.01 ? "under $0.01" : `$${n.toFixed(2)}`);

export function sideFacts(x: CheckSide): string {
  return [
    `${x.steps} ${x.steps === 1 ? "step" : "steps"}`,
    `${kTokens(x.tokens.inputTokens + x.tokens.outputTokens)} tokens`,
    usd(x.usd),
    preciseDur(x.durationMs),
    x.simulated ? `${x.simulated} ${x.simulated === 1 ? "change" : "changes"} not made` : "",
    x.problems.length ? `${x.problems.length} ${x.problems.length === 1 ? "problem" : "problems"}` : "",
  ].filter(Boolean).join(" · ");
}

function Side({ name, x }: { name: string; x?: CheckSide }) {
  return (
    <div style={{ minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
      <div style={{ fontWeight: 600, fontSize: textPx(12.5) }}>{name}</div>
      {!x ? <div class="muted"><Spinner size={12} /></div> : <>
        <div class="muted" style={{ fontSize: textPx(11.5) }}>{sideFacts(x)}</div>
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling block must take focus so the keyboard can scroll it. */}
        <section aria-label={`${name}'s answer`} tabIndex={0} style={{ maxHeight: 220, overflow: "auto", overflowWrap: "anywhere", borderTop: "1px solid var(--line)", paddingTop: "var(--sp-1)", fontSize: textPx(12.5) }}>
          {x.error ? <span class="muted">It stopped: {x.error}</span> : x.text ? <Markdown text={x.text} /> : <span class="muted">No answer.</span>}
        </section>
      </>}
    </div>
  );
}

function Row({ r, now, next }: { r: ModelCheckRow; now: string; next: string }) {
  return (
    <li style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)", padding: "var(--sp-2) 0", borderTop: "1px solid var(--line)" }}>
      <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "baseline" }}>
        <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.text}>“{r.text}”</span>
        {r.verdict && <Pill kind={VERDICT[r.verdict].kind}>{VERDICT[r.verdict].words}</Pill>}
      </div>
      {r.skipped ? <div class="muted">{r.skipped}</div>
        : <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "var(--sp-3)" }}><Side name={now} x={r.now} /><Side name={next} x={r.next} /></div>}
    </li>
  );
}

const Step = ({ n, title, children }: { n: number; title: string; children?: ComponentChildren }) => (
  <li style={{ display: "flex", flexDirection: "column", gap: "var(--sp-2)" }}>
    <div style={{ fontWeight: 600 }}>{n}. {title}</div>
    {children}
  </li>
);

export function ModelCheckSheet({ c, s }: { c: Controller; s: UiState }) {
  const m = s.modelCheck;
  if (!m) return null;
  const nameOf = (key: string) => { const x = s.models.find((k) => modelKey(k) === key); return x ? modelLabel(x) : displayModelName(key.split("::").pop() ?? key) || "None"; };
  const sameModel = m.now.model === m.next.model;
  const label = (x: { model: string; effort: UiState["effort"] }) => (sameModel ? `${nameOf(x.model)}, ${EFFORT_INFO[x.effort].label}` : nameOf(x.model));
  const available = s.models.filter((x) => !s.modelProviders?.some((p) => p.id === x.provider && !p.available));
  const changed = !!m.next.model && (!sameModel || m.next.effort !== m.now.effort);
  const busy = m.phase === "checking" || m.phase === "switching";
  const blocked = m.outside ? NO_CHECK.local_agent : m.refused ? NO_CHECK[m.refused] : "";
  const total = (m.count ?? 0) * 2;
  return (
    <Sheet title="Move to another model" sub={`This chat uses ${nameOf(m.now.model)}, ${EFFORT_INFO[m.now.effort].label} effort.`} width={620} label="Move to another model" onClose={() => c.closeModelCheck()}>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: "var(--sp-4)" }}>
        <Step n={1} title="Choose">
          <div style={{ display: "flex", gap: "var(--sp-2)", flexWrap: "wrap" }}>
            <Select label="Model" width={280} value={m.next.model} disabled={busy} onChange={(model) => c.modelCheckAct((a) => a.choose({ model }))}
              options={[{ value: "", label: "Choose a model" }, ...available.map((x) => ({ value: modelKey(x), label: x.provider ? `${modelLabel(x)} (${s.modelProviders?.find((p) => p.id === x.provider)?.name ?? x.provider})` : modelLabel(x) }))]} />
            <Select label="Effort" width={140} value={m.next.effort} disabled={busy} onChange={(effort) => c.modelCheckAct((a) => a.choose({ effort }))} options={EFFORT_LEVELS.map((e) => ({ value: e, label: EFFORT_INFO[e].label }))} />
          </div>
        </Step>
        {changed && <Step n={2} title="Try it first">
          {blocked ? <div class="muted">{blocked}</div> : <>
            <div class="muted" style={{ fontSize: textPx(12.5) }}>
              Runs your last {m.count === 1 ? "message" : `${m.count} messages`} on both{m.cost ? `, for about ${usd(m.cost.usd)}${m.cost.estimated ? " at estimated prices" : ""}` : ""}. Nothing is sent, saved or changed, and it can take up to {CHECK_LIMITS.sideMs / 60_000} minutes an answer.
            </div>
            <div style={{ display: "flex", gap: "var(--sp-2)", alignItems: "center" }}>
              {m.phase === "checking"
                ? <><Spinner size={14} /><span role="status">{m.done ?? 0} of {total} answers</span><Button size="sm" onClick={() => c.modelCheckAct((a) => a.stop())}>Stop</Button></>
                : <Button size="sm" kind={m.rows.length ? undefined : "primary"} disabled={busy} onClick={() => c.modelCheckAct((a) => a.check())}>{m.rows.length ? "Try again" : "Try it"}</Button>}
            </div>
          </>}
        </Step>}
        {changed && m.rows.length > 0 && <Step n={3} title="Compare">
          <div class="muted" style={{ fontSize: textPx(11.5) }}>One answer from each, so another try can differ. Changes were only simulated, and anything read is as it is today.{m.stopped ? " You stopped before all of them finished." : ""}</div>
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>{m.rows.filter((r) => busy || r.now || r.skipped).map((r) => <Row key={r.itemId} r={r} now={label(m.now)} next={label(m.next)} />)}</ul>
        </Step>}
        {changed && <Step n={blocked ? 3 : m.rows.length ? 4 : 3} title="Switch">
          {!!m.uses?.length && !sameModel && <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0, display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
            <legend class="muted" style={{ fontSize: textPx(12.5), padding: 0 }}>These use {nameOf(m.now.model)} too. Tick the ones to move with it.</legend>
            {m.uses.map((u) => <Checkbox key={u.id} checked={m.also.includes(u.id)} disabled={busy} onChange={(on) => c.modelCheckAct((a) => a.toggle(u.id, on))} label={u.name} sub={u.kind === "bot" ? "Bot. Its earlier version can be brought back in the bot's settings." : u.kind === "setup" ? "Setup. Chats that use it change when you next open them." : "The model a new chat starts with."} />)}
          </fieldset>}
          <div><Button size="sm" kind={m.rows.length || blocked ? "primary" : undefined} disabled={busy} onClick={() => c.modelCheckAct((a) => a.apply())}>{m.phase === "switching" ? "Switching…" : `Switch to ${label(m.next)}`}</Button></div>
        </Step>}
      </ol>
      {m.error && <ErrorNote error={m.error} />}
    </Sheet>
  );
}
