// Edit together (Labs, `labsTogether`): what this person typed in a teammate's text and nobody else has yet, kept on this device, so
// that it is not lost when the window closes or the workspace is left first. One note for each time a text was open.
import { type CollabScope, mini } from "@mini/sdk";
import { ID, plain } from "./model";

/** `sent`: the words of step `n` of the writer `me`, on its way; `waiting`: those typed after it; `aside`: those without a place. */
export interface Words { me: string; n: number; sent: string; waiting: string; aside: string }
export interface Note extends Words { id: string; name: string; owner: string; at: number }
const PREFIX = "mini.editor.together.words.v1:", OLD_MS = 90 * 86_400_000, MOST = 20;
const text = (x: unknown): x is string => typeof x === "string";

function readNote(x: unknown): Note | null {
  const r = (typeof x === "object" && x !== null ? x : {}) as Partial<Record<keyof Note, unknown>>;
  if (!text(r.me) || !ID.test(r.me) || !text(r.id) || !ID.test(r.id) || !text(r.name) || !text(r.owner) || !text(r.sent) || !text(r.waiting) || !text(r.aside) || !Number.isSafeInteger(r.n) || !Number.isFinite(r.at)) return null;
  return { me: r.me, id: r.id, name: plain(r.name, 120), owner: plain(r.owner, 60), sent: r.sent, waiting: r.waiting, aside: r.aside, n: r.n as number, at: r.at as number };
}
/** What of it never arrived. `seen`: the last step of that writer that is in the text; left out, nobody can say. */
export function lostWords(n: Words, seen?: number): string {
  return [n.aside, ...(seen === undefined || seen < n.n ? [n.sent, n.waiting] : seen === n.n ? [n.waiting] : [])].filter(Boolean).join("\n");
}

/** The notes of one workspace or project. Without storage nothing is kept, and nothing else changes. */
export class Notes {
  private readonly prefix: string;
  private readonly ws: string;
  private next = new Map<string, Note | null>();
  private writing = new Set<string>();
  constructor(scope: Pick<CollabScope, "key" | "workspaceId">) { this.prefix = `${PREFIX}${encodeURIComponent(scope.key)}:`; this.ws = scope.workspaceId; }
  private key(n: Pick<Note, "id" | "me">): string { return `${this.prefix}${n.id}:${n.me}`; }

  /** The first write goes out at once, as the window may be closing; while it is on its way only the newest of the others waits. */
  keep(n: Note): void { void this.write(this.key(n), n); }
  drop(n: Pick<Note, "id" | "me">): void { void this.write(this.key(n), null); }
  private async write(key: string, note: Note | null): Promise<void> {
    this.next.set(key, note);
    if (this.writing.has(key)) return;
    this.writing.add(key);
    try {
      for (let now = this.next.get(key); now !== undefined; now = this.next.get(key)) {
        this.next.delete(key);
        try { if (now) await mini.kv?.set(key, now, this.ws); else await mini.kv?.delete(key, this.ws); } catch { /* no storage, or the workspace is left: what was kept before stays */ }
      }
    } finally { this.writing.delete(key); }
  }
  /** The latest first. */
  async all(): Promise<Note[]> {
    try {
      const keys = await mini.kv?.list(this.prefix, this.ws) ?? [], found = (await Promise.all(keys.map((k) => mini.kv?.get(k, this.ws)))).flatMap((x) => readNote(x) ?? []);
      const old = Date.now() - OLD_MS;
      for (const n of found) if (n.at < old) this.drop(n);
      return found.filter((n) => n.at >= old).sort((a, b) => b.at - a.at).slice(0, MOST);
    } catch { return []; }
  }
}
