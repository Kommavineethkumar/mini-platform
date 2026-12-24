// After a run that changed files: "See what changed" (the Editor's list of the files changed since the last commit, with that run's
// files first) and, when the chat was asked about a command that failed in the Terminal, one line to run that command again.
//
// The command is only ever the one the person's own hand-off carried (`ran`, core/launch.ts), never words of a model's, and it is
// put at the prompt: the person presses Enter there.
import { Button, Icon, LinkButton, ago } from "@mini/kit";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import { allUndone } from "../core/rewind-files";
import type { Conversation, RanCommand } from "../core/types";
import { sameWorkspace } from "../core/workspaceId";
import { addCheckResult, useCheck } from "./checks";
import { toastError } from "./common";
import type { Controller, UiState } from "./controller";
import { shownMasked } from "./numbersShown";
import { isAbsolute } from "./openPlace";
import { PUT_TIP, putInTerminal, useTerminalHere } from "./toTerminal";

const EDITOR = "dev.mini.editor";
/** The most files one hand-off names (CONTRACT § 3.8). */
export const SENT_FILES_MAX = 200;

export interface LatestChange {
  /** The newest run in the chat that changed something. */
  runId: string;
  /** The files it changed, as `show.changes` names them. Empty when it changed only notes and the like. */
  files: string[];
  /** The failed command its turn was asked about. */
  ran?: RanCommand;
  /** When it last wrote a file, Unix ms: only a run of that command that began later says anything about the fix. */
  at: number;
}

/** A file as a hand-off names it, and as the Editor names it back (changesLink.ts). */
export const sentPath = (path: string): string => (isAbsolute(path) || path.startsWith("${") ? path : `${WORKSPACE}/${path.replace(/^(?:\.\/)+/, "")}`);

/** What the newest run that changed something left to look at. The command only while its turn is the chat's last: later words are about something else. */
export function latestChange(conv: Pick<Conversation, "items" | "checkpoints"> | undefined): LatestChange | undefined {
  if (!conv?.checkpoints?.length) return undefined;
  let turn = -1;
  conv.items.forEach((it, i) => { if (it.kind === "user") turn = i; });
  for (let i = conv.items.length - 1; i >= 0; i--) {
    const it = conv.items[i];
    const cp = it?.kind === "run" ? conv.checkpoints.find((x) => x.runId === it.runId && x.files.length > 0 && !allUndone(x)) : undefined;
    if (!cp?.runId) continue;
    const asked = conv.items[turn];
    const ran = i > turn && asked?.kind === "user" ? asked.attachments?.filter((a) => a.ran).at(-1)?.ran : undefined;
    return { runId: cp.runId, files: [...new Set(cp.files.flatMap((f) => (f.path ? [sentPath(f.path)] : [])))], ...(ran ? { ran } : {}), at: Math.max(cp.createdAt, ...cp.files.map((f) => f.at)) };
  }
  return undefined;
}

/** Whether the Editor can show this chat's files: it is installed, and the chat works in the workspace on screen and not in its own folder copy. */
const editorShows = (c: Controller, s: UiState, conv: Conversation): boolean =>
  !conv.worktree && (!conv.projectWorkspace || sameWorkspace(conv.projectWorkspace, c.mini.context?.workspace)) && !!s.actions?.some((a) => a.appId === EDITOR);

