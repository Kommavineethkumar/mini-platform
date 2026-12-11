// Replay (labs, app setting `labsReplay`): "What this chat keeps", at the foot of the world view. Opening it reads, from
// the store only, each run's kept copies of files (before and after its changes) and their size (core/replay-copies.ts),
// the storage view for the hub's "needs a checkpoint per step, so storage grows with long runs". Each run offers "Let go
// of these copies…": the first press only says what that costs (which files a rewind could no longer put back, which it
// still removes); the copies go only on the second press, and Undo keeps them again until Replay is closed. Nothing on
// disk changes, the chat keeps every message, and it is refused while a run is going or while Undo rewind needs them.
import { Button } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { sizeText, type KeptCopies, type KeptRun, type LetGoResult, type LetGoScope, type LetGoUndo } from "../core/replay-copies";
import type { Conversation } from "../core/types";

/** What the view needs from the controller. */
export interface KeptSource {
  replayKept(conv: Conversation): Promise<KeptCopies>;
  replayLetGoCheck(conv: Conversation, checkpointId: string): Promise<{ ok: true; scope: LetGoScope } | { ok: false; reason: string }>;
  replayLetGo(conv: Conversation, checkpointId: string): Promise<LetGoResult>;
  replayUndoLetGo(conv: Conversation, undo: LetGoUndo): Promise<{ ok: true } | { ok: false; reason: string }>;
}

type Ask =
  | { at: "checking"; id: string }
  | { at: "refused"; id: string; reason: string }
  | { at: "checked"; id: string; scope: LetGoScope }
  | { at: "doing"; id: string; scope: LetGoScope };

type Done =
  | { at: "done"; undo: LetGoUndo; copies: number; bytes: number }
  | { at: "undoing"; undo: LetGoUndo; copies: number; bytes: number }
  | { at: "undone"; undo: LetGoUndo };

/** At most this many file names are listed under a run; the rest are counted. */
export const KEPT_NAMES_SHOWN = 3;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const runName = (r: { turn?: number }) => (r.turn ? `turn ${r.turn}` : "a set-aside turn");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

function names(labels: readonly string[]): string {
  const shown = labels.slice(0, KEPT_NAMES_SHOWN).join(", ");
  return labels.length > KEPT_NAMES_SHOWN ? `${shown} and ${labels.length - KEPT_NAMES_SHOWN} more` : shown;
}

