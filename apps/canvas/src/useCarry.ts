// "Copy to another workspace…" on the board (Labs, `labsCarry`; carry.ts): the two commands, what the menus call, and the shell. Canvas asks
// for the shell's sheet with what would be copied, and hears nothing back: which workspaces there are and which one was chosen stay with
// the shell. It is offered while the switch is on and the shell says there is another workspace.
import { useEffect, useRef, useState } from "preact/hooks";
import { mini } from "@mini/sdk";
import { COPY_ASKED, COPY_LAB } from "@mini/types/boardCopy";
import { carryLab, planCopy, unpackBoard, waitingKey, type WaitingKv } from "./carry";
import { isOwnBoard } from "./boards";
import type { CanvasRoom } from "./collab";
import { commands, needsSelection, type CommandContext } from "./commands";
import type { Doc, ShapeId } from "./model";

type Command = { name: string; args?: unknown };
let somewhere = false;
const heard = new Set<(on: boolean) => void>();
/** Follow the shell's word that there is another workspace. Called before the app is drawn (main.tsx), so its first word is not missed. */
export function watchCarry(m: { on(ev: "command", fn: (c: Command) => void): () => void }): () => void {
  return m.on("command", (c) => {
    if (c.name !== COPY_LAB) return;
    somewhere = (c.args as { on?: unknown } | undefined)?.on === true;
    for (const fn of heard) fn(somewhere);
  });
}

export interface CarryHost {
  /** The board is open, read and on screen. */
  ready: boolean;
  doc(): Doc;
  selection(): readonly ShapeId[];
  /** The name of the person's own board on screen; null on the shared one, which goes by its place. */
  name(): string | null;
  place(): string;
  frame(id: ShapeId): string;
  openBoard(board: string): void;
  openRoom(board: string): Promise<CanvasRoom>;
  kv(): WaitingKv | undefined;
  workspace(): string;
  say(text: string): void;
  post?: (msg: Record<string, unknown>) => void;
}
export interface Carry {
  /** The rows show; null while there is nowhere to copy to. */
  offer: { board(): void; selection(): void } | null;
  /** The shell's "Open it", with Canvas already open there: its view params name the board. `copied` tells them from a link's (links.ts). */
  show(params: unknown): void;
  /** Before one of the person's own boards opens: a copy that waits for it goes in first. */
  unpack(board: string | null): Promise<void>;
  /** A deleted board that was never opened: its shapes stop waiting. */
  forget(board: string): Promise<void>;
}

const toShell = (msg: Record<string, unknown>): void => { if (window.parent !== window) window.parent.postMessage({ ...msg, mini: 1 }, "*"); };

export function useCarry(host: CarryHost): Carry {
  const live = useRef(host);
  live.current = host;
  const [lab, setLab] = useState(() => { try { return carryLab(mini.settings); } catch { return false; /* not hosted yet */ } });
  const [there, setThere] = useState(somewhere);
  useEffect(() => { setThere(somewhere); heard.add(setThere); return () => { heard.delete(setThere); }; }, []);
  useEffect(() => mini.on("settings", (s) => setLab(carryLab(s))), []);

  const on = lab && there;
  const acts = useRef({
    copy(picked: readonly ShapeId[] | null) {
      const h = live.current;
      if (!h.ready) return;
      const plan = planCopy(h.doc(), picked, { board: h.name(), place: h.place(), frame: h.frame });
      if ("why" in plan) h.say(plan.why);
      else (h.post ?? toShell)({ type: COPY_ASKED, ...plan.copy });
    },
  });
  useEffect(() => {
    if (!on) return;
    const idle = (c: CommandContext) => !c.presenting && live.current.ready;
    const undo = [
      commands.register({ id: "board.carry", label: "Copy this board to another workspace", keywords: ["move", "send", "duplicate", "personal", "team"], enabled: (c) => idle(c) && c.doc.size > 0, run: () => acts.current.copy(null) }),
      commands.register({ id: "edit.carry", label: "Copy selection to another workspace", keywords: ["move", "send", "frame", "personal", "team"], enabled: (c) => idle(c) && needsSelection(c), run: () => acts.current.copy(live.current.selection()) }),
    ];
    return () => { for (const u of undo) u(); };
  }, [on]);

  return {
    offer: on && host.ready ? { board: () => acts.current.copy(null), selection: () => acts.current.copy(live.current.selection()) } : null,
    show(params) {
      const p = params as { board?: unknown; copied?: unknown } | null | undefined;
      if (p?.copied === true && isOwnBoard(p.board)) live.current.openBoard(p.board);
    },
    async unpack(board) {
      const h = live.current, kv = h.kv();
      if (!board || !kv) return;
      const word = await unpackBoard(kv, h.workspace(), board, h.openRoom);
      if (word) h.say(word);
    },
    async forget(board) { await live.current.kv()?.delete(waitingKey(board), live.current.workspace()); },
  };
}
