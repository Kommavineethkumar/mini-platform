// Tag a bot on the board, wired to Preact: follows the Canvas app's `labsTagBots` setting, keeps one BoardBotsEngine per
// comments room while the switch is on, hands it every change of the room's entries, and lists the person's own bots when
// the panel asks. With the switch off there is no engine: nothing is read, listed or fired.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { Kv } from "@mini/sdk";
import {
  BOTS_LIST, BoardBotsEngine, addBoardBot, addProblem, boardBotsKey, firedKey, readMyBots, tagBotsOn,
  type BoardBot, type BoardBotsDeps, type BoardView, type MyBot, type NoteEntry, type TagStatus,
} from "./boardBots";
import type { Author, ThreadId } from "./feedback";
import type { ShapeId } from "./model";
import type { FeedbackRoom } from "./panelHooks";

interface MiniLike {
  settings?: Record<string, unknown>;
  on(event: "settings", fn: (s: Record<string, unknown>) => void): () => void;
  call(action: string, input?: unknown): Promise<unknown>;
}

/** The switch, as the app's settings say now and whenever they change. A host that has no settings yet reads as off. */
export function useTagBotsSwitch(m: MiniLike | undefined): boolean {
  const read = () => { try { return tagBotsOn(m?.settings); } catch { return false; } };
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (!m) return;
    setOn(read());
    try { return m.on("settings", (s) => setOn(tagBotsOn(s))); } catch { return; }
  }, [m]);
  return on;
}

export interface BoardBotsView {
  on: boolean;
  bots: readonly BoardBot[];
  /** Per thread, a line for each bot tagged in it. */
  status: ReadonlyMap<ThreadId, readonly TagStatus[]>;
  /** My bots, once asked for; `null` while not yet asked or loading. */
  mine: readonly MyBot[] | null;
  mineError: string | null;
  listMine(): void;
  add(bot: MyBot, purpose: string): Promise<string | null>;
  remove(key: string): Promise<void>;
}

const OFF: BoardBotsView = { on: false, bots: [], status: new Map(), mine: null, mineError: null, listMine() {}, async add() { return null; }, async remove() {} };

export function useBoardBots(o: {
  on: boolean; mini: MiniLike | undefined; room: FeedbackRoom | null; entries: readonly NoteEntry[]; me: Author;
  kv: Kv | undefined; frameName(id: ShapeId): string;
  /** The board these comments are about, by its room: each has bots of its own. The first board when left out. */
  canvas?: string;
  /** What is in a thread's frame when a bot fires, so the bot sees what it is asked about. */
  board?(frame: ShapeId, pinned?: ShapeId): BoardView | null;
  /** The names teammates are asked under in a comment (asks.ts). */
  people?(): readonly string[];
}): BoardBotsView {
  const { on, mini: m, room, kv, canvas = "canvas" } = o;
  const [, bump] = useState(0);
  const [listing, setListing] = useState<{ engine: BoardBotsEngine; bots: MyBot[] | null; error: string | null }>();
  const listRequest = useRef(0);
  // What is written here is on its way for a moment before it is stored; what arrives from elsewhere never is.
  const written = useRef(new Set<string>());
  const engine = useMemo(() => {
    if (!on || !room || !m) return null;
    const scopeKey = room.scope.key;
    const deps: BoardBotsDeps = {
      call: (a, i) => m.call(a, i),
      write: (id, note) => room.update(id, note, { ifSeq: 0 }),
      get: (id) => room.get(id)?.value,
      here: (id) => written.current.has(id),
      kv,
      now: () => Date.now(),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    };
    return new BoardBotsEngine(deps, { bots: boardBotsKey(scopeKey, canvas), fired: firedKey(scopeKey, canvas) }, o.me, Date.now());
  }, [on, room, m, kv, o.me.id, canvas]);

  const activeEngine = useRef(engine);
  activeEngine.current = engine;

  useEffect(() => {
    if (!engine || !room) return;
    const off = engine.onChange(() => bump((n) => n + 1));
    const offReplies = room.subscribe("change", ({ entries, removed }) => {
      for (const e of entries) if (e.pending) written.current.add(e.id);
      engine.repliesChanged(entries, removed);
    });
    const offReplaced = room.subscribe("replaced", () => engine.repliesReplaced());
    void engine.load().catch(() => {});
    return () => { off(); offReplies(); offReplaced(); engine.close(); };
  }, [engine, room]);

  useEffect(() => { if (engine) engine.people = o.people?.() ?? []; engine?.observe(o.entries, o.frameName, o.board); }, [engine, o.entries, engine?.bots]);

  if (!engine || !m) return OFF;
  return {
    on: true,
    bots: engine.bots,
    status: engine.status,
    mine: listing?.engine === engine ? listing.bots : null,
    mineError: listing?.engine === engine ? listing.error : null,
    listMine() {
      if (activeEngine.current !== engine) return;
      const request = ++listRequest.current;
      setListing({ engine, bots: null, error: null });
      const current = () => activeEngine.current === engine && listRequest.current === request;
      m.call(BOTS_LIST, { limit: 100 }).then(
        (r) => { if (current()) setListing({ engine, bots: readMyBots(r), error: null }); },
        () => { if (current()) setListing({ engine, bots: [], error: "Mini could not list your bots. Is the Agent installed?" }); },
      );
    },
    async add(bot, purpose) {
      let why: string | null = null;
      await engine.changeBots((now) => { why = addProblem(now, bot, purpose); return why ? now : addBoardBot(now, bot, purpose, Date.now()); });
      return why;
    },
    async remove(key) { await engine.changeBots((now) => now.filter((b) => b.key !== key)); },
  };
}