export function ReplayKept({ c, conv }: { c: KeptSource; conv: Conversation }) {
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState<KeptCopies | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [ask, setAsk] = useState<Ask | undefined>(undefined);
  const [done, setDone] = useState<Done | undefined>(undefined);
  const box = useRef<HTMLElement>(null);
  const seq = useRef(0);

  // Read again whenever the chat's checkpoints change (a let-go, its Undo, a new run), while the list is open.
  useEffect(() => {
    if (!open) return;
    const n = ++seq.current;
    setBusy(true);
    c.replayKept(conv).then(
      (k) => { if (n === seq.current) { setKept(k); setError(""); setBusy(false); } },
      (e: unknown) => { if (n === seq.current) { setError(`Mini could not read what this chat keeps: ${errText(e)}`); setBusy(false); } },
    );
  }, [open, conv.id, conv.checkpoints]);

  const focus = (text: string) => {
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 0) as unknown as number;
    raf(() => [...(box.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text) && !b.disabled)?.focus());
  };
  useEffect(() => {
    if (ask?.at === "checked") focus("Let go of");
    else if (ask?.at === "refused") focus("Close");
  }, [ask?.at]);
  useEffect(() => { if (done?.at === "done") focus("Undo"); }, [done?.at]);

  const check = async (r: KeptRun) => {
    setError("");
    setAsk({ at: "checking", id: r.checkpointId });
    try {
      const res = await c.replayLetGoCheck(conv, r.checkpointId);
      setAsk(res.ok ? { at: "checked", id: r.checkpointId, scope: res.scope } : { at: "refused", id: r.checkpointId, reason: res.reason });
    } catch (e) {
      setAsk(undefined);
      setError(`Mini could not check these copies: ${errText(e)}`);
    }
  };
  const confirm = async () => {
    if (ask?.at !== "checked") return;
    const { id, scope } = ask;
    setError("");
    setAsk({ at: "doing", id, scope });
    try {
      const res = await c.replayLetGo(conv, id);
      if (res.ok) { setAsk(undefined); setDone({ at: "done", undo: res.undo, copies: res.copies, bytes: res.bytes }); }
      else { setAsk({ at: "checked", id, scope }); setError(res.reason); }
    } catch (e) {
      setAsk({ at: "checked", id, scope });
      setError(errText(e));
    }
  };
  const undo = async () => {
    if (done?.at !== "done") return;
    setError("");
    setDone({ ...done, at: "undoing" });
    try {
      const res = await c.replayUndoLetGo(conv, done.undo);
      if (res.ok) setDone({ at: "undone", undo: done.undo });
      else { setDone({ ...done, at: "done" }); setError(res.reason); }
    } catch (e) {
      setDone({ ...done, at: "done" });
      setError(errText(e));
    }
  };
  const cancel = (id: string) => {
    setAsk(undefined);
    setError("");
    focus(`Let go of the copies from ${runName(kept?.runs.find((r) => r.checkpointId === id) ?? {})}`);
  };

  const row = { display: "flex", flexWrap: "wrap", alignItems: "center", gap: "var(--sp-15)" } as const;
  const list = { margin: 0, paddingLeft: "var(--sp-4)", display: "flex", flexDirection: "column", gap: "var(--sp-05)" } as const;
  const panel = { display: "flex", flexDirection: "column", gap: "var(--sp-1)", padding: "var(--sp-15) var(--sp-2)", borderRadius: "var(--r-md)", background: "var(--wash)", minWidth: 0, margin: 0, border: 0 } as const;

  const askFor = (r: KeptRun) => {
    if (ask?.id !== r.checkpointId || ask.at === "checking") return null;
    const hid = `ag-replay-kept-ask-${r.checkpointId}`;
    return (
      <fieldset class="ag-replay-kept-ask" aria-labelledby={hid} style={panel}>
        <b id={hid}>Let go of the copies from {runName(r)}?</b>
        {ask.at === "refused" ? (
          <>
            <span>{ask.reason}</span>
            <div style={row}><Button size="sm" kind="ghost" onClick={() => cancel(r.checkpointId)}>Close</Button></div>
          </>
        ) : (
          <>
            <span>Frees about {sizeText(ask.scope.bytes)}. The chat keeps every message, and nothing on disk changes.</span>
            {(ask.scope.lost.length > 0 || ask.scope.made.length > 0) && (
              <ul aria-label="What a rewind could still do" style={list}>
                {ask.scope.lost.map((l) => <li key={l}>{l}: a rewind to {runName(r)} or earlier could no longer put it back.</li>)}
                {ask.scope.made.map((l) => <li key={l}>{l}: a rewind still removes it, since this run made it.</li>)}
              </ul>
            )}
            <div style={row}>
              <Button size="sm" kind="primary" disabled={ask.at === "doing"} onClick={() => void confirm()}>
                {ask.at === "doing" ? "Letting go…" : `Let go of ${plural(ask.scope.copies, "copy", "copies")}`}
              </Button>
              <Button size="sm" kind="ghost" disabled={ask.at === "doing"} onClick={() => cancel(r.checkpointId)}>Cancel</Button>
            </div>
          </>
        )}
      </fieldset>
    );
  };

  return (
    <section ref={box} class="ag-replay-kept" aria-labelledby="ag-replay-kept-h" aria-busy={busy}
      style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0, paddingTop: "var(--sp-2)", borderTop: "var(--bw) solid var(--hair)" }}>
      <div style={row}>
        <b id="ag-replay-kept-h">What this chat keeps</b>
        <Button size="sm" kind="ghost" expanded={open} onClick={() => setOpen((v) => !v)}
          title="List the copies of files this chat keeps for rewinds, run by run, and their size. Reading changes nothing.">
          {open ? "Hide what this chat keeps" : "Show what this chat keeps"}
        </Button>
      </div>
      <span class="muted">Copies of each file from before and after a run's changes, so a rewind can put them back.</span>
      {error && <div role="alert" style={{ color: "var(--danger-ink)" }}>{error}</div>}
      <div role="status">
        {done?.at === "done" || done?.at === "undoing"
          ? `Let go of ${plural(done.copies, "copy", "copies")} from ${runName(done.undo)}, about ${sizeText(done.bytes)} freed. Undo keeps them again until you close Replay.`
          : done?.at === "undone" ? `${cap(`the copies from ${runName(done.undo)}`)} are kept again.` : ""}
      </div>
      {(done?.at === "done" || done?.at === "undoing") && (
        <div style={row}>
          <Button size="sm" kind="ghost" icon="history" disabled={done.at === "undoing"} onClick={() => void undo()}
            title="Keep these copies again, as they were">
            {done.at === "undoing" ? "Undoing…" : "Undo"}
          </Button>
        </div>
      )}
      {open && kept && (
        kept.runs.length ? (
          <>
            <span>{plural(kept.copies, "copy", "copies")}, about {sizeText(kept.bytes)}, from {plural(kept.runs.length, "run")}.</span>
            <ul aria-labelledby="ag-replay-kept-h" style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-15)" }}>
              {kept.runs.map((r, i) => (
                <li key={r.checkpointId} class="ag-replay-kept-run" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-05)", minWidth: 0 }}>
                  <div style={row}>
                    <span id={`ag-replay-kept-r${i}`}>{cap(runName(r))}</span>
                    <span class="muted">{r.copies ? `${plural(r.copies, "copy", "copies")} · ${sizeText(r.bytes)}` : "Nothing kept"}</span>
                  </div>
                  {r.labels.length > 0 && <span class="muted" style={{ overflowWrap: "anywhere" }}>{names(r.labels)}</span>}
                  {r.letGo > 0 && <span class="muted">{plural(r.letGo, "change")} already let go: a rewind can't put {r.letGo === 1 ? "it" : "them"} back.</span>}
                  {r.held ? (r.copies > 0 && <span class="muted">{r.held}</span>) : (
                    <div style={row}>
                      <Button size="sm" kind="ghost" describedBy={`ag-replay-kept-r${i}`} disabled={!!ask && ask.at !== "refused"}
                        onClick={() => void check(r)}
                        title="See what letting go of these copies would cost. Nothing changes until you confirm.">
                        {ask?.at === "checking" && ask.id === r.checkpointId ? "Checking…" : `Let go of the copies from ${runName(r)}…`}
                      </Button>
                    </div>
                  )}
                  {askFor(r)}
                </li>
              ))}
            </ul>
          </>
        ) : <span>No copies are kept in this chat.</span>
      )}
    </section>
  );
}
