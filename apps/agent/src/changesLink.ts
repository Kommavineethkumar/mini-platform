// The Agent's side of `agent.changes` (@mini/sdk/agent-changes): "Put back to before the Agent" on a file in the Editor's review of a
// run. The press is the person's, in the Editor; the copies, the check that nobody changed the file since, the asking and Undo are
// the ones of Undo under a reply (Controller.restoreCheckpointFiles, redoCheckpointFiles), so the chat then says so too.
import {
  AGENT_CHANGES_LINK, AGENT_CHANGES_VERSION, type AgentChangesState, type BeforeText, CHANGES_AGAIN, CHANGES_BACK, CHANGES_BEFORE, CHANGES_CHECK, CHANGES_LIMITS,
  type FileAsk, type FileBack, parseFileAsk,
} from "@mini/sdk/agent-changes";
import { maySecret, secretName } from "@mini/kit/src/secretPath";
import { lastAlive, OWNER_TIMEOUT_MS } from "./core/resume";
import { snapshotName } from "./core/snapshots";
import type { Conversation, RunCheckpoint } from "./core/types";
import { sentPath } from "./ui/afterChanges";
import type { Controller, RestoreFilesResult } from "./ui/controller";

const EDITOR = "dev.mini.editor";
/** The shell gives up on a call after 2.5 s, and a rule may make Mini ask first: before that the Editor hears it has to wait. */
const ANSWER_MS = 1800;
const GONE = "missing";
const no = (say?: string): FileBack => ({ is: "no", ...(say ? { say } : {}) });
const BUSY = "The Agent is still working in that chat. Wait for it to finish first.";

interface Found { conv: Conversation; cp: RunCheckpoint; /** As the checkpoint names it. */ file: string }

/** The chat, the run's copies and the file, or why it can't be put back from here. */
async function find(c: Controller, ask: FileAsk): Promise<Found | FileBack> {
  const open = c.state.conv?.id === ask.chat ? c.state.conv : undefined;
  const conv = open ?? await c.store.getConversation(ask.chat);
  const cp = conv?.checkpoints?.find((x) => x.runId === ask.run);
  // A chat with its own folder copy, or of another workspace: the file in front in the Editor is not the one it changed.
  if (!conv || !cp || conv.worktree || (conv.projectWorkspace && conv.projectWorkspace !== c.mini.context?.workspace)) return no();
  const file = cp.files.find((f) => f.path && sentPath(f.path) === ask.path);
  if (!file) return no();
  if (c.state.sessions[conv.id]?.running) return no(BUSY);
  const run = open ? undefined : conv.lastRunId ? await c.store.getRun(conv.lastRunId, { readOnly: true }) : undefined;
  if (run && (run.status === "running" || run.status === "waiting") && Date.now() - lastAlive(run) < OWNER_TIMEOUT_MS) return no(BUSY);
  return { conv, cp, file: snapshotName(file) };
}

/** What Undo would do with this one file, in the link's words. */
function stands(cp: RunCheckpoint | undefined, file: string, plan: RestoreFilesResult): FileBack {
  const step = plan.steps?.[0];
  if (!step) return no(plan.errors[0]);
  const made = cp?.files.find((f) => snapshotName(f) === file)?.existed === false ? { made: true as const } : {};
  if (step.op !== "skip") return { is: "there", ...made };
  if (step.already) return cp?.undone?.files.includes(file) ? { is: "back", ...made } : no();
  if (plan.conflicts?.some((x) => x.reason === "modified_since_run")) return { is: "changed", ...made };
  return no(step.reason);
}