/** "See what changed": nothing where the Editor could not show it. `receipt`: as one more link of the receipt under a turn. */
export function SeeChanges({ c, s, conv, change, receipt }: { c: Controller; s: UiState; conv: Conversation; change: LatestChange; receipt?: boolean }) {
  if (!change.files.length || !editorShows(c, s, conv)) return null;
  const n = change.files.length;
  const see = () => {
    // A refusal is said by the shell. More files than one hand-off names: all of what changed, not a part that looks like all.
    void c.mini.intents.send({ intent: "show.changes", data: { ...(n <= SENT_FILES_MAX ? { paths: change.files } : {}), ...(conv.title ? { title: conv.title.slice(0, 120) } : {}), run: { chat: conv.id, run: change.runId } } })
      .catch(() => toastError(c, "Could not open the Editor."));
  };
  return <>
    {receipt && <span class="ag-receipt-dot" aria-hidden="true">·</span>}
    <LinkButton tone="muted" class={receipt ? "ag-receipt-act" : "ag-see-changes"} label={`See what changed in ${n === 1 ? "this file" : `these ${n} files`}, in the Editor`} onClick={see}>See what changed</LinkButton>
  </>;
}

/** Where the command goes: the session it ran in; for a chat with its own folder copy, a new tab at the same place in the copy, where the fix is. */
export function checkPlace(ran: RanCommand, copy: Conversation["worktree"]): { cwd?: string; session?: string } {
  if (!copy) return { ...(ran.cwd ? { cwd: ran.cwd } : {}), ...(ran.session ? { session: ran.session } : {}) };
  const top = copy.repo.replace(/[\\/]+$/, ""), root = copy.path.replace(/[\\/]+$/, "");
  return { cwd: top && ran.cwd?.startsWith(`${top}/`) ? `${root}${ran.cwd.slice(top.length)}` : root };
}

/** In the middle of a sentence: "just now", "2 min ago", "yesterday". */
const passedWhen = (at: number): string => { const w = ago(at); return /\d$/.test(w) ? `on ${w}` : `${w.charAt(0).toLowerCase()}${w.slice(1)}`; };

/**
 * "Run npm test again to check the fix", with the press that puts it at the prompt; once it ran there, how it went, as Terminal tells
 * it (checks.ts). Nothing without a command, or without a Terminal.
 */
export function CheckAgain({ c, conv, change }: { c: Controller; conv: Conversation; change: LatestChange }) {
  const here = useTerminalHere();
  const { ran } = change, place = ran ? checkPlace(ran, conv.worktree) : {};
  const check = useCheck(c, conv.id, here ? ran : undefined, place, change.at);
  if (!ran || !here) return null;
  const command = shownMasked(ran.command), code = <code title={command}>{command}</code>, { last } = check ?? {};
  if (check?.running) return <div class="ag-check-again" role="status"><span class="ag-check-words">Running {code} in Terminal</span></div>;
  if (last?.exit === 0) return <div class="ag-check-again" role="status"><span class="ag-check-words ok"><Icon name="check" size={14} /> {code} passed {passedWhen(last.endedAt)}</span></div>;
  if (last) return (
    <div class="ag-check-again" role="status">
      <span class="ag-check-words bad"><Icon name="danger" size={14} /> {code} still fails{last.errors ? `: ${last.errors} ${last.errors === 1 ? "error" : "errors"}` : ""}</span>
      <Button size="sm" icon="plus" title="Puts the errors and what it printed in the message box. Nothing is sent until you send it" onClick={() => void addCheckResult(c, conv.id)}>Add the result</Button>
    </div>
  );
  return (
    <div class="ag-check-again">
      <span class="ag-check-words">Run {code} again to check the fix</span>
      <Button size="sm" icon="term" title={PUT_TIP} onClick={() => void putInTerminal(ran.command, { ...place, chat: conv.id })}>Put in Terminal</Button>
    </div>
  );
}

/** Both, for the side panel, whose thread has no receipt row. `runIds`: the runs of the turn it stands under. */
export function AfterChanges({ c, s, runIds }: { c: Controller; s: UiState; runIds: readonly string[] }) {
  const conv = s.conv, change = latestChange(conv);
  if (!conv || !change || !runIds.includes(change.runId) || s.sessions[conv.id]?.running || s.session.running) return null;
  return <><SeeChanges c={c} s={s} conv={conv} change={change} /><CheckAgain c={c} conv={conv} change={change} /></>;
}
