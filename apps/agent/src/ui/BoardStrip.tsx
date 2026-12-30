// Labs: Live board (app setting `labsLiveBoard`, off by default; Settings › Labs). A chat has two sides: Chat, as it always
// was, and Canvas, where the Agent draws what it is doing on a board and people change it there. The switch in this strip,
// above the message box, is how a person goes from one to the other. A chat starts as a chat and stays as it was left; a task
// with several steps gets one line that says Canvas can show it. While a board is drawn the strip also says which board, why,
// and where it stands (drawing, paused on an edit, waiting for the owner, refused, closed). When a board starts, its pane opens
// beside the chat once. The words and rules are in boardModel.ts; the run's board state comes from core/liveboard.
// Spec: docs/superpowers/specs/2026-12-11-live-board-design.md.
import { Button, Icon, Segmented, Select } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import type { Controller, UiState } from "./controller";
import { BOARD_NEXT, BOARD_NOTE, boardControls, boardLabOn, boardLine, boardMode, boardNotes, boardOffer, boardPhase, boardPicks, boardWhy, canvasOn, choiceOf, pickKey, runLive, stripRun } from "./boardModel";

export { stripRun };

const SIDES = [{ value: "chat", label: "Chat" }, { value: "canvas", label: "Canvas" }] as const;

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

/** The board to use: this chat's own, or one of the workspaces' and projects' shared boards. */
function BoardPicker({ c, s }: { c: Controller; s: UiState }) {
  const picks = boardPicks(s.contexts);
  if (picks.length < 2) return null;
  const value = pickKey(choiceOf(s)?.board);
  return (
    <Select
      ariaLabel="Board to draw on"
      value={picks.some((p) => p.key === value) ? value : "auto"}
      options={picks.map((p) => ({ value: p.key, label: p.label }))}
      onChange={(key) => c.setBoardChoice({ board: picks.find((p) => p.key === key)?.board ?? {} })}
      hint={BOARD_NOTE}
    />
  );
}

export function BoardStrip({ c, s, sides = true }: { c: Controller; s: UiState; /** False: the chat has a Canvas side of its own (work/deck/), with its switch in the header. */ sides?: boolean }) {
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

  if (!on) return null;
  const act = async (fn: () => Promise<unknown>) => {
    if (acting.current) return;
    acting.current = true;
    setBusy(true);
    try { await fn(); } finally { acting.current = false; setBusy(false); }
  };

  const canvas = canvasOn(s, run, boardMode(settings));
  const ctl = boardControls(run);
  const line = phase === "none" ? "" : boardLine(run, s.contexts);
  const why = boardWhy(run);
  const offer = canvas ? (runLive(run) || line ? "" : BOARD_NEXT) : boardOffer(run);
  return (
    <div class={`bd-strip ${line ? phase : "ask"}`} role="status" aria-label="Live board">
      {line && <div class="bd-head"><span class={`bd-dot ${phase}`} aria-hidden="true" /><span class="bd-line">{line}</span></div>}
      {why && <div class="bd-why">{why}</div>}
      {boardNotes(run).map((n) => <div key={n} class="bd-note"><Icon name="edit" size={12} />{n}</div>)}
      <div class="bd-acts">
        {sides && <Segmented label="Chat or Canvas" items={[...SIDES]} value={canvas ? "canvas" : "chat"} onChange={(v) => { if ((v === "canvas") !== canvas) void act(() => c.setCanvas(v === "canvas")); }} />}
        {offer && <span>{offer}</span>}
        {canvas && !drawing && <BoardPicker c={c} s={s} />}
        {run && ctl.open && <Button size="sm" icon="beside" onClick={() => { c.openBoard(run.id); }}>Open board</Button>}
        {run && ctl.continueFrom && <Button size="sm" icon="right" disabled={busy} onClick={() => act(() => c.continueFromBoard(run.id))}>Continue from this board</Button>}
      </div>
    </div>
  );
}
