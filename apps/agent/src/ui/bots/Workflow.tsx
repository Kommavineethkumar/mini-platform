// Workflow pieces of Bot Studio 2.0: a schedule's time zone and the next times it fires, the call that fires a trigger
// (to copy into a recipe, a webhook or another app), and the conditions a handoff may carry.
import { Button, Icon, Select } from "@mini/kit";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import { previewScheduleRuns } from "../../core/bot-engine";
import type { BotHandoffRule, BotTrigger } from "../../core/types";
import { copyText } from "../copy";
import { triggerSnippet } from "./actions";

/** Code or a long text as it is, in a box the keyboard can scroll. */
export function CodeBox(p: { label?: string; children: string }) {
  return <pre class="bs-state-json bsx-code" tabIndex={0} aria-label={p.label}>{p.children}</pre>;
}

const COMMON_ZONES = ["UTC", "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York", "America/Sao_Paulo", "Europe/London", "Europe/Berlin", "Europe/Paris", "Africa/Johannesburg", "Asia/Dubai", "Asia/Kolkata", "Asia/Singapore", "Asia/Shanghai", "Asia/Tokyo", "Australia/Sydney", "Pacific/Auckland"];

/** The zones offered: the well-known ones, and the one already saved when it is another. */
export function timeZoneOptions(current = ""): { value: string; label: string }[] {
  const zones = current && !COMMON_ZONES.includes(current) ? [current, ...COMMON_ZONES] : COMMON_ZONES;
  return [{ value: "", label: "This device's time zone" }, ...zones.map((z) => ({ value: z, label: z.replace(/_/g, " ") }))];
}

/** The zone picker. `error` is why the chosen zone cannot be used; it marks the field and is read with it. */
export function TimeZoneSelect({ value, onChange, label = "Time zone", ariaLabel, disabled, error }: { value: string; onChange: (v: string) => void; label?: string; ariaLabel?: string; disabled?: boolean; error?: string }) {
  return <Select {...(ariaLabel ? { ariaLabel } : { label })} value={value} options={timeZoneOptions(value)} onChange={onChange} disabled={disabled} invalid={!!error} hint={error} />;
}

/** A time as the schedule's zone reads it. */
export function zoneStamp(ms: number, timeZone?: string): string {
  const o: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" };
  try {
    return new Intl.DateTimeFormat(undefined, { ...o, ...(timeZone ? { timeZone } : {}) }).format(ms);
  } catch {
    return new Intl.DateTimeFormat(undefined, o).format(ms);
  }
}

/** The next three times a schedule fires, read in its time zone. Says so when the words cannot be read as a schedule. */
export function NextRuns({ hint, timeZone, now }: { hint: string | undefined; timeZone?: string; now?: number }) {
  if (!hint?.trim()) return null;
  const runs = previewScheduleRuns(hint, timeZone || undefined, now ?? Date.now(), 3);
  return (
    <div class="bsx-next" role="group" aria-label="Next 3 runs">
      <span class="lbl">Next 3 runs</span>
      {runs.length ? (
        <ol class="bsx-next-list">
          {runs.map((t) => <li key={t}><time dateTime={new Date(t).toISOString()}>{zoneStamp(t, timeZone)}</time></li>)}
        </ol>
      ) : <span class="muted">These words do not read as a time, so the next runs cannot be shown.</span>}
    </div>
  );
}

/** The `agent.bot.trigger.v1` call for a trigger: shown on demand, copied in one click. */
export function TriggerSnippet({ botId, trigger }: { botId: string; trigger: BotTrigger }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const text = triggerSnippet(botId, trigger);
  const copyScope = useRef<{ attempt: number }>();
  useLayoutEffect(() => {
    copyScope.current = { attempt: 0 };
    setNote("");
    return () => { copyScope.current = undefined; };
  }, [text]);
  const copy = async () => {
    const scope = copyScope.current;
    if (!scope) return;
    const attempt = ++scope.attempt;
    const current = () => copyScope.current === scope && scope.attempt === attempt;
    const ok = await copyText(text, current);
    if (!current()) return;
    setNote(ok ? "Copied the trigger call." : "Could not copy. Select the text below instead.");
    if (!ok) setOpen(true);
  };
  return (
    <div class="bsx-snippet">
      <div class="bs-row">
        <Button size="sm" kind="ghost" icon="code" expanded={open} label={`${open ? "Hide" : "Show"} trigger call: ${trigger.label}`} onClick={() => setOpen(!open)}>{open ? "Hide call" : "Show call"}</Button>
        <Button size="sm" kind="ghost" icon="copy" label={`Copy agent.bot.trigger.v1 call: ${trigger.label}`} onClick={() => void copy()}>Copy trigger call</Button>
        {note && <span class="muted" role="status">{note}</span>}
      </div>
      {open && <CodeBox label={`agent.bot.trigger.v1 call for ${trigger.label}`}>{text}</CodeBox>}
    </div>
  );
}

