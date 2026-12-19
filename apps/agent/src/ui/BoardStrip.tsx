// Labs: Live board (app setting `labsLiveBoard`, off by default; Settings › Labs). The Agent draws a task's flow on a
// Canvas board while it works; this strip above the message box says which board, why it started, and where it stands
// (drawing, paused on an edit, waiting for the owner, refused, closed), and holds the controls: Open board, Draw this
// on a board, Close board, Continue from this board. When a board starts, its pane opens beside the chat once.
// Before a task starts, the same strip offers "Draw this on a board" and the board to use. The words and rules are in
// boardModel.ts; the run's board state comes from core/liveboard. Spec: docs/superpowers/specs/2026-12-11-live-board-design.md.
import { Button, Icon, Select } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Run } from "../core/types";
import type { Controller, UiState } from "./controller";
import { NEW_BOARD_NOTE, boardControls, boardLabOn, boardLine, boardMode, boardNotes, boardPhase, boardPicks, boardWhy, pickKey, runLive, stripShows } from "./boardModel";

type MiniLike = { settings?: Record<string, unknown>; on?: (ev: string, fn: (v: unknown) => void) => unknown };
const miniOf = (c: Controller): MiniLike | undefined => (c as Partial<Controller>).mini as MiniLike | undefined;

/** The app's settings, followed live (a fake controller in a test, or an older SDK, reads as the lab being off). */
export function useBoardSettings(c: Controller): Record<string, unknown> | undefined {
  const mini = miniOf(c);
  const [settings, setSettings] = useState(() => mini?.settings);
  useEffect(() => {
    if (typeof mini?.on !== "function") return;
    const off = mini.on("settings", (v) => setSettings(v as Record<string, unknown>));
    return typeof off === "function" ? () => { (off as () => void)(); } : undefined;
  }, [mini]);
  return settings;
}

/** The current task, or the last completed task only when the chat is idle. */
export function stripRun(s: UiState): Run | undefined {
  if (s.session.running) {
    const current = s.session.runId ? s.runs[s.session.runId] : undefined;
    return current && !current.parentRunId ? current : undefined;
  }
  const last = s.conv?.lastRunId ? s.runs[s.conv.lastRunId] : undefined;
  return last && !last.parentRunId ? last : undefined;
}

/** The board to use: the Agent's pick, or one of the workspaces' and projects' boards. */
function BoardPicker({ c, s }: { c: Controller; s: UiState }) {
  const picks = boardPicks(s.contexts);
  if (picks.length < 2) return null;
  const value = pickKey(s.boardChoice?.board);
  return (
    <Select
      ariaLabel="Board to draw on"
      value={picks.some((p) => p.key === value) ? value : "auto"}
      options={picks.map((p) => ({ value: p.key, label: p.label }))}
      onChange={(key) => c.setBoardChoice({ board: picks.find((p) => p.key === key)?.board ?? {} })}
      hint={NEW_BOARD_NOTE}
    />
  );
}

export function BoardStrip({ c, s }: { c: Controller; s: UiState }) {
  const settings = useBoardSettings(c);
  const on = boardLabOn(settings);
  const run = on ? stripRun(s) : undefined;
  const phase = boardPhase(run);
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const frame = run?.liveBoard?.frame;
  const drawing = runLive(run) && phase !== "none" && phase !== "closed";

  // A board that has just started opens beside the chat, once for each task: closing the pane does not bring it back.
  useEffect(() => {
    if (run && drawing && frame) c.openBoard(run.id, true);
  }, [run?.id, drawing, frame]);

  // Until the running task's record has arrived, neither the previous board nor setup for the next task applies.
  if (!on || (s.session.running && (!s.session.runId || !s.runs[s.session.runId]))) return null;
  const act = async (fn: () => Promise<unknown>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    try { await fn(); } finally { acting.current = false; setBusy(false); }
  };

  if (run && stripShows(run)) {
    const ctl = boardControls(run);
    const why = boardWhy(run);
    const notes = boardNotes(run);
    return (
      <div class={`bd-strip ${phase}`} role="status" aria-label="Live board">
        <div class="bd-head">
          <span class={`bd-dot ${phase}`} aria-hidden="true" />
          <span class="bd-line">{phase === "none" ? "This task is not on a board." : boardLine(run, s.contexts)}</span>
        </div>
        {why && <div class="bd-why">{why}</div>}
        {notes.map((n) => <div key={n} class="bd-note"><Icon name="edit" size={12} />{n}</div>)}
        <div class="bd-acts">
          {ctl.open && <Button size="sm" icon="beside" onClick={() => { c.openBoard(run.id); }}>Open board</Button>}
          {ctl.draw && <Button size="sm" icon="layers" disabled={busy} onClick={() => act(() => c.askBoard(run.id, "draw"))}>Draw this on a board</Button>}
          {ctl.draw && <BoardPicker c={c} s={s} />}
          {ctl.close && <Button size="sm" icon="x" disabled={busy} onClick={() => act(() => c.askBoard(run.id, "close"))}>Close board</Button>}
          {ctl.continueFrom && <Button size="sm" icon="right" disabled={busy} onClick={() => act(() => c.continueFromBoard(run.id))}>Continue from this board</Button>}
        </div>
      </div>
    );
  }

  // Before a task starts: under "Only when I ask" (and Automatic, to override it) the person can ask for the board.
  const mode = boardMode(settings);
  const chosen = s.boardChoice?.draw === true;
  return (
    <div class="bd-strip ask">
      <div class="bd-acts">
        {mode === "always"
          ? <span class="bd-line">The next task is drawn on a board.</span>
          : <button type="button" class="pick bd-toggle" aria-pressed={chosen} onClick={() => c.setBoardChoice({ draw: !chosen })}><Icon name="layers" size={14} />Draw this on a board</button>}
        {(mode === "always" || chosen) && <BoardPicker c={c} s={s} />}
      </div>
    </div>
  );
}
