// Under the history of a chat's own board (Live board, Labs): what the agent was doing at the moment on show, and a way to try something
// else from there. That is a chat of its own: it knows what this one knew then, starts with the board as it was, and leaves this one as it is.
import { faceSvg } from "@mini/boardkit";
import { Button, Icon } from "@mini/kit";
import { useEffect, useRef, useState } from "preact/hooks";
import { ownKeys } from "./BoardDock";
import { chatBoard, chatOf } from "./chatBoard";

export const MOMENTS = "agent.run.moments.v1", FORK = "agent.chat.fork.v1";
const ASK = "agent.ask.v1", PAUSE = "agent.run.pause.v1";

/** As the Agent lists them (apps/agent core/liveboard/moments.ts). */
export interface Doing { id: string; task: string; at: number; text: string; /** Another way can be tried from here. */ open: boolean }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
export const readDoing = (v: unknown): Doing[] => (isObj(v) && Array.isArray(v.moments) ? v.moments.filter((m): m is Doing => isObj(m) && typeof m.id === "string" && typeof m.task === "string" && typeof m.text === "string" && typeof m.at === "number" && typeof m.open === "boolean").sort((a, b) => a.at - b.at) : []);
/** What the agent was at when the board looked like this: its last moment before then. */
export const doingAt = (all: readonly Doing[], at: number): Doing | undefined => all.filter((m) => m.at <= at).at(-1);

export interface WayHost {
  /** The chat's board. */
  board: string;
  call: (action: string, input: unknown) => Promise<unknown>;
  /** The run that is under way on this board, if one is. */
  running: string | null;
  /** Shows the board of the new chat, and says what happened. */
  go(board: string, conversation: string): void;
  tell(text: string): void;
}
const FACE = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(faceSvg("work"))}`;

export function WayBar({ host, at }: { host: WayHost; /** When the board on show was recorded. */ at: number }) {
  const [all, setAll] = useState<Doing[] | null>(null);
  const [writing, setWriting] = useState(false);
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [trouble, setTrouble] = useState("");
  const live = useRef(host), here = useRef(true), box = useRef<HTMLInputElement>(null);
  live.current = host;
  const chat = chatOf(host.board);
  useEffect(() => () => { here.current = false; }, []);
  useEffect(() => {
    if (!chat) return;
    let gone = false;
    void live.current.call(MOMENTS, { conversationId: chat }).then((out) => { if (!gone) setAll(readDoing(out)); }).catch(() => { if (!gone) setAll([]); });
    return () => { gone = true; };
  }, [chat]);
  // The box takes the keyboard, and gives it back to the button it came from.
  const shown = useRef(false), bar = useRef<HTMLDivElement>(null);
  useEffect(() => { if (writing) box.current?.focus({ preventScroll: true }); else if (shown.current) { shown.current = false; bar.current?.querySelector("button")?.focus({ preventScroll: true }); } }, [writing]);
  const doing = all ? doingAt(all, at) : undefined;
  if (!chat || !doing) return null;

  const start = async () => {
    const prompt = words.trim(), h = live.current;
    if (!prompt || busy) return;
    setBusy(true); setTrouble("");
    try {
      const out = await h.call(FORK, { conversationId: chat, moment: { task: doing.task, id: doing.id } }), to = isObj(out) && typeof out.conversationId === "string" ? out.conversationId : "", board = chatBoard(to);
      if (!board) throw new Error("no chat");
      // Both would work in the same files, so the first one waits. It is only paused: the person may still go on with it.
      const waits = !!h.running && await h.call(PAUSE, { task: h.running }).then((r) => isObj(r) && r.requested !== false, () => false);
      void h.call(ASK, { prompt, conversationId: to }).catch((e) => h.tell(`The new chat could not start: ${e instanceof Error ? e.message : String(e)}`));
      h.go(board, to);
      h.tell(waits ? "This is a new chat, from that moment. The first one pauses after its step." : "This is a new chat, from that moment. The first one is as it was.");
    } catch {
      if (here.current) setTrouble("I couldn't start from there. Try again, or choose another moment.");
    } finally { if (here.current) setBusy(false); }
  };
  return (
    <div ref={bar} class="way-bar">
      <img src={FACE} alt="" width={30} height={30} />
      <p><span class="sr-only">The agent then: </span>{doing.text}</p>
      {doing.open ? !writing && <Button size="sm" icon="branch" onClick={() => setWriting(true)}>Try another way from here</Button>
        : <small>It has summed up its memory since, so it can't start again from here.</small>}
      {doing.open && writing && <form onSubmit={(e) => { e.preventDefault(); void start(); }} onKeyDown={(e) => { ownKeys(e); if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); setWriting(false); shown.current = true; } }}>
        <input ref={box} value={words} maxLength={4000} disabled={busy} aria-label="What it should do differently from here" placeholder="What should it do differently?" autocomplete="off" onInput={(e) => setWords(e.currentTarget.value)} />
        <button type="submit" class="dock-send" aria-label="Start from here" title="Start from here" disabled={busy || !words.trim()}><Icon name="send" size={16} /></button>
        <small>It starts in a new chat with the board as it was. Files stay as they are now.</small>
      </form>}
      {trouble && <p class="way-trouble" role="alert">{trouble}</p>}
    </div>
  );
}
