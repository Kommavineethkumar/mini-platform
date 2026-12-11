// A schedule's "check first" command in Bot Studio (core/bot-precheck.ts): one shell command Mini runs before each
// scheduled run, so the bot only runs (and only spends tokens) when there is something to do. It is saved at once, on its
// own: it is kept beside the bot, not on the trigger, so it is no part of the trigger list's draft and Save bar.
import { Button, NumberField } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { PRECHECK_LIMITS, currentLast, precheckLine, precheckOutcomeWords, type BotPrecheck, type PrecheckLast, type PrecheckResult } from "../../core/bot-precheck";
import type { Controller } from "../controller";
import { errText } from "./actions";

/** A check that has failed this many times in a row is called out: the bot has not been running. */
const WARN_AFTER_FAILURES = 3;
const PLACEHOLDER = "gh pr list --json number -q 'length > 0' | grep -q true";

/** Time of day for a result from today, the date as well for an older one. */
function checkedAt(ms: number): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString() ? time : `${at.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

/** `saved`: the schedule is stored with the bot (a check is kept by trigger id, so a draft schedule cannot have one yet). */
export function TriggerPrecheck({ c, botId, triggerId, label, saved }: { c: Controller; botId: string; triggerId: string; label: string; saved: boolean }) {
  const [loaded, setLoaded] = useState<{ check?: BotPrecheck; last?: PrecheckLast } | undefined>();
  const [reads, setReads] = useState(0);
  const [editing, setEditing] = useState(false);
  const [command, setCommand] = useState("");
  const [seconds, setSeconds] = useState<number | null>(PRECHECK_LIMITS.defaultTimeoutSec);
  const [busy, setBusy] = useState<"save" | "test" | undefined>();
  const [tried, setTried] = useState<PrecheckResult | undefined>();
  const [error, setError] = useState("");
  // which draft "Run check now" last ran: a result is shown only while the draft it ran is still the one on screen
  const draftNo = useRef(0);
  // a stand-in controller (tests, older builds) without checks shows nothing
  const supported = typeof c.getBotPrechecks === "function";
  useEffect(() => {
    if (!supported) return;
    let live = true;
    void c.getBotPrechecks(botId).then(
      (v) => { if (live) setLoaded({ check: v.checks[triggerId], last: v.last[triggerId] }); },
      (e) => { if (live) setError(errText(e)); },
    );
    return () => { live = false; };
  }, [botId, triggerId, reads, supported]);
  if (!supported) return null;

  const check = loaded?.check;
  const last = currentLast(check, loaded?.last);
  const draft = { command, timeoutSec: seconds ?? PRECHECK_LIMITS.defaultTimeoutSec };
  const open = () => {
    setCommand(check?.command ?? "");
    setSeconds(check?.timeoutSec ?? PRECHECK_LIMITS.defaultTimeoutSec);
    draftNo.current += 1;
    setTried(undefined);
    setError("");
    setEditing(true);
  };
  const write = async (value: { command: string; timeoutSec: number } | undefined) => {
    setBusy("save");
    setError("");
    try {
      await c.setBotPrecheck(botId, triggerId, value);
      setEditing(false);
      setTried(undefined);
    } catch (e) { setError(errText(e)); }
    setBusy(undefined);
    setReads((n) => n + 1);
  };
  const test = async () => {
    setBusy("test");
    setError("");
    setTried(undefined);
    const ran = draftNo.current;
    try {
      const result = await c.testBotPrecheck(botId, draft);
      if (draftNo.current === ran) setTried(result);
    } catch (e) {
      if (draftNo.current === ran) setError(errText(e));
    }
    setBusy(undefined);
  };

  return (
    <section class="bsx-check" aria-label={`Check first: ${label}`}>
      <div class="bsx-check-line">
        <span class="lbl">Check first</span>
        {check ? <code class="bsx-check-cmd" title={check.command}>{check.command}</code> : <span class="muted">{loaded ? "off" : error ? "could not be read" : "…"}</span>}
        {!editing && <Button size="sm" kind="ghost" disabled={!saved || !loaded} onClick={open}>{check ? "Edit check" : "Add a check"}</Button>}
      </div>
      {!saved && <div class="muted">Save the schedule first.</div>}
      {check && <div class="muted" role="status">{precheckLine(last, checkedAt, check)}</div>}
      {last && last.failures >= WARN_AFTER_FAILURES && (
        <div role="alert" class="bs-error">This check has failed {last.failures} times in a row, so the bot has not run.{last.detail ? ` Last error: ${last.detail}` : ""}</div>
      )}
      {editing && (
        <div class="bsx-check-edit">
          <label class="lbl">Command
            <input class="inp bsx-check-input" aria-label={`Check command: ${label}`} value={command} maxLength={PRECHECK_LIMITS.command} placeholder={PLACEHOLDER} spellcheck={false} autocapitalize="off" autocomplete="off"
              onInput={(e) => { draftNo.current += 1; setCommand(e.currentTarget.value); setTried(undefined); }} />
          </label>
          <div><NumberField label="Give up after (seconds)" min={1} max={PRECHECK_LIMITS.maxTimeoutSec} step={1} steppers={false} value={seconds} onInput={(v) => { draftNo.current += 1; setSeconds(v); setTried(undefined); }} /></div>
          <div class="muted">
            Runs in your workspace folder before each scheduled run. Exit 0: the bot runs. Any other exit: nothing to do, and no tokens are spent.
            If the check itself fails or times out, the bot does not run and this says so. The command runs as you, without asking: do not point it at a script this bot can edit.
          </div>
          <div class="bs-row">
            <Button size="sm" kind="primary" disabled={!!busy || !command.trim()} onClick={() => void write(draft)}>Save check</Button>
            <Button size="sm" disabled={!!busy || !command.trim()} onClick={() => void test()}>{busy === "test" ? "Running…" : "Run check now"}</Button>
            {check && <Button size="sm" kind="ghost" disabled={!!busy} onClick={() => void write(undefined)}>Remove check</Button>}
            <Button size="sm" kind="ghost" disabled={!!busy} onClick={() => setEditing(false)}>Cancel</Button>
          </div>
          {tried && <div role="status" class={tried.outcome === "failed" ? "bs-error" : "muted"}>{precheckOutcomeWords(tried)}</div>}
        </div>
      )}
      {error && <div role="alert" class="bs-error">{error}</div>}
    </section>
  );
}
