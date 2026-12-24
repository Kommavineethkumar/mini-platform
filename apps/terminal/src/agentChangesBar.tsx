// "See what changed", beside the agent's status: one button once a coding agent's turn has ended in the session in front, until the
// person types there, and a row in More for as long as that session is open. Both open the Editor's list of the files changed since
// the last commit. agentChanges.ts holds the rules.
import { mini } from "@mini/sdk";
import { Button, MenuItem } from "@mini/kit";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { JSX } from "preact";
import { useCallback, useEffect, useMemo, useRef, useState } from "preact/hooks";
import { followTurns, inWorkspace, isTyping, typedIn, type Turns } from "./agentChanges";
import type { SessionView } from "./sessions";
import "./agentChanges.css";

/** Where the workspace folder is on this computer, as the last terminal opened there said it. Kept, since old sessions come back. */
export const ROOT_KEY = "workspace-folder/v1";

export interface AgentChanges {
  /** Something went to that session as if typed. */
  input(data: string, id: string): void;
  /** A session was started: `asked` is the folder it was asked for (none: the workspace folder), `cwd` the one it got. */
  started(asked: string | undefined, cwd: unknown): void;
  button: JSX.Element | null;
  row(close: () => void): JSX.Element | null;
}

const seeChanges = () => {
  // A refusal (no Editor, a chooser closed) is said by the shell.
  void mini.intents.send({ intent: "show.changes", data: {} }).catch(() => mini.ui.toastError("Could not open the Editor. Try again."));
};

export function useAgentChanges({ sessions, activeId }: { sessions: readonly SessionView[]; activeId: string | null }): AgentChanges {
  const turns = useRef<Turns>({});
  const [, repaint] = useState(0);
  const [root, setRoot] = useState<string | null>(null);
  const known = useRef<string | null>(null);
  const now = useMemo(() => (turns.current = followTurns(turns.current, sessions)), [sessions]);
  useEffect(() => {
    let dead = false;
    void mini.kv.get<unknown>(ROOT_KEY).then((v) => { if (!dead && !known.current && typeof v === "string" && v) { known.current = v; setRoot(v); } }, () => {});
    return () => { dead = true; };
  }, []);
  const input = useCallback((data: string, id: string) => {
    if (!isTyping(data)) return;
    const next = typedIn(turns.current, id);
    if (next === turns.current) return;
    turns.current = next;
    repaint((n) => n + 1);
  }, []);
  const started = useCallback((asked: string | undefined, cwd: unknown) => {
    if ((asked !== undefined && asked !== WORKSPACE) || typeof cwd !== "string" || !cwd || cwd === known.current) return;
    known.current = cwd;
    setRoot(cwd);
    void mini.kv.set(ROOT_KEY, cwd).catch(() => {});
  }, []);

  const view = sessions.find((s) => s.id === activeId);
  // `typedIn` is newer than the memo: read what is kept now.
  const turn = view && now ? turns.current[view.id] : undefined;
  const here = !!view && inWorkspace(view.cwd, root);
  return {
    input, started,
    button: here && turn?.fresh
      ? <Button size="sm" kind="ghost" class="see-changes" icon="branch" label="See what changed" title="Show the files changed since your last commit, in the Editor" onClick={seeChanges}><span class="see-changes-words">See what changed</span></Button>
      : null,
    row: (close) => (here && turn?.worked ? <MenuItem icon="branch" onClick={() => { close(); seeChanges(); }}>See what changed</MenuItem> : null),
  };
}
