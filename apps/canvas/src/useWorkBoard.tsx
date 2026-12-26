// "Lay out on a board" in the Agent's Tasks (its view param `layWork`): every setup and the work by it, on a board of the person's own
// (workCards.ts `layWork`). There is one such board: pressed again, it is opened, and what is new since is offered on it in one quiet
// line, never put there by itself. What was laid out or passed over is remembered by a short hash (`WorkMemo`), so this device's
// storage has no list of the chats.
import { useEffect, useRef, useState } from "preact/hooks";
import { frameHidden } from "@mini/kit";
import { mini, type Kv } from "@mini/sdk";
import { AGENT_OVERVIEW, readOverview, type AgentOverview, type WorkRow } from "@mini/types/agentWork";
import { contextNow } from "./boardTasks";
import { COORDS, type CanvasOp } from "./collab";
import { appProblem } from "./handoff";
import { openedWith } from "./layAsk";
import { newClientId, type Doc, type DocOp, type ShapeId } from "./model";
import type { ProjectOffer } from "./useProjectBoard";
import type { ThingPlace } from "./things";
import { thingsLab } from "./useThings";
import { addWork, layWork, newWords, newWorkFor, readWorkMemo, rememberWork, WORK_BOARD, type WorkMemo } from "./workCards";

const BOARD_KEY = "mini.canvas.workboard.v1";
export const workMemoKey = (board: string): string => `mini.canvas.workboard.v1:${board}`;
/** Whether the Agent or an app asked for the Agent's work on a board, from the params this view was opened with or sent. */
export const wantsWork = (params: unknown): boolean => {
  const p = openedWith(params);
  return typeof p === "object" && p !== null && (p as { layWork?: unknown }).layWork === "all";
};
export const WORK_OFF = "To have the Agent’s work here as live cards, turn on Cards from your other apps in Settings › Advanced › Labs, then press Lay out on a board again.";
/** New work is looked for this often while the board is in sight. */
const EACH_MS = 20_000;

const placeNow = (): ThingPlace | undefined => { const c = contextNow(); return c?.workspace ? { workspace: c.workspace, ...(c.project ? { project: c.project } : {}) } : undefined; };

export interface WorkBoardHost {
  kv: Kv | undefined;
  /** The person's own board on screen once it can be changed, else null. */
  board: string | null;
  doc: () => Doc;
  nextId: () => ShapeId;
  fits: (more: number) => boolean;
  commit: (ops: DocOp[]) => boolean;
  show: (ids: ShapeId[]) => void;
  say: (text: string, ok: boolean) => void;
  focus: () => void;
  lay: (title: string, ops: CanvasOp[], before: (board: string) => Promise<unknown>) => Promise<string>;
  /** Opens one of the person's boards; `missing` when it is gone. */
  open: (board: string, missing: () => void) => void;
  ask?: () => Promise<unknown>;
}

export function useWorkBoard(host: WorkBoardHost): ProjectOffer | null {
  const live = useRef(host), busy = useRef(false);
  live.current = host;
  const [on, setOn] = useState(() => { try { return thingsLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  useEffect(() => mini.on("settings", (s) => setOn(thingsLab(s))), []);
  const [fresh, setFresh] = useState<{ board: string; work: WorkRow[] } | null>(null);
  const read = async (): Promise<AgentOverview> => {
    const o = readOverview(await (live.current.ask?.() ?? mini.call<unknown>(AGENT_OVERVIEW, {}, { timeoutMs: 15_000 })));
    if (!o) throw new Error("no answer");
    return o;
  };

  const make = async (kv: Kv) => {
    const o = await read(), client = newClientId();
    let n = 0;
    const { doc, memo } = layWork(o, () => `${client}:${++n}` as ShapeId, placeNow());
    const board = await live.current.lay(WORK_BOARD, [{ op: "arr", key: COORDS, value: { relativeAfter: 0 } }, ...[...doc].map(([id, value]): CanvasOp => ({ op: "set", id, value }))], (b) => kv.set(workMemoKey(b), memo));
    await kv.set(BOARD_KEY, board);
  };
  const asked = useRef(async () => {});
  asked.current = async () => {
    const { kv, say, open } = live.current;
    if (!on) { say(WORK_OFF, false); return; }
    if (!kv || busy.current) return;
    busy.current = true;
    const failed = async (err?: unknown) => {
      const code = (err as { code?: unknown } | null)?.code;
      const why = typeof mini.request === "function" ? await appProblem({ id: "dev.mini.agent", name: "Agent" }, mini).catch(() => null) : null;
      if (why) { live.current.say(why, false); return; }
      if (code === "not_found") { live.current.say("Agent is not installed here. Install it from the Library, then try again.", false); return; }
      live.current.say("The Agent’s work could not be laid out. Try again in a moment.", false);
    };
    try {
      const had = await kv.get<unknown>(BOARD_KEY).catch(() => undefined);
      if (typeof had === "string" && had) open(had, () => { void make(kv).catch((e) => { void failed(e); }); }); else await make(kv);
    } catch (e) { await failed(e); } finally { busy.current = false; }
  };
  // Storage and the switch are there a moment after the view opens.
  const first = useRef((() => { try { return wantsWork(mini.view.params); } catch { return false; /* not hosted yet */ } })());
  useEffect(() => { if (first.current && host.kv) { first.current = false; void asked.current(); } }, [host.kv]);
  useEffect(() => mini.on("command", (c) => {
    const args = (c as { args?: unknown }).args as { params?: unknown } | undefined;
    if (c.name === "view.params" && (wantsWork(args) || wantsWork(args?.params))) void asked.current();
  }), []);

  const { board, kv } = host;
  useEffect(() => {
    setFresh(null);
    if (!on || !kv || !board) return;
    let here = true, stop = () => {};
    const look = async () => {
      if (busy.current || frameHidden()) return;
      const memo = readWorkMemo(await kv.get(workMemoKey(board)));
      if (!memo || !here) return;
      const work = newWorkFor(await read(), memo, live.current.doc());
      if (here) setFresh(work.length ? { board, work } : null);
    };
    const quietly = () => { void look().catch(() => { /* asked again in a while */ }); };
    quietly();
    try { stop = mini.activeInterval(quietly, EACH_MS); } catch { /* not hosted */ }
    return () => { here = false; stop(); };
  }, [on, kv, board]);
  if (!fresh || fresh.board !== board) return null;

  /** On a press: what is still new by the memo as it is kept, so that two panes never add one thing twice. */
  const act = async (add: boolean) => {
    if (busy.current || !kv) return;
    busy.current = true;
    try {
      const memo = readWorkMemo(await kv.get(workMemoKey(fresh.board))), h = live.current;
      if (!memo || h.board !== fresh.board || frameHidden()) return;
      let next: WorkMemo;
      if (add) {
        const o = await read(), work = newWorkFor(o, memo, h.doc()).filter((w) => fresh.work.some((x) => x.chat === w.chat)), made = addWork(h.doc(), memo, o, work, h.nextId, placeNow());
        if (made.ops.length && (!h.fits(made.ops.length) || !h.commit(made.ops))) return;
        next = rememberWork(memo, work, made.frames);
        if (made.ids.length) h.show(made.ids);
      } else { next = rememberWork(memo, fresh.work); h.focus(); }
      setFresh(null);
      await kv.set(workMemoKey(fresh.board), next);
    } catch { live.current.say("That could not be added. Try again in a moment.", false); } finally { busy.current = false; }
  };
  return { board: fresh.board, ...newWords(fresh.work), onAdd: () => void act(true), onNotNow: () => void act(false) };
}
