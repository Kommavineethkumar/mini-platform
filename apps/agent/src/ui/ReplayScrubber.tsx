// Replay (labs, app setting `labsReplay`): the scrubber. A "Replay" control in the chat header opens the kit's
// RewindScrubber over this chat's turns. Dragging or arrowing through it previews, read only, the chat as it was after
// that turn: the later items are dimmed in the thread, and a side summary lists each file the kept checkpoints cover as
// it was then and what the later turns did that no rewind takes back. Below it, "the world at this step" (ReplayWorld)
// shows each file as it was then, the change since and the tool steps so far. Nothing changes until "Rewind to here", which
// takes the existing path (`Controller.rewindToMessage`, to just before the next turn's message, so this turn is kept).
// Each file that would go back has a ticked box in the side list: untick it to keep that file as it is now while the turns
// go back. Escape closes it; it is closed while a run goes.
import { Button, Checkbox, Icon, RewindScrubber, reducedMotion, type RewindItem } from "@mini/kit";
import type { JSX } from "preact";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { replayAt, replayTurns } from "../core/replay";
import type { Conversation } from "../core/types";
import type { Controller } from "./controller";
import { ReplayWorld } from "./ReplayWorld";
import type { UiState } from "./uiState";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const clip = (t: string, n = 48) => { const s = t.replace(/\s+/g, " ").trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s || "(no text)"; };
/** At most this many files and outside actions are named; the rest are counted. */
const FILES_SHOWN = 8;
const OUTSIDE_SHOWN = 6;

/** How a turn is named on the slider and to screen readers: "Turn 3 of 7: ‘Rewrite it’". */
export const turnText = (n: number, total: number, text: string) => `Turn ${n} of ${total}: ‘${clip(text)}’`;

/** The header's "Replay" control: opens and closes the scrubber; disabled while a run goes. */
export function ReplayControl({ open, locked, onToggle }: { open: boolean; locked: boolean; onToggle: () => void }) {
  return (
    <Button size="sm" kind="ghost" icon="history" class="ag-replay-control" pressed={open} disabled={locked} onClick={onToggle}
      title={locked ? "Replay: wait for the run to finish first" : "Replay: scrub back through this chat's turns and preview them, read only"}>
      Replay
    </Button>
  );
}

/** Props for an item of the thread that comes after the previewed turn: dimmed and not interactive. Plain otherwise. */
export function replayLaterProps(later: boolean): { style: JSX.CSSProperties; inert?: boolean; "data-replay-later"?: string } {
  if (!later) return { style: { display: "contents" } };
  return {
    style: { display: "flex", flexDirection: "column", gap: "inherit", opacity: 0.38, ...(reducedMotion() ? {} : { transition: "opacity var(--dur-base) var(--ease)" }) },
    inert: true, "data-replay-later": "",
  };
}

export interface ReplayScrubberProps {
  c: Controller;
  s: UiState;
  conv: Conversation;
  /** A run is going: nothing can be rewound. */
  locked: boolean;
  /** The item the thread is dimmed from (the next turn's message), or undefined at the newest turn and on close. */
  onPreview: (laterFrom: string | undefined) => void;
  onClose: () => void;
  /**
   * Opened from a step row of the run view: start at that turn (and, with `step`, that step in the world view); with
   * `rewind`, focus lands on "Rewind to here" instead of the slider. A new `n` moves an open scrubber there.
   */
  focus?: { turn: number; step?: string; rewind?: boolean; n: number };
}

