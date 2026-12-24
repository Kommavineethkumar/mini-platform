// The same chat again. A chat that was asked about a failed command offers it once more after its fix (`open.terminal` with `reply`,
// or `follow` of `coding.checks`), and this remembers which chat that was: for that session's next runs of exactly that command,
// so "Ask the Agent" can say "it still fails" there instead of starting over. In memory only.
//
// The chat's id is the sender's own and means nothing here. It goes back only to the app that sent it (`from`, which the host
// stamps on an intent; the shell checks the pair again), and only with the person's press. A command that passed is done: run
// once more, it is a new matter.
import type { CodingCheck } from "@mini/sdk/coding-checks";
import type { CmdEntry } from "./cmdLog";
import type { LastCommand } from "./lastCommand";

/** Who asked, and its own id of the chat. */
export interface Reply { from: string; chat: string }
/** What can be told about the last command. `tries`: how often it ran for this, the one the chat was asked about included. */
export interface Tell extends Reply { kind: "fails" | "passed"; tries: number; known: ReadonlySet<string> | null; most: number | null }

interface Waits extends Reply {
  session: string; command: string; cwd: string;
  /** Only a run that began after this is about the fix. */
  since: number;
  running: boolean;
  /** The run looked at last, and the last one that ended by itself. */
  seen: CmdEntry | null;
  last: CodingCheck["last"];
  tries: number;
  /** The errors the chat knows of, and the most any run named. */
  known: ReadonlySet<string> | null;
  most: number | null;
}
interface Asked { count: number | null; keys: ReadonlySet<string> | null }

const MAX = 20;
const at = (session: string, command: string): string => `${session}\n${command}`;
const tidy = (folder: string): string => folder.replace(/(?<=.)[\\/]+$/, "");
const FULL = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/;
const keep = <T>(m: Map<string, T>, key: string, v: T): void => { m.delete(key); m.set(key, v); for (const old of m.keys()) { if (m.size <= MAX) break; m.delete(old); } };

export interface SameChatDeps {
  session(id: string): { last: Pick<LastCommand, "entry" | "lines"> } | undefined;
  /** What `checks` says is another. */
  changed?(): void;
}

export class SameChat {
  /** By session and command. */
  private readonly waits = new Map<string, Waits>();
  /** What a chat was told of a command, for "1 of 2 errors left". */
  private readonly told = new Map<string, Asked>();

  constructor(private readonly d: SameChatDeps) {}

  /** The Agent was asked about this run in a new chat: the one before is no longer where this goes on. */
  asked(session: string, e: CmdEntry, errors: { count: number; keys: ReadonlySet<string> } | null): void {
    if (e.command === null) return;
    if (this.waits.delete(at(session, e.command))) this.d.changed?.();
    keep(this.told, at(session, e.command), { count: errors?.count ?? null, keys: errors?.keys ?? null });
  }

  /** ... and in the same chat. */
  tellSent(session: string, e: CmdEntry, errors: { count: number; keys: ReadonlySet<string> } | null): void {
    const w = e.command === null ? undefined : this.waits.get(at(session, e.command));
    if (!w) return;
    w.known = errors?.keys ?? w.known;
    if (errors) w.most = Math.max(errors.count, w.most ?? 0);
  }

  /** The command was put at this session's prompt for a chat. `askedIn`: the session it first ran in. */
  wait(session: string, command: string, cwd: string | undefined, reply: Reply, askedIn = session, since = Date.now()): void {
    const key = at(session, command), was = this.waits.get(key);
    if (was && (was.since > since || (was.since === since && was.from === reply.from && was.chat === reply.chat))) return; // a newer fix has it, or this one already
    const same = was?.from === reply.from && was.chat === reply.chat ? was : null, asked = this.told.get(at(askedIn, command));
    const last = same?.last && same.last.startedAt >= since ? same.last : null;
    keep(this.waits, key, {
      ...reply, session, command, cwd: tidy(cwd ?? ""), since, running: false, seen: last ? same?.seen ?? null : null, last,
      tries: same?.tries ?? 1, known: same?.known ?? asked?.keys ?? null, most: same?.most ?? asked?.count ?? null,
    });
    this.look(session);
    this.d.changed?.();
  }

  /** The shell's mark comes before the command's text is taken in, so it is looked at a moment later. */
  started(session: string): void { setTimeout(() => { if (this.look(session)) this.d.changed?.(); }, 0); }
  ended(session: string): void { if (this.look(session)) this.d.changed?.(); }

  /** Take in the session's command as it stands now. The one that waits for it, null when none does. */
  private look(session: string): Waits | null {
    const e = this.d.session(session)?.last.entry, w = e?.command ? this.waits.get(at(session, e.command)) : undefined;
    if (!e || !w || e.startedAt === null || e.startedAt < w.since) return null;
    if (w.cwd && e.cwd && FULL.test(w.cwd) && tidy(e.cwd) !== w.cwd) return null;
    if (w.seen !== e && w.last?.exit === 0) { this.waits.delete(at(session, w.command)); this.d.changed?.(); return null; }
    if (e.running) { w.running = true; return w; }
    if (w.seen === e) return w;
    w.seen = e;
    w.running = false;
    // Stopped on purpose, or the shell did not say: not a try.
    if (e.exit === null || e.exit === 130 || e.exit === 143 || e.endedAt === null) return w;
    w.tries++;
    const last = { startedAt: e.startedAt, endedAt: e.endedAt, exit: e.exit, errors: null as number | null };
    w.last = last;
    const lines = e.exit === 0 ? null : this.d.session(session)?.last.lines(e)?.lines;
    if (lines) void import("./askLast").then((m) => {
      last.errors = m.errorKeys(e, lines)?.count ?? null;
      if (last.errors !== null) this.d.changed?.();
    }, () => { /* the reader did not load: how many is not said */ });
    return w;
  }

  /** Where the session's last command can be told about: the chat that waits for it. Null: ask as always. */
  tell(session: string): Tell | null {
    const e = this.d.session(session)?.last.entry, w = this.look(session);
    if (!e || !w || e.running || w.seen !== e || w.last?.startedAt !== e.startedAt) return null;
    return { from: w.from, chat: w.chat, kind: w.last.exit === 0 ? "passed" : "fails", tries: w.tries, known: w.known, most: w.most };
  }

  /** How the commands that wait for chats of this app went, the newest first. */
  checks(from: string): CodingCheck[] {
    return [...this.waits.values()].filter((w) => w.from === from).reverse()
      .map((w) => ({ chat: w.chat, command: w.command, folder: w.seen?.cwd ?? w.cwd, running: w.running, last: w.last }));
  }

  /** The session of this app's chat whose command ended last, while that is still the session's last command. */
  placeOf(from: string, chat: string): string | null {
    const w = [...this.waits.values()].reverse().find((x) => x.from === from && x.chat === chat && x.last);
    return w && this.tell(w.session)?.chat === chat ? w.session : null;
  }
}

/** The words of the controls that ask the Agent, for a command a chat waits for. */
export const TELL_WORDS: Record<Tell["kind"], string> = { fails: "Tell the Agent it still fails", passed: "Tell the Agent it passed" };
