// What Moldable holds while the person has taken its workspace folder back (accessTaken.ts): a gate in front of every read
// and listing of the folder. Closed, a read asks the host nothing and fails at once with plain words (a script stops where
// it was, the Code view says why), so nothing waits and nothing is refused over and over. A refusal for want of a grant
// closes it too. Opened again (the person's put-back, or a look the person caused that is allowed), reads go on as before.
// The worker is not told the word, so the page passes it on (`passWord`) and an agent's action reads it as it starts, again
// before a read it would refuse, and checks a stale word with the host once (`workerWorkspace`). Nothing here asks for, grants or changes access.
import {
  agentRefusedLine, FolderHeld, folderBack, folderLost, heardIn, heldLine, refusedAccess, WORD_KEY, type AccessWord, type HeldRead, type Taken, type WordForWorker,
} from "./accessTaken";
import type { Store, Workspace } from "./services";

export interface GateDeps<C> {
  /** The workspace the view is in now: a word holds only in the workspace it was heard in. */
  context: () => C;
  same: (a: C, b: C) => boolean;
  now?: () => number;
  /**
   * Passes the person's word on (to the worker, through `passWord`): taken back, when and where; `null`, it is over (put back,
   * or a look the person caused found it allowed again). A refusal with no word is not passed on.
   */
  tell?: (word: { at: number; context: C } | null) => void;
}

export class FolderGate<C = unknown> {
  private record: Taken<C> | null = null;
  /** Bumped by each word about the folder, so an answer to a read sent before the word cannot undo what the word said. */
  private wordSeq = 0;
  /** Bumped each time the folder can be read again, so what showed nothing while it was taken reads it again. */
  private openings = 0;
  private listeners = new Set<() => void>();
  private looking = false;
  private readonly now: () => number;

  constructor(private readonly deps: GateDeps<C>) { this.now = deps.now ?? Date.now; }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  private notify() { for (const fn of [...this.listeners]) fn(); }

  /** The record standing in the workspace the view is in now, or null: a word heard in another workspace does not carry over. */
  get taken(): Taken<C> | null {
    const r = this.record;
    return r && this.deps.same(r.context, this.deps.context()) ? r : null;
  }
  get closed(): boolean { return this.taken !== null; }
  /** How many times the folder came back; a view keyed on it reads the folder again. */
  get opened(): number { return this.openings; }

  /**
   * The shell's word that the person took the folder back on the map, or put it back (`mini.on("access")`). Any other area is
   * not Moldable's to follow and is left alone. Returns true when the word was about the folder.
   */
  access(change: AccessWord): boolean {
    if (folderLost(change)) {
      this.wordSeq++;
      const record: Taken<C> = { by: "word", at: this.now(), context: this.deps.context() };
      this.record = record;
      this.deps.tell?.({ at: record.at, context: record.context });
      this.notify();
      return true;
    }
    if (folderBack(change)) {
      this.wordSeq++;
      this.deps.tell?.(null);
      if (this.record) { this.record = null; this.openings++; this.notify(); }
      return true;
    }
    return false;
  }

  /** The host refused a read sent under `seq` for want of a grant: the gate closes, unless a word came in between. */
  private refused(seq: number) {
    if (seq !== this.wordSeq || this.closed) return;
    this.record = { by: "refusal", at: this.now(), context: this.deps.context() };
    this.notify();
  }

  /** The view moved to another workspace: what it shows follows the record held there (if any). */
  contextChanged() { this.openings++; this.notify(); }

  /** `run`, behind the gate: refused at once with plain words while it is closed, and closing it on a refusal for want of a grant. */
  private async pass<T>(what: HeldRead, run: () => Promise<T>): Promise<T> {
    for (let tries = 0; ; tries++) {
      const t = this.taken;
      if (t) throw new FolderHeld(heldLine(what, t.by));
      const seq = this.wordSeq;
      try { return await run(); }
      catch (e) {
        if (!refusedAccess(e)) throw e;
        this.refused(seq);
        // Closed now: the next turn says why. Still open: the refusal crossed a put-back, so it is asked once more.
        if (!this.closed && tries > 0) throw new FolderHeld(heldLine(what, "refusal"));
      }
    }
  }

  /** `ws` with every read and listing behind the gate. Git is passed through: it asks the host nothing (workspace.ts). */
  guard(ws: Workspace): Workspace {
    return {
      get available() { return ws.available; },
      set available(v: boolean) { ws.available = v; },
      list: (path) => this.pass({ op: "list", path }, () => ws.list(path)),
      read: (path) => this.pass({ op: "read", path }, () => ws.read(path)),
      git: (args) => ws.git(args),
    };
  }