/** Words or phrases, one per line or comma. */
export function parseList(text: string, max = 8): string[] {
  return [...new Set(text.split(/[\n,]/).map((x) => x.trim()).filter(Boolean))].slice(0, max);
}

/** `path=value` per line (or comma) as the predicates of `whenJson` or a trigger filter. */
export function parsePairs(text: string): { ok: true; value?: Record<string, string> } | { ok: false; error: string } {
  const parts = text.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return { ok: true };
  const out: Record<string, string> = {};
  for (const p of parts) {
    const i = p.indexOf("=");
    if (i < 1) return { ok: false, error: `“${p}” is not path=value.` };
    out[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  }
  return { ok: true, value: out };
}

/** A handoff's conditions in words, for its row. */
export function handoffConditionWords(r: BotHandoffRule): string[] {
  return [
    r.whenStatus && r.whenStatus !== "any" ? `only after ${r.whenStatus === "success" ? "a success" : "a failure"}` : "",
    r.whenContains?.length ? `output contains ${r.whenContains.map((x) => `“${x}”`).join(" and ")}` : "",
    r.whenNotContains?.length ? `output lacks ${r.whenNotContains.map((x) => `“${x}”`).join(", ")}` : "",
    r.whenJson && Object.keys(r.whenJson).length ? `result has ${Object.entries(r.whenJson).map(([k, v]) => `${k}=${v}`).join(", ")}` : "",
    r.template ? "custom prompt template" : "",
  ].filter(Boolean);
}

export interface HandoffConditionDraft { status: "any" | "success" | "error"; contains: string; notContains: string; json: string; template: string }
export const EMPTY_CONDITIONS: HandoffConditionDraft = { status: "any", contains: "", notContains: "", json: "", template: "" };

/** The draft as rule fields: only the ones filled in, so a plain handoff stays as it always was. */
export function conditionsOf(d: HandoffConditionDraft, on: BotHandoffRule["on"]): { ok: true; value: Partial<BotHandoffRule> } | { ok: false; error: string } {
  const json = parsePairs(d.json);
  if (!json.ok) return json;
  const contains = parseList(d.contains);
  const notContains = parseList(d.notContains);
  return {
    ok: true,
    value: {
      ...(on === "always" && d.status !== "any" ? { whenStatus: d.status } : {}),
      ...(contains.length ? { whenContains: contains } : {}),
      ...(notContains.length ? { whenNotContains: notContains } : {}),
      ...(json.value ? { whenJson: json.value } : {}),
      ...(d.template.trim() ? { template: d.template.trim() } : {}),
    },
  };
}

const STATUS_OPTIONS: { value: HandoffConditionDraft["status"]; label: string }[] = [{ value: "any", label: "Any outcome" }, { value: "success", label: "Only after a success" }, { value: "error", label: "Only after a failure" }];

/** The optional conditions of a new handoff: run outcome, what the output says, what the result JSON holds, the prompt sent. */
export function HandoffConditions({ draft, on, limits, onChange }: { draft: HandoffConditionDraft; on: BotHandoffRule["on"]; limits: { template: number }; onChange: (d: HandoffConditionDraft) => void }) {
  const set = (p: Partial<HandoffConditionDraft>) => onChange({ ...draft, ...p });
  return (
    <details class="ag-fold bsx-conditions">
      <summary><Icon name="filter" size={12} />Conditions and prompt template (optional)</summary>
      <div class="bs-fields">
        {on === "always" && <Select label="Run outcome" value={draft.status} options={STATUS_OPTIONS} onChange={(v) => set({ status: v })} />}
        <div><label class="lbl">Only when the output contains<input class="inp" aria-label="Handoff output contains" value={draft.contains} placeholder="needs-review, failing" onInput={(e) => set({ contains: e.currentTarget.value })} /></label></div>
        <div><label class="lbl">Never when the output contains<input class="inp" aria-label="Handoff output does not contain" value={draft.notContains} placeholder="all clear" onInput={(e) => set({ notContains: e.currentTarget.value })} /></label></div>
        <div><label class="lbl">Only when the result JSON matches<input class="inp" aria-label="Handoff result JSON matches" value={draft.json} placeholder="verdict=REQUEST_CHANGES, severity=crit*" onInput={(e) => set({ json: e.currentTarget.value })} /></label></div>
      </div>
      <textarea class="inp" rows={3} aria-label="Handoff prompt template" maxLength={limits.template} value={draft.template} placeholder={"Prompt for the next bot (optional). {{output}}, {{bot.title}}, {{run.id}}, {{run.status}} and {{payload}} are filled in."} onInput={(e) => set({ template: e.currentTarget.value })} />
      <div class="hint">Every condition given must hold. Text matches ignore case; JSON paths use dots and <code>*</code> matches any run of characters.</div>
    </details>
  );
}