export function answerChanges(c: Controller): () => void {
  let n = 0;
  const tell = (failed?: AgentChangesState["failed"]) => { n++; link?.publish({ v: 1, n, ...(failed ? { failed } : {}) } satisfies AgentChangesState); };

  const check = async (ask: FileAsk): Promise<FileBack> => {
    const at = await find(c, ask);
    if ("is" in at) return at;
    return stands(at.cp, at.file, await c.restoreCheckpointFiles(at.cp.id, { dryRun: true, paths: [at.file] }, at.conv));
  };

  const before = async (ask: FileAsk): Promise<BeforeText> => {
    if (maySecret(ask.path) || secretName(ask.path)) return { ok: false, say: "This file may hold passwords or keys, so it is not shown here." };
    const at = await find(c, ask);
    if ("is" in at) return { ok: false, say: at.say ?? "The Agent keeps no copy of how this file was." };
    const plan = await c.restoreCheckpointFiles(at.cp.id, { dryRun: true, paths: [at.file] }, at.conv);
    const step = plan.steps?.[0], now = plan.reviewedFiles?.[0], text = (step?.input as { content?: unknown } | undefined)?.content;
    if (!now) return { ok: false, say: plan.errors[0] ?? step?.reason ?? "There is nothing to compare." };
    // Made by the run: before it there was nothing.
    const was = typeof text === "string" ? text : "";
    if (was.length > CHANGES_LIMITS.text) return { ok: false, say: "This file is too long to compare here." };
    return { ok: true, text: was, seen: now.sha256 ?? GONE };
  };

  const back = async (ask: FileAsk): Promise<FileBack> => {
    const at = await find(c, ask);
    if ("is" in at) return at;
    let reviewed: RestoreFilesResult["reviewedFiles"];
    if (ask.seen) {
      // Only the very text the person compared with goes, and Undo brings it back.
      reviewed = (await c.restoreCheckpointFiles(at.cp.id, { dryRun: true, paths: [at.file] }, at.conv)).reviewedFiles?.filter((f) => (f.sha256 ?? GONE) === ask.seen);
      if (!reviewed?.length) return { is: "changed", say: "It was changed again just now. Look at the difference again." };
    }
    const r = await c.restoreCheckpointFiles(at.cp.id, { paths: [at.file], ...(reviewed ? { reviewed } : {}) }, at.conv);
    if (r.restored) return { is: "back", ...(at.cp.files.some((f) => snapshotName(f) === at.file && !f.existed) ? { made: true as const } : {}) };
    return r.errors.length ? no(r.errors[0]?.replace(`${at.file}: `, "")) : stands(at.cp, at.file, r);
  };

  const again = async (ask: FileAsk): Promise<FileBack> => {
    const at = await find(c, ask);
    if ("is" in at) return at;
    const r = await c.redoCheckpointFiles(at.cp.id, { chat: at.conv, file: at.file });
    return r.changed.length ? check(ask) : no((r.skipped[0]?.reason ?? r.errors[0] ?? "There is nothing to undo.").replace(`${at.file}: `, ""));
  };

  /** The answer, or that it has to wait for the person; the state then says when it is over. */
  const inTime = async (ask: FileAsk, work: Promise<FileBack>): Promise<FileBack> => {
    let late = false, timer: ReturnType<typeof setTimeout> | undefined;
    const done = work.catch((e: unknown) => no(e instanceof Error ? e.message : String(e))).then((r) => { tell(late && r.is === "no" && r.say ? { path: ask.path, say: r.say.slice(0, CHANGES_LIMITS.say) } : undefined); return r; });
    const wait = new Promise<FileBack>((ok) => { timer = setTimeout(() => { late = true; ok({ is: "waiting" }); }, ANSWER_MS); });
    try { return await Promise.race([done, wait]); } finally { clearTimeout(timer); }
  };

  const link = c.mini.link?.provide(AGENT_CHANGES_LINK, {
    version: AGENT_CHANGES_VERSION,
    onOpen: (from) => from.appId === EDITOR,
    onCall: (name, args, from) => {
      const ask = from.appId === EDITOR ? parseFileAsk(args) : null;
      if (!ask) return no();
      if (name === CHANGES_CHECK) return check(ask);
      if (name === CHANGES_BEFORE) return before(ask);
      if (name === CHANGES_BACK) return inTime(ask, back(ask));
      if (name === CHANGES_AGAIN) return inTime(ask, again(ask));
      return no();
    },
  });
  return () => link?.close();
}
