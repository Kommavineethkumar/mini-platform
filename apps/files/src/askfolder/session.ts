// Ask this folder (Labs): one folder's questions while Files is open. Nothing is stored: closing Files forgets them. It keeps the two
// steps apart: `look` only reads files here, and `answer` is the only thing that sends anything.
import { find, starters, type Finding, type Passage } from "./find";
import { gather, type GatherIo, type Kept, type Library } from "./gather";
import { answerText, askInput, problemOf, readReply, type Answer, type AskInput, type Earlier, type Problem } from "./request";

export type Phase = "looking" | "found" | "asking" | "approval" | "answered";
export interface Turn {
  id: number;
  question: string;
  phase: Phase;
  /** Files read so far, while looking. */
  seen: number;
  finding?: Finding;
  library?: Library;
  /** Passages the person left out. */
  out: ReadonlySet<string>;
  sent: readonly Passage[];
  answer?: Answer;
  problem?: Problem;
  /** The Agent is taking a while. */
  slow?: boolean;
  /** The person stopped the answer. */
  stopped?: boolean;
}
export interface State { turns: readonly Turn[]; library?: Library; starters: readonly string[]; failed: string; /** Reading the folder for the first time. */ reading: boolean }

export interface AskWays {
  io: Omit<GatherIo, "stopped" | "progress">;
  /** Ask the Agent. It rejects with the host's own error. */
  ask(input: AskInput, how: { signal: AbortSignal; onPending: () => void; onAllowed: () => void }): Promise<unknown>;
  explain(error: unknown): string;
}
export const WAIT = { slow: 20_000, most: 240_000 };

export interface Session {
  readonly folder: string;
  readonly state: State;
  on(fn: () => void): () => void;
  /** Read the folder before anything is asked, so that the panel can say what it can look in. */
  prepare(): Promise<void>;
  look(question: string): Promise<void>;
  leaveOut(id: string, out: boolean): void;
  answer(): Promise<void>;
  /** Stop looking (what was found so far stays) or stop waiting for the answer. */
  stop(): void;
  clear(): void;
  dispose(): void;
}

export const sendable = (turn: Turn): Passage[] => (turn.finding?.passages ?? []).filter((p) => !turn.out.has(p.id));

export function createSession(folder: string, ways: AskWays): Session {
  let state: State = { turns: [], starters: [], failed: "", reading: false };
  let ids = 0, run = 0, halt = false, gone = false;
  let chat: string | undefined, waiting: AbortController | undefined, preparing: Promise<void> | undefined;
  const kept: Kept = new Map(), listeners = new Set<() => void>();
  const set = (next: Partial<State>) => { if (gone) return; state = { ...state, ...next }; for (const fn of [...listeners]) fn(); };
  const last = () => state.turns[state.turns.length - 1];
  const change = (id: number, next: Partial<Turn>) => set({ turns: state.turns.map((t) => (t.id === id ? { ...t, ...next } : t)) });
  const read = (mine: number, progress: (n: number) => void) => gather(folder, { ...ways.io, stopped: () => gone || halt || mine !== run, progress }, kept);
  const answered = () => state.turns.filter((t) => t.phase === "answered");
  /** The question before this one and its answer: what a follow-up goes on from. */
  const earlier = (): (Earlier & { paths: string[] }) | undefined => {
    const turn = answered().at(-1);
    return turn?.answer && { question: turn.question, answer: answerText({ ...turn.answer, used: [] }, turn.sent), paths: turn.answer.used.flatMap((at) => turn.sent[at]?.path ?? []) };
  };

  const session: Session = {
    folder,
    get state() { return state; },
    on(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    prepare() {
      if (state.library || run) return Promise.resolve();
      preparing ??= (async () => {
        set({ reading: true, failed: "" });
        try {
          const library = await read(run, () => {});
          if (!run) set({ library, starters: starters(library.docs) });
        } catch (e) { if (!run) set({ failed: ways.explain(e) }); }
        finally { set({ reading: false }); preparing = undefined; }
      })();
      return preparing;
    },
    async look(asked) {
      const question = asked.replace(/\s+/g, " ").trim();
      if (!question || last()?.phase === "asking" || last()?.phase === "approval") return;
      const mine = ++run, id = ++ids;
      halt = false;
      const from = earlier();
      // A question that was only looked up gives way to the next one; one that was answered stays above it.
      set({ failed: "", turns: [...answered(), { id, question, phase: "looking", seen: 0, out: new Set(), sent: [] }] });
      try {
        const library = await read(mine, (seen) => { if (mine === run) change(id, { seen }); });
        if (mine !== run || gone) return;
        const finding = find(library.docs, question, from && { question: from.question, passages: from.paths });
        set({ library, turns: state.turns.map((t) => (t.id === id ? { ...t, phase: "found", library, finding } : t)) });
      } catch (e) {
        if (mine === run) set({ failed: ways.explain(e), turns: answered() });
      }
    },
    leaveOut(id, out) {
      const turn = last();
      if (turn?.phase !== "found") return;
      const next = new Set(turn.out);
      if (out) next.add(id); else next.delete(id);
      change(turn.id, { out: next });
    },
    async answer() {
      const turn = last();
      if (turn?.phase !== "found") return;
      const passages = sendable(turn);
      if (!passages.length) return;
      const mine = ++run, { id, question } = turn, wait = new AbortController();
      waiting = wait;
      const live = () => mine === run && !gone;
      change(id, { phase: "asking", sent: passages, problem: undefined, stopped: false, slow: false });
      const slow = setTimeout(() => { if (live()) change(id, { slow: true }); }, WAIT.slow);
      let over: ReturnType<typeof setTimeout> | undefined;
      const limit = new Promise<never>((_, no) => { over = setTimeout(() => { no(Object.assign(new Error("too long"), { code: "timeout" })); wait.abort(); }, WAIT.most); });
      const how = { signal: wait.signal, onPending: () => { if (live()) change(id, { phase: "approval" }); }, onAllowed: () => { if (live()) change(id, { phase: "asking" }); } };
      const from = earlier();
      const ask = (on?: string) => ways.ask(askInput(question, passages, folder, { chat: on, earlier: from }), how);
      try {
        const work = ask(chat).catch((e: unknown) => {
          // The chat is still busy, or gone: go on in a new one, which is told the earlier question instead.
          if (!chat || (e as { code?: string })?.code !== "conflict" || !live()) throw e;
          chat = undefined;
          return ask();
        });
        const reply = readReply(await Promise.race([work, limit]), passages.length);
        if (!live()) return;
        if ("problem" in reply) { change(id, { phase: "found", problem: reply.problem }); return; }
        chat = reply.chat ?? chat;
        change(id, { phase: "answered", answer: reply.answer, slow: false });
      } catch (e) {
        // After giving up on it, its chat may still be busy.
        if ((e as { code?: string })?.code === "timeout") chat = undefined;
        if (live()) change(id, { phase: "found", problem: problemOf(e) });
      } finally { clearTimeout(slow); clearTimeout(over); if (waiting === wait) waiting = undefined; }
    },
    stop() {
      const turn = last();
      if (turn?.phase === "looking") { halt = true; return; }
      if (turn?.phase !== "asking" && turn?.phase !== "approval") return;
      run++; chat = undefined;
      waiting?.abort();
      change(turn.id, { phase: "found", stopped: turn.phase === "asking", slow: false });
    },
    clear() {
      run++; halt = true; chat = undefined;
      waiting?.abort();
      set({ turns: [], failed: "" });
    },
    dispose() { gone = true; run++; waiting?.abort(); listeners.clear(); kept.clear(); },
  };
  return session;
}
