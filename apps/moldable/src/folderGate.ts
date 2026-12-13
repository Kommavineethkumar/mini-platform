// What Moldable holds while the person has taken its workspace folder back (accessTaken.ts): a gate in front of every read
// and listing of the folder. Closed, a read asks the host nothing and fails at once with plain words (a script stops where
// it was, the Code view says why), so nothing waits and nothing is refused over and over. A refusal for want of a grant
// closes it too. Opened again (the person's put-back, or a look the person caused that is allowed), reads go on as before.
// Nothing here asks for, grants or changes access.
import { agentRefusedLine, FolderHeld, folderBack, folderLost, heldLine, refusedAccess, type AccessWord, type HeldRead, type Taken } from "./accessTaken";
import type { Workspace } from "./services";

export interface GateDeps<C> {
  /** The workspace the view is in now: a word holds only in the workspace it was heard in. */
  context: () => C;
  same: (a: C, b: C) => boolean;
  now?: () => number;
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
      this.record = { by: "word", at: this.now(), context: this.deps.context() };
      this.notify();
      return true;
    }
    if (folderBack(change)) {
      this.wordSeq++;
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
    this.record = null;
    this.openings++;
    this.notify();
    return "open";
  }
}

/**
 * The worker's workspace: it is not told the word, so it asks the host as before, but a refusal for want of a grant reads in
 * plain words (and stops a listing of the whole folder) in place of the host's raw ones.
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