/** The scrubber over this chat's turns, with the side summary of the previewed turn and "Rewind to here". */
export function ReplayScrubber({ c, s, conv, locked, onPreview, onClose, focus }: ReplayScrubberProps) {
  const turns = useMemo(() => replayTurns(conv), [conv.items]);
  const total = turns.length;
  const turnNow = useRef(focus?.turn ?? total);
  const [turn, setTurn] = useState(turnNow.current);
  const selectTurn = (next: number) => { turnNow.current = next; setTurn(next); };
  const [busy, setBusy] = useState(false);
  const action = useRef<"ready" | "rewinding" | "closed">("ready");
  useLayoutEffect(() => () => { action.current = "closed"; }, []);
  const [error, setError] = useState("");
  /** Files the person unticked: kept as they are now by "Rewind to here", at whichever turn. */
  const keepNow = useRef<ReadonlySet<string>>(new Set());
  const [keep, setKeep] = useState(keepNow.current);
  const toggle = (label: string, back: boolean) => {
    if (action.current !== "ready") return;
    const next = new Set(keepNow.current);
    if (back) next.delete(label); else next.add(label);
    keepNow.current = next;
    setKeep(next);
  };
  const root = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; el: HTMLElement } | null>(null);
  const k = Math.max(1, Math.min(total, turn));
  const point = useMemo(() => (total ? replayAt(conv, s.runs, k, turns) : undefined), [conv, s.runs, k, turns]);
  const cur = turns[k - 1];
  const value = cur ? turnText(k, total, cur.text) : "";

  // The kit sorts by time; a strictly rising stand-in keeps the turns in thread order even when two share a clock time.
  const items = useMemo<RewindItem[]>(() => {
    let prev = -Infinity;
    return turns.map((t, i) => {
      const ts = Math.max(t.at, prev + 1);
      prev = ts;
      const later = total - i - 1;
      return { id: t.itemId, label: turnText(i + 1, total, t.text), ts, summary: later ? `Rewind keeps this turn and sets aside ${plural(later, "later turn")}.` : "The chat as it is now." };
    });
  }, [turns, total]);

  // The thread follows the preview: later items dimmed, the boundary brought into view.
  useEffect(() => {
    onPreview(point?.rewindItemId);
    const id = point?.rewindItemId;
    if (!id) return;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 0) as unknown as number;
    raf(() => {
      const el = [...document.querySelectorAll<HTMLElement>("[data-item]")].find((e) => e.dataset.item === id);
      el?.scrollIntoView?.({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    });
  }, [point?.rewindItemId]);
  useEffect(() => () => onPreview(undefined), []);
  // Focus lands on the slider when it opens, so the arrows work at once, and goes back to the Replay control on close.
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const box = root.current;
    box?.querySelector<HTMLElement>('[role="slider"]')?.focus();
    return () => {
      const at = document.activeElement;
      if ((!at || at === document.body || box?.contains(at)) && opener?.isConnected) opener.focus();
    };
  }, []);
  // From a step row: move to its turn; "Rewind to here" puts focus on the scrubber's own Rewind button (it still needs a press).
  useEffect(() => {
    if (!focus) return;
    setError("");
    selectTurn(Math.max(1, Math.min(total, focus.turn)));
    if (!focus.rewind) return;
    const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (f: () => void) => setTimeout(f, 0) as unknown as number;
    raf(() => [...(root.current?.querySelectorAll<HTMLButtonElement>(".mk-rewind button") ?? [])].find((b) => !b.disabled && b.textContent?.trim() === "Rewind to here")?.focus());
  }, [focus?.n]);
  // The kit's value text adds a relative time; the turn and its message are what a screen reader should hear.
  useLayoutEffect(() => { root.current?.querySelector('[role="slider"]')?.setAttribute("aria-valuetext", value); });

  const pick = (i: number) => { setError(""); selectTurn(Math.max(1, Math.min(total, i + 1))); };
  const fromPointer = (e: PointerEvent, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (!r.width || total < 2) return;
    pick(Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (total - 1)));
  };
  const onPointerDown = (e: PointerEvent) => {
    const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(".mk-rewind-track");
    if (!el || e.button !== 0) return;
    drag.current = { id: e.pointerId, el };
    try { el.setPointerCapture(e.pointerId); } catch { /* not supported */ }
    fromPointer(e, el);
  };
  const onPointerMove = (e: PointerEvent) => { const d = drag.current; if (d && d.id === e.pointerId) fromPointer(e, d.el); };
  const onPointerUp = (e: PointerEvent) => { if (drag.current?.id === e.pointerId) drag.current = null; };

  const close = () => {
    if (action.current !== "ready") return;
    action.current = "closed";
    onClose();
  };
  const rewind = async () => {
    const id = point?.rewindItemId;
    if (!id || action.current !== "ready" || k !== Math.max(1, Math.min(total, turnNow.current))) return;
    if (locked) { setError("Wait for the run to finish first."); return; }
    action.current = "rewinding";
    setBusy(true);
    setError("");
    const kept = (point?.files ?? []).filter((f) => f.changedIn !== undefined && keepNow.current.has(f.label)).map((f) => f.label);
    const r = await c.rewindToMessage(id, { keep: kept }).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : String(e) }));
    if (action.current !== "rewinding") return;
    action.current = "ready";
    setBusy(false);
    if (r.ok) close();
    else setError(r.error);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };

  if (!total || !point) {
    return (
      <div class="ag-replay-scrub" role="region" aria-label="Replay this chat" onKeyDown={onKeyDown} style={{ padding: "var(--sp-2) var(--sp-4)" }}>
        <span class="muted">Nothing to replay yet: send a message first.</span>
        <Button size="sm" kind="ghost" onClick={close}>Close</Button>
      </div>
    );
  }

  const changing = point.files.filter((f) => f.changedIn !== undefined && !keep.has(f.label));
  const keeping = point.files.filter((f) => f.changedIn !== undefined && keep.has(f.label));
  const status = point.rewindItemId
    ? `Rewind to here keeps turn ${k} and sets aside ${plural(point.laterTurns, "later turn")}${changing.length ? `; ${plural(changing.length, "file")} ${changing.length === 1 ? "goes" : "go"} back` : ""}${keeping.length ? `; ${plural(keeping.length, "file")} ${keeping.length === 1 ? "stays" : "stay"} as ${keeping.length === 1 ? "it is" : "they are"} now` : ""}.`
    : "This is the chat as it is now. Move back to preview an earlier turn.";
  return (
    <div ref={root} class="ag-replay-scrub" role="region" aria-label="Replay this chat" onKeyDown={onKeyDown}
      style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "var(--sp-3)", padding: "var(--sp-2) var(--sp-4)", borderBottom: "var(--bw) solid var(--hair)" }}>
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)", minWidth: 0 }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <RewindScrubber items={items} value={cur!.itemId} label="Turns of this chat" restoreLabel={busy ? "Rewinding…" : "Rewind to here"}
          onChange={(id) => pick(turns.findIndex((t) => t.itemId === id))} onRestore={() => void rewind()} />
        <div role="status" class="muted" style={{ fontSize: "var(--fs-sm)" }}>{status}</div>
        {error && <div role="alert" style={{ color: "var(--danger-ink)", fontSize: "var(--fs-sm)" }}>{error}</div>}
        <div style={{ display: "flex", justifyContent: "flex-end" }}>
          <Button size="sm" kind="ghost" disabled={busy} onClick={close} title="Close the replay (Escape); nothing was changed">Close</Button>
        </div>
      </div>
      <aside class="ag-replay-side" aria-label={`At turn ${k}`} style={{ display: "flex", flexDirection: "column", gap: "var(--sp-15)", fontSize: "var(--fs-sm)", minWidth: 0 }}>
        <b>Files at turn {k}</b>
        {point.files.length ? (
          <ul aria-label="Files as they were" style={{ margin: 0, padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: "var(--sp-1)" }}>
            {point.files.slice(0, FILES_SHOWN).map((f) => {
              const text = <span style={{ fontSize: "var(--fs-sm)" }}><span class="p">{f.label}</span> — {f.summary}</span>;
              if (f.changedIn === undefined) return <li key={f.label} class="muted">{text}</li>;
              const back = !keep.has(f.label);
              return (
                <li key={f.label} title={back ? "Goes back with Rewind to here. Untick to keep it as it is now." : "Kept as it is now. Tick to put it back with the turns."}>
                  <Checkbox checked={back} disabled={busy} onChange={(on) => toggle(f.label, on)} label={text} />
                </li>
              );
            })}
            {point.files.length > FILES_SHOWN && <li class="muted">and {plural(point.files.length - FILES_SHOWN, "more file")}</li>}
          </ul>
        ) : <span class="muted">No kept file changes in this chat.</span>}
        {point.untracked > 0 && <span class="muted">{plural(point.untracked, "later turn")} changed files that are no longer kept; those stay as they are.</span>}
        {point.outside.length > 0 && (
          <div role="note" class="ag-replay-outside" style={{ padding: "var(--sp-15) var(--sp-2)", borderRadius: "var(--r-md)", background: "var(--warn-wash)", color: "var(--warn-ink)" }}>
            <Icon name="warn" size={13} /> <b>Can't be taken back after this point:</b> {point.outside.slice(0, OUTSIDE_SHOWN).join(", ")}{point.outside.length > OUTSIDE_SHOWN ? `, and ${point.outside.length - OUTSIDE_SHOWN} more` : ""}.
          </div>
        )}
      </aside>
      <ReplayWorld c={c} conv={conv} runs={s.runs} turn={k} {...(focus?.step ? { focusStep: { turn: focus.turn, id: focus.step, n: focus.n } } : {})} />
    </div>
  );
}