  /**
   * One look the person caused (the view shown again), while the gate is closed: `probe` asks the host once. Allowed (or the
   * folder is not there, which still means access was not refused), the gate opens; refused, the record says when it looked.
   * Any other failure leaves the gate as it is. Never asks while the gate is open.
   */
  async lookAgain(probe: () => Promise<unknown>): Promise<"open" | "still" | "none"> {
    if (!this.closed || this.looking) return "none";
    this.looking = true;
    const seq = this.wordSeq, record = this.record;
    try {
      await probe();
    } catch (e) {
      if (refusedAccess(e)) {
        if (seq === this.wordSeq && this.record === record && record) { this.record = { ...record, lookedAt: this.now() }; this.notify(); }
        return "still";
      }
      if ((e as { code?: unknown } | null)?.code !== "not_found") return "none";
    } finally { this.looking = false; }
    // A word that came while it looked says more than the look did.
    if (seq !== this.wordSeq || this.record !== record) return "none";
    if (record?.by === "word") this.deps.tell?.(null);
    this.record = null;
    this.openings++;
    this.notify();
    return "open";
  }
}

/**
 * A workspace with no word passed on: it asks the host as before, but a refusal for want of a grant reads in plain words (and
 * stops a listing of the whole folder) in place of the host's raw ones.
 */
export function plainRefusals(ws: Workspace): Workspace {
  const plain = async <T>(what: HeldRead, run: () => Promise<T>): Promise<T> => {
    try { return await run(); }
    catch (e) { throw refusedAccess(e) ? new FolderHeld(agentRefusedLine(what)) : e; }
  };
  return {
    get available() { return ws.available; },
    set available(v: boolean) { ws.available = v; },
    list: (path) => plain({ op: "list", path }, () => ws.list(path)),
    read: (path) => plain({ op: "read", path }, () => ws.read(path)),
    git: (args) => ws.git(args),
  };
}

/**
 * The page's side of passing the word on: `tell` keeps WORD_KEY while the folder is taken and removes it once it is over, one
 * write at a time and in order; `forget` removes a word left from an earlier opening (the page was closed while it was taken)
 * once a read of the folder in `workspace` went through and the gate is still open. Nothing else is kept.
 */
export function passWord(store: Store, open: () => boolean) {
  let queue: Promise<unknown> = Promise.resolve();
  const then = (step: () => Promise<unknown>) => { queue = queue.then(step).catch(() => undefined); return queue; };
  return {
    tell: (word: { at: number; context: unknown } | null) =>
      then(() => (word ? store.set(WORD_KEY, { at: word.at, workspace: word.context }) : store.delete(WORD_KEY))),
    forget: (workspace: unknown) =>
      then(async () => { if (open() && heardIn(await store.get<unknown>(WORD_KEY), workspace) && open()) await store.delete(WORD_KEY); }),
  };
}

/**
 * The worker's workspace. The worker reads the word when the action starts: taken back in this workspace, a read or listing
 * that would be refused reads the word again first (a cheap storage.kv read), so a put-back mid-action lets the next read go to
 * the host. While the word still stands, it asks the host once per action whether the folder is really still taken (one
 * listing of the workspace folder, the call a read would make): allowed (a put-back that sent no word while no Moldable window
 * was open), the word is removed and reads go on; refused, or any other failure, every read and listing in this action fails at
 * once in the page's own words and the host is not asked again. Git passes through. With no word (or one that cannot be read)
 * it asks as before, with a refusal in plain words. Nothing here asks for, grants or widens access.
 */
export async function workerWorkspace(ws: Workspace, store: Store, workspace: unknown): Promise<Workspace> {
  const UNREAD = Symbol("unread");
  const readWord = () => store.get<unknown>(WORD_KEY).catch(() => UNREAD);
  const first = await readWord();
  const plain = plainRefusals(ws);
  if (!heardIn(first, workspace)) return plain;
  let held = true;
  let asked: Promise<boolean> | null = null;
  /** True when the folder is still taken. Asks the host at most once for the whole action. */
  const stillTaken = async (): Promise<boolean> => {
    if (!held) return false;
    const word = await readWord();
    // Put back (the key removed) or moved to another workspace: go to the host again. A key that cannot be read changes nothing.
    if (word !== UNREAD && !heardIn(word, workspace)) { held = false; return false; }
    asked ??= (async () => {
      try { await ws.list(""); }
      catch (e) { if ((e as { code?: unknown } | null)?.code !== "not_found") return true; }
      // Allowed: the word is stale. It is removed only if it is still the one this action read.
      const now = await readWord();
      if (heardIn(now, workspace) && (now as WordForWorker).at === (first as WordForWorker).at) await store.delete(WORD_KEY).catch(() => undefined);
      return false;
    })();
    if (await asked) return true;
    held = false;
    return false;
  };
  const pass = async <T>(what: HeldRead, run: () => Promise<T>): Promise<T> => {
    if (await stillTaken()) throw new FolderHeld(heldLine(what, "word"));
    return run();
  };
  return {
    get available() { return ws.available; },
    set available(v: boolean) { ws.available = v; },
    list: (path) => pass({ op: "list", path }, () => plain.list(path)),
    read: (path) => pass({ op: "read", path }, () => plain.read(path)),
    git: (args) => ws.git(args),
  };
}
