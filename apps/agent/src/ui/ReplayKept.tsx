// Replay (labs, app setting `labsReplay`): "What this chat keeps", at the foot of the world view. Opening it reads, from
// the store only, each run's kept copies of files (before and after its changes) and their size (core/replay-copies.ts),
// the storage view for the hub's "needs a checkpoint per step, so storage grows with long runs". Each run offers "Let go
// of these copies…": the first press only says what that costs (which files a rewind could no longer put back, which it
// still removes); the copies go only on the second press. For a long chat, "Let go of everything before turn N…" does
// the same for every earlier run in one change of the chat, again said first and done only on a second press. Undo keeps
// them again: the controller holds the last let-go until another message is sent, so closing and opening Replay keeps
// it. Nothing on disk changes, the chat keeps every message, and it is refused while a run is going or while Undo rewind
// needs them (those runs are named and left out of the one-press let-go).
import { Button } from "@mini/kit";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { replayTurns } from "../core/replay";
import { sizeText, type KeptCopies, type KeptRun, type LetGoBeforeScope, type LetGoDone, type LetGoResult, type LetGoScope, type LetGoUndo } from "../core/replay-copies";
import type { Conversation } from "../core/types";
import { shownMasked } from "./numbersShown";

/** What the view needs from the controller. */
export interface KeptSource {
  replayKept(conv: Conversation): Promise<KeptCopies>;
  replayLetGoCheck(conv: Conversation, checkpointId: string): Promise<{ ok: true; scope: LetGoScope } | { ok: false; reason: string }>;
  replayLetGo(conv: Conversation, checkpointId: string): Promise<LetGoResult>;
  replayUndoLetGo(conv: Conversation, undo: LetGoUndo | readonly LetGoUndo[]): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** The last let-go in this chat that Undo can still take back, kept outside this view. Absent: Undo lasts while the view is open. */
  replayLetGoHeld?(conv: Conversation): LetGoDone | undefined;
  /** "Let go of everything before turn N…": checked first, then done on a second press. Absent where it can't. */
  replayLetGoBeforeCheck?(conv: Conversation, before: number): Promise<{ ok: true; scope: LetGoBeforeScope } | { ok: false; reason: string }>;
  replayLetGoBefore?(conv: Conversation, before: number, seen: readonly string[]): Promise<{ ok: true; done: LetGoDone } | { ok: false; reason: string }>;
}

type Ask =
  | { at: "checking"; id: string }
  | { at: "refused"; id: string; reason: string }
  | { at: "checked"; id: string; scope: LetGoScope }
  | { at: "doing"; id: string; scope: LetGoScope };

type Bulk =
  | { at: "checking"; before: number }
  | { at: "refused"; before: number; reason: string }
  | { at: "checked"; before: number; scope: LetGoBeforeScope }
  | { at: "doing"; before: number; scope: LetGoBeforeScope };

type Done = { at: "done" | "undoing" | "undone"; done: LetGoDone };

/** At most this many file names are listed under a run; the rest are counted. */
export const KEPT_NAMES_SHOWN = 3;
/** At most this many files are listed in the check for everything before a turn; the rest are counted. */
export const BEFORE_FILES_SHOWN = 8;

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const runName = (r: { turn?: number }) => (r.turn ? `turn ${r.turn}` : "a set-aside turn");
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** "from turn 2", "from before turn 3". */
const whatOf = (d: LetGoDone) => (d.before ? `from before turn ${d.before}` : `from ${runName(d.undos[0] ?? {})}`);

/** Round two hundred and thirty: each file's name with a card or routing number masked. */
function names(labels: readonly string[]): string {
  const shown = labels.slice(0, KEPT_NAMES_SHOWN).map(shownMasked).join(", ");
  return labels.length > KEPT_NAMES_SHOWN ? `${shown} and ${labels.length - KEPT_NAMES_SHOWN} more` : shown;
}

