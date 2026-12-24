// A schedule's "check first" command in Bot Studio (core/bot-precheck.ts): one shell command Mini runs before each
// scheduled run, so the bot only runs (and only spends tokens) when there is something to do. It is saved at once, on its
// own: it is kept beside the bot, not on the trigger, so it is no part of the trigger list's draft and Save bar.
import { Button, NumberField } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { PRECHECK_LIMITS, currentLast, precheckLine, precheckOutcomeWords, sameSavedCheck, type BotPrecheck, type PrecheckLast, type PrecheckResult } from "../../core/bot-precheck";
import type { Controller } from "../controller";
import { errText } from "./actions";

/** A check that has failed this many times in a row is called out: the bot has not been running. */
const WARN_AFTER_FAILURES = 3;
const PLACEHOLDER = "gh pr list --json number -q 'length > 0' | grep -q true";

/** Time of day for a result from today, the date as well for an older one. */
function checkedAt(ms: number): string {
  const at = new Date(ms);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString() ? time : `${at.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
}

/** `saved`: the schedule is stored with the bot (a check is kept by trigger id, so a draft schedule cannot have one yet). */
type CheckReview = { check: BotPrecheck | null };

export function TriggerPrecheck({ c, botId, triggerId, label, saved }: { c: Controller; botId: string; triggerId: string; label: string; saved: boolean }) {
  const [loaded, setLoaded] = useState<{ check?: BotPrecheck; last?: PrecheckLast } | undefined>();
  const [reads, setReads] = useState(0);
  const [read, setRead] = useState<"loading" | "ready" | { error: string }>("loading");
  const [review, setReview] = useState<CheckReview | null>(null);
  const liveReview = useRef<CheckReview | null>(null);
  const inFlight = useRef(false);
  const [command, setCommand] = useState("");
  const [seconds, setSeconds] = useState<number | null>(PRECHECK_LIMITS.defaultTimeoutSec);
  const latest = useRef<{ command: string; seconds: number | null }>({ command: "", seconds: PRECHECK_LIMITS.defaultTimeoutSec });
  const composingRef = useRef(false);
  const [composing, setComposing] = useState(false);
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
    setRead("loading");
    void c.getBotPrechecks(botId).then(
      (v) => {
        if (!live) return;
        setLoaded({ check: v.checks[triggerId], last: v.last[triggerId] });
        setRead("ready");
      },
      (e) => { if (live) setRead({ error: errText(e) }); },
    );
    return () => { live = false; };
  }, [c, botId, triggerId, saved, reads, supported]);
  useLayoutEffect(() => {
    setReview(null);
    setBusy(undefined);
    setLoaded(undefined);
    setRead("loading");
    setComposing(false);
    return () => {
      liveReview.current = null;
      inFlight.current = false;
      composingRef.current = false;
    };
  }, [c, botId, triggerId, saved]);
  if (!supported) return null;

  const check = loaded?.check;
  const last = currentLast(check, loaded?.last);
  const changed = !!review && read === "ready" && !sameSavedCheck(review.check, check);
  const draft = () => ({ command: latest.current.command, timeoutSec: latest.current.seconds ?? PRECHECK_LIMITS.defaultTimeoutSec });
  const changeCommand = (value: string) => {
    latest.current.command = value;
    draftNo.current++;
    setCommand(value);
    setTried(undefined);
  };
  const composition = (active: boolean) => {
    composingRef.current = active;
    setComposing(active);
    if (active) { draftNo.current++; setTried(undefined); }
  };
  const open = () => {
    if (!saved || read !== "ready" || liveReview.current) return;
    latest.current = { command: check?.command ?? "", seconds: check?.timeoutSec ?? PRECHECK_LIMITS.defaultTimeoutSec };
    composition(false);
    setCommand(latest.current.command);
    setSeconds(latest.current.seconds);
    draftNo.current += 1;
    setTried(undefined);
    setError("");
    const next = { check: check ?? null };
    liveReview.current = next;
    setReview(next);
  };
  const active = () => review !== null && liveReview.current === review;
  const cancel = () => {
    if (!active() || inFlight.current) return;
    liveReview.current = null;
    setReview(null);
  };
  const reviewCurrent = () => {
    if (!changed || !active() || inFlight.current || composingRef.current) return;
    const next = { check: check ?? null };
    liveReview.current = next;
    setReview(next);
    setError("");
  };
  const begin = (kind: "save" | "test") => {
    if (!saved || read !== "ready" || !active() || inFlight.current || composingRef.current) return false;
    inFlight.current = true;
    setBusy(kind);
    return true;
  };
  const finish = () => {
    inFlight.current = false;
    setBusy(undefined);
  };
  const write = async (remove = false) => {
    const value = remove ? undefined : draft();
    if (!review || changed || (!remove && !value?.command.trim()) || !begin("save")) return;
    setError("");
    let savedCheck = false;
    try {
      await c.setBotPrecheck(botId, triggerId, value, review.check);
      savedCheck = true;
    } catch (e) {
      if (active()) setError(errText(e));
    } finally {
      if (active()) {
        finish();
        if (savedCheck) { cancel(); setTried(undefined); }
        setReads(n => n + 1);
      }
    }
  };
  const test = async () => {
    const value = draft();
    if (!value.command.trim() || !begin("test")) return;
    setError("");
    setTried(undefined);
    const ran = draftNo.current;
    try {
      const result = await c.testBotPrecheck(botId, triggerId, value);
      if (active() && draftNo.current === ran) setTried(result);
    } catch (e) {
      if (active() && draftNo.current === ran) setError(errText(e));
    } finally {
      if (active()) finish();
    }
  };

  return (
    <section class="bsx-check" aria-label={`Check first: ${label}`}>
      <div class="bsx-check-line">
        <span class="lbl">Check first</span>
        {check ? <code class="bsx-check-cmd" title={check.command}>{check.command}</code> : <span class="muted">{read === "ready" ? "off" : typeof read === "object" ? "could not be read" : "…"}</span>}
        {!review && <Button size="sm" kind="ghost" disabled={!saved || read !== "ready"} onClick={open}>{check ? "Edit check" : "Add a check"}</Button>}
      </div>
      {typeof read === "object" && <div role="alert" class="bs-error">
        {check ? "Showing the last loaded check. " : ""}{read.error}
        <Button size="sm" kind="ghost" onClick={() => setReads(n => n + 1)}>Retry reading check</Button>
      </div>}
      {!saved && <div class="muted">Save the schedule first.</div>}
      {check && <div class="muted" role="status">{precheckLine(last, checkedAt, check)}</div>}
      {last && last.failures >= WARN_AFTER_FAILURES && (
        <div role="alert" class="bs-error">This check has failed {last.failures} times in a row, so the bot has not run.{last.detail ? ` Last error: ${last.detail}` : ""}</div>
      )}
      {review && (
        <div class="bsx-check-edit">
          <label class="lbl">Command
            <input class="inp bsx-check-input" aria-label={`Check command: ${label}`} value={command} maxLength={PRECHECK_LIMITS.command} placeholder={PLACEHOLDER} spellcheck={false} autocapitalize="off" autocomplete="off"
              onCompositionStart={() => composition(true)}
              onCompositionEnd={(e) => { changeCommand(e.currentTarget.value); composition(false); }}
              onInput={(e) => { if (e.isComposing) composition(true); changeCommand(e.currentTarget.value); }} />
          </label>
          <div><NumberField label="Give up after (seconds)" min={1} max={PRECHECK_LIMITS.maxTimeoutSec} step={1} steppers={false} value={seconds} onInput={(v) => { latest.current.seconds = v; draftNo.current++; setSeconds(v); setTried(undefined); }} /></div>
          <div class="muted">
            Runs in your workspace folder before each scheduled run. Exit 0: the bot runs. Exit 1–125: skip this run, and no tokens are spent.
            Other exit codes, signals and timeouts are reported as failures. The bot does not run. The command runs as you, without asking: do not point it at a script this bot can edit.
          </div>
          {changed && <div role="status">
            The saved check changed. {check ? `Its current time limit is ${check.timeoutSec} seconds.` : "It is now off."} Your draft is still here.
            <Button size="sm" kind="ghost" disabled={!!busy || composing} onClick={reviewCurrent}>Review saved check</Button>
          </div>}
          <div class="bs-row">
            <Button size="sm" kind="primary" disabled={!!busy || composing || changed || read !== "ready" || !command.trim()} onClick={() => void write()}>Save check</Button>
            <Button size="sm" disabled={!!busy || composing || read !== "ready" || !command.trim()} onClick={() => void test()}>{busy === "test" ? "Running…" : "Run check now"}</Button>
            {check && <Button size="sm" kind="ghost" disabled={!!busy || composing || changed || read !== "ready"} onClick={() => void write(true)}>Remove check</Button>}
            <Button size="sm" kind="ghost" disabled={!!busy} onClick={cancel}>Cancel</Button>
          </div>
          {tried && <div role="status" class={tried.outcome === "failed" ? "bs-error" : "muted"}>{precheckOutcomeWords(tried)}</div>}
        </div>
      )}
      {error && <div role="alert" class="bs-error">{error}</div>}
    </section>
  );
}
