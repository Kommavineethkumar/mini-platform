// The thought bubble and the box on any board (Labs: Talk to the board, boardAsk.ts): asks the person's model, says the answer, and
// writes what they asked for as one change. A board an agent explains has its own (useFilm.tsx), and then this one is not there.
import type { ComponentChildren } from "preact";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { answerOps, boardPrompt, notesOf, readAnswer } from "./boardAsk";
import { BoardDock, DockHidden, type Saying } from "./BoardDock";
import { CUT_OFF, MAX_REPLY_TOKENS, readReply, type Diagram, type ReplyChunk } from "./diagramAsk";
import { readMermaid } from "./mermaidBoard";
import { textOf, type DocOp, type Fill, type Rect, type ShapeId } from "./model";
import type { Layout } from "./spatial";

export const TALK_KEY = "boardtalk:v1";
export interface BoardAskHost {
  /** The switch is on, a board is open that this person may write on, and nothing else has the box. */
  on: boolean;
  /** Names the board: an answer for another one is dropped. */
  board: string | null;
  layout(): Layout;
  selection: readonly ShapeId[];
  setSelection(ids: ShapeId[]): void;
  view(): Rect;
  fill(): Fill;
  nextId(): ShapeId;
  commit(ops: DocOp[]): boolean;
  undo(): void;
  /** Another object each time the board's history moves. */
  history: unknown;
  place(read: Diagram, from?: string): boolean;
  complete(req: { messages: { role: "user"; content: string }[]; maxTokens: number }, opts: { signal: AbortSignal }): AsyncIterable<ReplyChunk>;
  kv?: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<unknown> } | null;
  onSize(height: number): void;
}

const HELLO = "Ask me about this board, or tell me what to do with it.";

export function useBoardAsk(host: BoardAskHost): ComponentChildren {
  const live = useRef(host);
  live.current = host;
  const [hidden, setHidden] = useState<boolean | null>(null);
  const [saying, setSaying] = useState<Saying>({ key: "hello", text: HELLO, kind: "say" });
  const [met, setMet] = useState(true);
  const [undoable, setUndoable] = useState(false);
  const request = useRef<AbortController | null>(null), n = useRef(0);
  useEffect(() => {
    let gone = false;
    void Promise.resolve(live.current.kv?.get(TALK_KEY)).catch(() => null).then((v) => { if (gone) return; const was = v as { hidden?: unknown; met?: unknown } | null; setMet(was?.met === true); setHidden(was?.hidden === true); });
    return () => { gone = true; request.current?.abort(); };
  }, []);
  // Another board is another conversation.
  useEffect(() => { request.current?.abort(); request.current = null; setUndoable(false); setSaying({ key: `hello:${host.board}`, text: HELLO, kind: "say" }); }, [host.board, host.on]);
  // Its Undo is for its own change only: once anything else was done or undone, the usual Undo is the one to use.
  const mineNext = useRef(false);
  useEffect(() => { if (mineNext.current) mineNext.current = false; else setUndoable(false); }, [host.history]);
  const hide = useCallback((h: boolean) => { setHidden(h); void Promise.resolve(live.current.kv?.set(TALK_KEY, { hidden: h, met: true })).catch(() => { /* for this visit only */ }); }, []);
  if (!host.on || hidden === null) return null;
  if (hidden) return <DockHidden label="Talk to the board" show={() => hide(false)} />;

  const say = (text: string, kind: Saying["kind"] = "say") => setSaying({ key: `talk:${++n.current}`, text, kind });
  const send = async (typed: string) => {
    request.current?.abort();
    const abort = new AbortController(), board = host.board, { layout, selection } = live.current;
    request.current = abort;
    const current = () => !abort.signal.aborted && request.current === abort && live.current.on && live.current.board === board;
    const world = layout(), notes = notesOf(world.doc, world.tree, (id) => world.bounds(id), selection);
    setUndoable(false);
    say(notes.length ? `Reading ${notes.length === 1 ? "the note" : `${notes.length} notes`}` : "Thinking about that", "busy");
    try {
      const reply = await readReply(live.current.complete({ messages: [{ role: "user", content: boardPrompt(typed, notes) }], maxTokens: MAX_REPLY_TOKENS }, { signal: abort.signal }));
      if (!current()) return;
      if (reply.status === CUT_OFF && !reply.text.trim().endsWith("}")) { say("That was too much for one answer. Ask for a smaller part of it."); return; }
      const answer = readAnswer(reply.text, notes), h = live.current, now = h.layout();
      const { ops, select, left } = answerOps(answer, { doc: now.doc, tree: now.tree, bounds: (id) => now.bounds(id), nextId: h.nextId, view: h.view(), fill: h.fill() });
      let done = false, trouble = "";
      if (ops.length) { mineNext.current = true; done = h.commit(ops); if (!done) mineNext.current = false; if (done) h.setSelection(select); else trouble = "I couldn't write it on this board."; }
      // One change for one answer, so that one Undo takes it back.
      else if (answer.diagram) {
        mineNext.current = true;
        const read = readMermaid(answer.diagram);
        if (read.ok && h.place(read, " from what you asked")) done = true; else { mineNext.current = false; trouble = "I couldn't draw it. Try asking for it in fewer steps."; }
      }
      setUndoable(done);
      if (left) trouble = [trouble, left === 1 ? "I left one note as it is: it's too long for me, or it changed meanwhile." : `I left ${left} notes as they are: they're too long for me, or they changed meanwhile.`].filter(Boolean).join(" ");
      say([answer.say || (done ? "Done." : trouble ? "" : "I didn't get an answer to that. Try saying it another way."), trouble].filter(Boolean).join(" "));
    } catch (e) {
      if (current()) say(`I couldn't ask the model: ${e instanceof Error ? e.message : String(e)}`);
    } finally { if (request.current === abort) request.current = null; }
  };
  const one = host.selection.length === 1 ? textOf(host.layout().doc.get(host.selection[0]) as never)?.split("\n")[0]?.trim() : undefined;
  const about = one ? { title: one.length > 28 ? `${one.slice(0, 27)}…` : one, clear: () => host.setSelection([]) }
    : host.selection.length > 1 ? { title: `${host.selection.length} shapes`, clear: () => host.setSelection([]) } : null;
  return (
    <BoardDock saying={saying} {...(met ? {} : { met: () => { setMet(true); void Promise.resolve(live.current.kv?.set(TALK_KEY, { hidden: false, met: true })).catch(() => { /* for this visit only */ }); } })} about={about} placeholder={about ? "Ask about it, or say what to change" : "Ask, or say what to do"} onTyping={() => {}} onSize={host.onSize} hide={() => hide(true)} send={(t) => void send(t)}
      offer={undoable ? { label: "Undo", run: () => { live.current.undo(); setUndoable(false); say("It's back as it was."); } } : null} />
  );
}