export function ReplayKept({ c, conv }: { c: KeptSource; conv: Conversation }) {
  const [open, setOpen] = useState(false);
  const [kept, setKept] = useState<KeptCopies | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [readFailed, setReadFailed] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [ask, paintAsk] = useState<Ask | undefined>(undefined);
  const askRef = useRef<Ask>();
  const visible = useRef(false);
  const opening = useRef<symbol>();
  const setAsk = (next?: Ask) => { askRef.current = next; paintAsk(next); };
  const isAsk = (candidate: Ask) => askRef.current === candidate;
  const [bulk, paintBulk] = useState<Bulk>();
  const bulkRef = useRef<Bulk>();
  const [bulkReadError, setBulkReadError] = useState("");
  const setBulk = (next?: Bulk) => { bulkRef.current = next; paintBulk(next); };
  const retireBulkPreview = () => {
    if (bulkRef.current?.at !== "doing") setBulk();
    setBulkReadError("");
  };
  useLayoutEffect(() => {
    if (visible.current) opening.current = Symbol();
    paintAsk(undefined);
    retireBulkPreview();
    return () => { opening.current = undefined; askRef.current = undefined; };
  }, [conv.id]);
  const toggle = () => {
    visible.current = !visible.current;
    opening.current = visible.current ? Symbol() : undefined;
    // Hiding dismisses previews, not a release the person already confirmed.
    if (!visible.current) {
      if (askRef.current?.at !== "doing") setAsk();
      retireBulkPreview();
    }
    setOpen(visible.current);
  };
  const [done, setDone] = useState<Done | undefined>(() => {
    const d = c.replayLetGoHeld?.(conv);
    return d ? { at: "done", done: d } : undefined;
  });
  const turnCount = replayTurns(conv).length;
  const [before, setBefore] = useState(turnCount);
  const box = useRef<HTMLElement>(null);
  // Read again whenever the chat's checkpoints change (a let-go, its Undo, a new run), while the list is open.
  useEffect(() => {
    if (!open) return;
    let current = true;
    setBusy(true);
    c.replayKept(conv).then(
      (k) => { if (current) { setKept(k); setReadFailed(false); setBusy(false); } },
      () => { if (current) { setKept(undefined); setReadFailed(true); setBusy(false); } },
    );
    return () => { current = false; };
  }, [open, conv.id, conv.checkpoints, readAttempt]);

  const focus = (text: string) => {
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 0) as unknown as number;
    raf(() => [...(box.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim().startsWith(text) && !b.disabled)?.focus());
  };
  useEffect(() => {
    if (ask?.at === "checked") focus("Let go of");
    else if (ask?.at === "refused") focus("Close");
  }, [ask?.at]);
  useEffect(() => {
    if (done?.at === "done") focus("Undo");
    // Undo goes with its press, and the keyboard would fall to the page: on to the button that lists what is kept.
    else if (done?.at === "undone" && (!document.activeElement || document.activeElement === document.body)) focus(open ? "Hide what" : "Show what");
  }, [done?.at]);
  useEffect(() => {
    if (bulk?.at === "checked") focus("Let go of");
    else if (bulk?.at === "refused") focus("Close");
  }, [bulk?.at]);
  // A message sent or another chat opened: the held Undo may be gone, and the turn picked may no longer exist.
  useEffect(() => {
    const d = c.replayLetGoHeld?.(conv);
    if (c.replayLetGoHeld) setDone((cur) => (d ? (cur && cur.done.undos === d.undos ? cur : { at: "done", done: d }) : cur?.at === "undone" ? cur : undefined));
    setBefore((b) => (b >= 2 && b <= turnCount ? b : turnCount));
    setBulk(undefined);
    setBulkReadError("");
  }, [conv.id, conv.items.length]);
  const bulkOn = !!(c.replayLetGoBeforeCheck && c.replayLetGoBefore);
  const until = c.replayLetGoHeld ? "until you send another message or close the Agent" : "until you close Replay";

  const check = async (r: KeptRun) => {
    const view = opening.current;
    if (!view || (askRef.current && askRef.current.at !== "refused")) return;
    const checking: Ask = { at: "checking", id: r.checkpointId };
    const current = () => opening.current === view && isAsk(checking);
    setError("");
    setAsk(checking);
    try {
      const res = await c.replayLetGoCheck(conv, r.checkpointId);
      if (!current()) return;
      setAsk(res.ok ? { at: "checked", id: r.checkpointId, scope: res.scope } : { at: "refused", id: r.checkpointId, reason: res.reason });
    } catch (e) {
      if (!current()) return;
      setAsk();
      setError(`Mini could not check these copies: ${errText(e)}`);
    }
  };
  const confirm = async () => {
    const view = opening.current;
    if (!view || ask?.at !== "checked" || !isAsk(ask)) return;
    const { id, scope } = ask;
    const releasing: Ask = { at: "doing", id, scope };
    setError("");
    setAsk(releasing);
    const refused = (reason: string) => {
      if (!isAsk(releasing)) return;
      setAsk(opening.current === view ? ask : undefined);
      setError(reason);
    };
    try {
      const res = await c.replayLetGo(conv, id);
      if (!isAsk(releasing)) return;
      if (res.ok) { setAsk(); setDone({ at: "done", done: c.replayLetGoHeld?.(conv) ?? { undos: [res.undo], copies: res.copies, bytes: res.bytes } }); }
      else refused(res.reason);
    } catch (e) {
      refused(errText(e));
    }
  };
  const undo = async () => {
    if (done?.at !== "done") return;
    setError("");
    setDone({ ...done, at: "undoing" });
    try {
      const res = await c.replayUndoLetGo(conv, done.done.undos);
      if (res.ok) setDone({ at: "undone", done: done.done });
      else { setDone({ ...done, at: "done" }); setError(res.reason); }
    } catch (e) {
      setDone({ ...done, at: "done" });
      setError(errText(e));
    }
  };
  const checkBefore = async () => {
    const view = opening.current;
    if (!view || !c.replayLetGoBeforeCheck || (bulkRef.current && bulkRef.current.at !== "refused")) return;
    const n = before;
    const checking: Bulk = { at: "checking", before: n };
    const current = () => opening.current === view && bulkRef.current === checking;
    setError("");
    setBulkReadError("");
    setBulk(checking);
    try {
      const res = await c.replayLetGoBeforeCheck(conv, n);
      if (current()) setBulk(res.ok ? { at: "checked", before: n, scope: res.scope } : { at: "refused", before: n, reason: res.reason });
    } catch (e) {
      if (!current()) return;
      setBulk();
      setBulkReadError(`Mini could not check these copies: ${errText(e)}`);
    }
  };
  const confirmBefore = async () => {
    const view = opening.current;
    if (!view || bulk?.at !== "checked" || bulkRef.current !== bulk || !c.replayLetGoBefore) return;
    const { before: n, scope } = bulk;
    setError("");
    setBulk({ at: "doing", before: n, scope });
    const refused = (reason: string) => {
      setBulk(opening.current === view ? bulk : undefined);
      setError(reason);
    };
    try {
      const res = await c.replayLetGoBefore(conv, n, scope.runs.map((r) => r.checkpointId));
      if (res.ok) { setBulk(); setDone({ at: "done", done: res.done }); }
      else refused(res.reason);
    } catch (e) {
      refused(errText(e));
    }
  };
  const cancelBefore = () => {
    setBulk();
    setBulkReadError("");
    setError("");
    focus("Let go of everything before turn");
  };
  const cancel = (review: Ask) => {
    if (!opening.current || !isAsk(review) || review.at === "doing") return;
    setAsk();
    setError("");
    focus(`Let go of the copies from ${runName(kept?.runs.find((r) => r.checkpointId === review.id) ?? {})}`);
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
            <div style={row}><Button size="sm" kind="ghost" onClick={() => cancel(ask)}>Close</Button></div>
          </>
        ) : (
          <>
            <span>Frees about {sizeText(ask.scope.bytes)}. The chat keeps every message, and nothing on disk changes.</span>
            {(ask.scope.lost.length > 0 || ask.scope.made.length > 0) && (
              <ul aria-label="What a rewind could still do" style={list}>
                {ask.scope.lost.map((l) => <li key={l}>{shownMasked(l)}: a rewind to {runName(r)} or earlier could no longer put it back.</li>)}
                {ask.scope.made.map((l) => <li key={l}>{shownMasked(l)}: a rewind still removes it, since this run made it.</li>)}
              </ul>
            )}
            <div style={row}>
              <Button size="sm" kind="primary" disabled={ask.at === "doing"} onClick={() => void confirm()}>
                {ask.at === "doing" ? "Letting go…" : `Let go of ${plural(ask.scope.copies, "copy", "copies")}`}
              </Button>
              <Button size="sm" kind="ghost" disabled={ask.at === "doing"} onClick={() => cancel(ask)}>Cancel</Button>
            </div>
          </>
        )}
      </fieldset>
    );
  };

  const bulkAsk = () => {
    if (!bulk || bulk.at === "checking") return null;
    const n = bulk.before;
    const files = bulk.at === "refused" ? [] : [
      ...bulk.scope.lost.map((l) => `${shownMasked(l)}: a rewind to before turn ${n} could no longer put it back.`),
      ...bulk.scope.made.map((l) => `${shownMasked(l)}: a rewind still removes it, since a run made it.`),
    ];
    return (
      <fieldset class="ag-replay-kept-ask" aria-labelledby="ag-replay-kept-before-h" style={panel}>
        <b id="ag-replay-kept-before-h">Let go of every copy from before turn {n}?</b>
        {bulk.at === "refused" ? (
          <>
            <span>{bulk.reason}</span>
            <div style={row}><Button size="sm" kind="ghost" onClick={cancelBefore}>Close</Button></div>
          </>
        ) : (
          <>
            <span>Frees about {sizeText(bulk.scope.bytes)} from {plural(bulk.scope.runs.length, "run")}. Copies from turn {n} on stay. The chat keeps every message, and nothing on disk changes.</span>
            {(files.length > 0 || bulk.scope.kept.length > 0) && (
              <ul aria-label="What a rewind could still do" style={list}>
                {files.slice(0, BEFORE_FILES_SHOWN).map((t) => <li key={t}>{t}</li>)}
                {files.length > BEFORE_FILES_SHOWN && <li>{plural(files.length - BEFORE_FILES_SHOWN, "more file")}.</li>}
                {bulk.scope.kept.map((k) => <li key={`kept${k.turn}`}>Turn {k.turn} keeps its copies: {k.reason}</li>)}
              </ul>
            )}
            <div style={row}>
              <Button size="sm" kind="primary" disabled={bulk.at === "doing"} onClick={() => void confirmBefore()}>
                {bulk.at === "doing" ? "Letting go…" : `Let go of ${plural(bulk.scope.copies, "copy", "copies")}`}
              </Button>
              <Button size="sm" kind="ghost" disabled={bulk.at === "doing"} onClick={cancelBefore}>Cancel</Button>
            </div>
          </>
        )}
      </fieldset>
    );
  };

  const visibleError = error || (open ? bulkReadError : "");
  return (
    <section ref={box} class="ag-replay-kept" aria-labelledby="ag-replay-kept-h" aria-busy={open && busy}
      style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0, paddingTop: "var(--sp-2)", borderTop: "var(--bw) solid var(--hair)" }}>
      <div style={row}>
        <b id="ag-replay-kept-h">What this chat keeps</b>
        <Button size="sm" kind="ghost" expanded={open} onClick={toggle}
          title="List the copies of files this chat keeps for rewinds, run by run, and their size. Reading changes nothing.">
          {open ? "Hide what this chat keeps" : "Show what this chat keeps"}
        </Button>
      </div>
      <span class="muted">Copies of each file from before and after a run's changes, so a rewind can put them back.</span>
      {visibleError && <div role="alert" style={{ color: "var(--danger-ink)" }}>{shownMasked(visibleError)}</div>}
      {open && busy && <span class="muted" role="status">Checking what this chat keeps…</span>}
      {open && readFailed && (
        <div style={row}>
          {!busy && <span role="alert" style={{ color: "var(--danger-ink)" }}>Mini could not read what this chat keeps.</span>}
          <Button size="sm" kind="ghost" disabled={busy} onClick={() => setReadAttempt((n) => n + 1)}>Retry reading copies</Button>
        </div>
      )}
      <div role="status">
        {done?.at === "done" || done?.at === "undoing"
          ? `Let go of ${plural(done.done.copies, "copy", "copies")} ${whatOf(done.done)}, about ${sizeText(done.done.bytes)} freed. Undo keeps them again ${until}.`
          : done?.at === "undone" ? `${cap(`the copies ${whatOf(done.done)}`)} are kept again.` : ""}
      </div>
      {(done?.at === "done" || done?.at === "undoing") && (
        <div style={row}>
          <Button size="sm" kind="ghost" icon="undo" disabled={done.at === "undoing"} onClick={() => void undo()}
            title="Keep these copies again, as they were">
            {done.at === "undoing" ? "Undoing…" : "Undo"}
          </Button>
        </div>
      )}
      {open && !busy && kept && (
        kept.runs.length ? (
          <>
            <span>{plural(kept.copies, "copy", "copies")}, about {sizeText(kept.bytes)}, from {plural(kept.runs.length, "run")}.</span>
            {bulkOn && turnCount >= 2 && kept.runs.some((r) => r.turn && r.turn < turnCount && r.copies > 0) && (
              <div class="ag-replay-kept-before" style={{ display: "flex", flexDirection: "column", gap: "var(--sp-1)", minWidth: 0 }}>
                <div style={row}>
                  <label style={row}>
                    <span>Keep copies from</span>
                    <select class="inp" value={String(before)} disabled={!!bulk && bulk.at !== "refused"}
                      onChange={(e) => { setBefore(Number(e.currentTarget.value)); retireBulkPreview(); }}>
                      {Array.from({ length: turnCount - 1 }, (_, i) => i + 2).map((t) => (
                        <option key={t} value={String(t)}>{t === turnCount ? `turn ${t}, the last` : `turn ${t} on`}</option>
                      ))}
                    </select>
                  </label>
                  <Button size="sm" kind="ghost" disabled={(!!bulk && bulk.at !== "refused") || (!!ask && ask.at !== "refused")}
                    onClick={() => void checkBefore()}
                    title="See what letting go of every older copy would cost. Nothing changes until you confirm.">
                    {bulk?.at === "checking" ? "Checking…" : `Let go of everything before turn ${before}…`}
                  </Button>
                </div>
                {bulkAsk()}
              </div>
            )}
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
                      <Button size="sm" kind="ghost" describedBy={`ag-replay-kept-r${i}`} disabled={(!!ask && ask.at !== "refused") || (!!bulk && bulk.at !== "refused")}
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
