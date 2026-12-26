// "See what changed": after a coding agent's turn in a session ends, or the agent leaves, the Editor can show the files changed
// since the last commit (`show.changes`, CONTRACT § 3.8). When that is offered, and in which folders. Pure: agentChangesBar.tsx
// draws it.
//
// Terminal does not read files, so it never says that the agent changed something: the Editor answers that.
import { tidyPath, isWindowsPath } from "@mini/kit/src/nativePath";
import type { AgentInfo } from "./agents";

export interface Turn {
  /** The agent as last seen; null once it has left. */
  status: AgentInfo["status"] | null;
  since: number;
  /** A turn of an agent has ended in this session at some time: the row in More stays. */
  worked: boolean;
  /** One has just ended and the person has typed nothing since: the button shows. */
  fresh: boolean;
}
export type Turns = Readonly<Record<string, Turn>>;

const ENDED: ReadonlySet<AgentInfo["status"]> = new Set(["done", "failed", "cancelled"]);
const BUSY: ReadonlySet<AgentInfo["status"] | null> = new Set(["working", "waiting"]);

/** One look at every session's agent. The same object when nothing changed. */
export function followTurns(prev: Turns, sessions: readonly { id: string; agent?: AgentInfo | null }[]): Turns {
  const next: Record<string, Turn> = {};
  let same = true;
  for (const { id, agent: a } of sessions) {
    const was = prev[id];
    let now = was;
    if (a) {
      if (!was || was.status !== a.status || was.since !== a.since) {
        // Met already finished (Terminal opened later): it worked when it says that its state is newer than its start.
        const over = ENDED.has(a.status) && ((was && BUSY.has(was.status)) || a.since > a.startedAt);
        now = { status: a.status, since: a.since, worked: !!was?.worked || over, fresh: over };
      }
    } else if (was && was.status !== null) {
      // It left. In the middle of a turn, or after one the person has already answered, what it did is news again.
      const over = was.worked || BUSY.has(was.status);
      now = { status: null, since: was.since, worked: over, fresh: over };
    }
    if (now) next[id] = now;
    if (now !== was) same = false;
  }
  return same && Object.keys(prev).length === Object.keys(next).length ? prev : next;
}

/** What a person typed, not what a terminal says to its program by itself (the mouse, the keyboard leaving, a colour asked for). */
export const isTyping = (data: string): boolean => data.startsWith("\u001b[200~") || (data !== "" && !data.startsWith("\u001b"));

/** The person typed in that session. */
export function typedIn(prev: Turns, id: string): Turns {
  const was = prev[id];
  return was?.fresh ? { ...prev, [id]: { ...was, fresh: false } } : prev;
}

/** A path to compare with another one: no slash at its end, and on Windows one kind of slash and one case. */
export const plain = (p: string): string => (isWindowsPath(p) ? tidyPath(p).replace(/\\/g, "/").toLowerCase() : p).replace(/\/+$/, "");

/** Whether a session's folder is the workspace folder or in it. False while the workspace folder is not known. */
export function inWorkspace(cwd: string, root: string | null): boolean {
  if (!cwd || !root) return false;
  const at = plain(cwd), top = plain(root);
  return !!top && (at === top || at.startsWith(`${top}/`));
}
