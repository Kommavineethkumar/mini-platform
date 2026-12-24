// A bot's run ledger: what fired it, what it cost and how it ended, newest first. Any run can be replayed (as a dry
// run, or for real) or put on the Test Bench with the payload it was fired with.
import { Button, Chip, Spinner } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { versionStrip } from "../../core/run-health-strip";
import type { BotRunEntry, Conversation } from "../../core/types";
import { stampText } from "../bot";
import { dur, kTokens, preciseDur, openRun } from "../common";
import type { Controller, UiState } from "../controller";
import { StatusPill } from "../parts";
import { STRIP_NOTE, rowStampText, stripLine } from "../runHealth";
import { errText, ledgerTestInput, loadBotLedger, replayBotRun, type BotLedger } from "./actions";
import { LoadFailed } from "./LoadFailed";
import type { BenchSeed } from "./TestBench";

export function RunLedger({ c, s, conv, onLoad }: { c: Controller; s: UiState; conv: Conversation; onLoad: (seed: Omit<BenchSeed, "n">) => void }) {
  const [ledger, setLedger] = useState<BotLedger | undefined>();
  const currentLedger = useRef<BotLedger>();
  const refreshVersion = useRef(0);
  const [busy, setBusy] = useState("");
  const pending = useRef(false);
  const live = useRef(true);
  useLayoutEffect(() => () => { live.current = false; }, []);
  const [note, setNote] = useState<{ ok: boolean; text: string } | undefined>();
  const [failed, setFailed] = useState<string | undefined>();
  const [rev, setRev] = useState(0);
  const running = !!s.sessions[conv.id]?.running;
  useEffect(() => {
    let on = true;
    const version = refreshVersion.current;
    const current = () => on && version === refreshVersion.current;
    void loadBotLedger(c, conv).then((l) => {
      if (current()) { currentLedger.current = l; setFailed(undefined); setLedger(l); }
    }, (e) => {
      if (current()) { currentLedger.current = undefined; setLedger(undefined); setFailed(errText(e)); }
    });
    return () => { on = false; };
  }, [conv.id, rev, running, s.tasks.runs.length]);
  const refresh = () => {
    ++refreshVersion.current;
    currentLedger.current = undefined;
    setLedger(undefined);
    setFailed(undefined);
    setRev((n) => n + 1);
  };
  const canUseLedger = () => live.current && ledger !== undefined && currentLedger.current === ledger;
  const act = async (e: BotRunEntry, what: "load" | "dry" | "live", fn: () => Promise<string>) => {
    if (!canUseLedger() || pending.current || (what === "live" && running)) return;
    const version = refreshVersion.current;
    const current = () => live.current && (what !== "load" || refreshVersion.current === version);
    pending.current = true;
    setBusy(`${what}:${e.runId}`);
    setNote(undefined);
    try {
      const text = await fn();
      if (!current()) return;
      setNote({ ok: true, text });
      setRev((n) => n + 1);
    } catch (err) {
      if (current()) setNote({ ok: false, text: errText(err) });
    } finally {
      pending.current = false;
      if (live.current) setBusy("");
    }
  };
  const load = (e: BotRunEntry) => act(e, "load", async () => {
    const version = refreshVersion.current;
    const { input, exact } = await ledgerTestInput(c, conv, e.runId);
    const text = exact ? `Loaded the run from ${stampText(e.at)}.` : `Loaded the run from ${stampText(e.at)}. Its payload is no longer kept, so only a preview could be shown.`;
    if (live.current && refreshVersion.current === version) onLoad({ input, note: text });
    return text;
  });
  const h = ledger?.health;
  const list = ledger?.entries ?? [];
  const strip = ledger ? versionStrip([...ledger.stamps.values()], ledger.versions) : [];
  return (
    <section class="bs-card bs-wide" aria-label="Run ledger">
      <div class="bs-card-title">Run ledger<span class="muted">{list.length ? `${list.length} most recent` : ""}</span><span style={{ flex: 1 }} /><Button size="sm" kind="ghost" icon="refresh" label="Refresh run ledger" onClick={refresh}>Refresh</Button></div>
      {h && (h.totalRuns > 0 || h.avgTokens !== undefined) && (
        <dl class="bsx-metrics" aria-label="Ledger health">
          <div><dt>Avg duration</dt><dd>{h.avgDurationMs !== undefined ? preciseDur(h.avgDurationMs) : "—"}</dd></div>
          <div><dt>p95 duration</dt><dd>{h.p95DurationMs !== undefined ? preciseDur(h.p95DurationMs) : "—"}</dd></div>
          <div><dt>Avg tokens</dt><dd>{h.avgTokens !== undefined ? kTokens(h.avgTokens) : "—"}</dd></div>
          <div><dt>Escalations</dt><dd>{h.escalationCount ?? 0}</dd></div>
        </dl>
      )}
      {strip.length > 0 && (
        <section aria-label="Runs by version">
          <ul class="bsx-list">{strip.map((r) => <li key={r.n}>{stripLine(r)}</li>)}</ul>
          <div class="hint">{STRIP_NOTE}</div>
        </section>
      )}
      {list.length > 0 && failed === undefined && <div class="hint" id={`${conv.id}-ledger-live`}>{running ? "Replay live is off while a run is in progress. Wait for the current run to finish." : "Replay live makes the bot really act, within its mode and the apps it may use."}</div>}
      {failed !== undefined ? <LoadFailed what="the run ledger" reason={failed} onRetry={refresh} /> : !ledger ? <div class="muted" role="status"><Spinner size={10} /> Loading the ledger…</div> : list.length ? (
        <ul class="bsx-list bsx-ledger">
          {list.map((e) => (
            <li class="bsx-ledger-row" key={e.runId} data-run={e.runId}>
              <div class="bs-row">
                <StatusPill status={e.status} />
                <b>{e.source}</b>
                {e.dryRun && <Chip>Dry run</Chip>}
                {e.escalated && <Chip tone="warn">Escalated</Chip>}
                {e.deadLetterId && <Chip tone="danger">Undelivered</Chip>}
                <span class="muted">{[stampText(e.at), e.durationMs !== undefined ? dur(e.durationMs) : "", `${e.steps} step${e.steps === 1 ? "" : "s"}`, `${kTokens(e.tokens.inputTokens + e.tokens.outputTokens)} tokens`, e.model ?? "", rowStampText(ledger?.stamps.get(e.runId), ledger?.versions ?? []) ?? ""].filter(Boolean).join(" · ")}</span>
              </div>
              {(e.error || e.summary) && <div class={e.error ? "bs-dlq-err" : "muted"}>{(e.error ?? e.summary)!.slice(0, 240)}</div>}
              {e.payloadPreview && <code class="bsx-preview">{e.payloadPreview}</code>}
              {e.handoffs?.length ? <div class="hint">Handed off to {e.handoffs.map((x) => `${x.targetBotTitle ?? "a bot"} (${x.status})`).join(", ")}.</div> : null}
              <div class="bs-row">
                <Button size="sm" icon="play" label={`Replay as dry run: ${e.source} ${stampText(e.at)}`} disabled={!!busy} onClick={() => void act(e, "dry", () => replayBotRun(c, conv.id, e.runId, true))}>{busy === `dry:${e.runId}` ? "Replaying…" : "Replay as dry run"}</Button>
                <Button size="sm" kind="ghost" label={`Replay live: ${e.source} ${stampText(e.at)}`} disabled={!!busy || running} describedBy={`${conv.id}-ledger-live`} onClick={() => void act(e, "live", () => replayBotRun(c, conv.id, e.runId, false))}>Replay live</Button>
                <Button size="sm" kind="ghost" icon="shield" label={`Load into Test Bench: ${e.source} ${stampText(e.at)}`} disabled={!!busy} onClick={() => void load(e)}>Load into Test Bench</Button>
                <Button size="sm" kind="ghost" label={`Open trace: ${e.source} ${stampText(e.at)}`} onClick={() => { if (canUseLedger()) openRun(c, e.runId); }}>Open trace</Button>
              </div>
            </li>
          ))}
        </ul>
      ) : <div class="muted">{conv.title} has no ledger entries yet. Every automated run, replay and dry run is recorded here.</div>}
      {note && <div class={note.ok ? "bs-ok" : "bs-error"} role={note.ok ? "status" : "alert"}>{note.text}</div>}
    </section>
  );
}
