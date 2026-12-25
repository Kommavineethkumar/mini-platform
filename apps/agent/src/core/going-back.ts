// Going back to before one of the person's messages: what it can't take back, in plain groups. Pure: reads the runs' steps.
//
// Files and notes go back from the copies their run kept (core/rewind-files.ts), and a change made through an app goes back
// through that app's own undo (core/replay-turn-apps.ts). Everything else a run did stays done, and the person is told so
// before they press: a message already sent, a command that ran, work another assistant did with its own access, something
// done on a website, and a change in Mini that no copy or undo covers.
import { waiting } from "./change-set";
import { keepsCopy } from "./files";
import { MAIL_SEND_TOOL, PROJECT_ASK, TASK_ASSIGN_TOOL, toolNameWords } from "./virtual-names";
import type { AgentPlatform, Run, Step } from "./types";

/** What putting something back needs of the platform. */
export type UndoPlatform = Pick<AgentPlatform, "invoke" | "store" | "listTools">;

/**
 * The platform for what the person undoes or redoes by their own press, once Mini said what changes: the calls go out as the
 * Agent app's own, with no task, so the host does not take them for the agent's work and ask about each file again (docs/HOST_API.md,
 * `actions/invoke`). It never serves a run. A rule of the person's or their organization's still decides; a call it holds
 * waits for the answer (`onAsk` hears of it) and goes on once it is allowed.
 */
export function byThePerson(p: Pick<AgentPlatform, "invoke" | "store" | "listTools" | "waitRequest">, onAsk?: () => void): UndoPlatform {
  const own = waiting({
    store: p.store, listTools: () => p.listTools(), waitRequest: (id, signal) => p.waitRequest(id, signal),
    invoke: (action, input, _task, _mode, ctx) => p.invoke(action, input, undefined, undefined, ctx),
  }, onAsk);
  return { ...own, listTools: () => p.listTools() };
}

export type StayKind = "sent" | "ran" | "assistant" | "elsewhere" | "here" | "gone";

export interface Stay {
  kind: StayKind;
  /** What was done, once each, in the order it first happened. */
  titles: string[];
}

/** The order the groups are shown in: what other people may have seen first. */
const ORDER: readonly StayKind[] = ["sent", "ran", "assistant", "elsewhere", "here", "gone"];
/** What each group is called. */
export const STAY_WORDS: Readonly<Record<StayKind, string>> = {
  sent: "Already sent or posted",
  ran: "Commands that ran, with anything they changed",
  assistant: "Work another assistant did by itself",
  elsewhere: "Done on websites or in other services",
  here: "Changes in Mini that have no undo",
  gone: "You deleted the details, so Mini can’t tell what stays",
};

const BACKGROUND = toolNameWords("bash_background");
/** The loop's own tools that reach past the chat, by the words their steps carry (they have no action id). */
const OWN: ReadonlyMap<string, StayKind> = new Map([
  [BACKGROUND, "ran"], [toolNameWords(MAIL_SEND_TOOL), "sent"], [toolNameWords(TASK_ASSIGN_TOOL), "sent"], [toolNameWords(PROJECT_ASK), "sent"],
]);
/** What an outside assistant reports that changes nothing. */
const ASSISTANT_READS = new Set(["read", "search", "think", "fetch", "plan", "switch_mode"]);
const TITLE_MAX = 80;

const clip = (t: string) => {
  const one = t.replace(/\s+/g, " ").trim();
  return one.length > TITLE_MAX ? `${one.slice(0, TITLE_MAX - 1).trimEnd()}…` : one;
};
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const isCommand = (action: string) => /^terminal\.(task\.)?run\.|^platform\.command\./.test(action);

/** The command a step ran, as it would be typed, when its input says so. */
function commandOf(input: unknown): string | undefined {
  if (!isObj(input)) return undefined;
  const name = [input.command, input.executable].find((x): x is string => typeof x === "string" && !!x.trim());
  if (!name) return undefined;
  return [name, ...(Array.isArray(input.args) ? input.args.filter((a): a is string => typeof a === "string") : [])].join(" ");
}

/** Which group a step falls in, or undefined when it did nothing that stays. */
function kindOf(s: Step, copied: ReadonlySet<string>): StayKind | undefined {
  if (s.simulated || s.virtual || s.takenBack) return undefined;
  if (s.kind === "agent") {
    // One cut short may have got part of the way, and nobody can say how far.
    if (s.status !== "ok" && s.status !== "stopped") return undefined;
    return ASSISTANT_READS.has((s.action ?? "").replace(/^local_agent\./, "")) ? undefined : "assistant";
  }
  if (s.kind !== "tool" || s.status !== "ok") return undefined;
  if (!s.action) return OWN.get(s.title);
  if (!s.risk || s.risk === "read") return undefined;
  if (isCommand(s.action)) return "ran";
  if (s.risk === "send_publish") return "sent";
  if (s.risk === "write_external" || s.risk === "credential") return "elsewhere";
  return copied.has(s.action) ? undefined : "here";
}

/**
 * What the runs `runIds` (and the helpers they started) did that going back leaves as it is. `copied(runId)` names the
 * actions whose changes that run kept copies of; steps in `except` (`<runId>:<stepId>`) go back through their own apps.
 */
export function staysDone(runs: Readonly<Record<string, Run | undefined>>, runIds: readonly string[], copied: (runId: string) => ReadonlySet<string>, except: ReadonlySet<string> = new Set()): Stay[] {
  const found = new Map<StayKind, Map<string, number>>();
  const seen = new Set<string>();
  const walk = (id: string, covered: ReadonlySet<string>) => {
    const run = runs[id];
    if (!run || seen.has(id)) return;
    seen.add(id);
    const add = (kind: StayKind, words: string) => {
      const title = clip(words);
      const group = found.get(kind) ?? new Map<string, number>();
      group.set(title, (group.get(title) ?? 0) + 1);
      found.set(kind, group);
    };
    if (run.cleared) add("gone", run.title);
    // A background command's step holds only its name: the run keeps what each one was.
    for (const t of run.bgTasks ?? []) add("ran", t.command);
    for (const s of run.steps) {
      const kind = except.has(`${id}:${s.id}`) || (s.title === BACKGROUND && !s.action && run.bgTasks?.length) ? undefined : kindOf(s, covered);
      if (kind) add(kind, (kind === "ran" && commandOf(s.input)) || s.title || "Something");
      for (const kid of [s.subRunId, ...(s.children ?? []).map((k) => k.subRunId)]) if (kid) walk(kid, covered);
    }
  };
  for (const id of runIds) walk(id, copied(id));
  return ORDER.flatMap((kind) => {
    const group = found.get(kind);
    return group ? [{ kind, titles: [...group].map(([t, n]) => (n > 1 ? `${t} (${n} times)` : t)) }] : [];
  });
}

/** Whether a run changed files or notes, which its copies would have covered: said when those copies are gone. */
export const changedFiles = (run: Run): boolean =>
  run.steps.some((s) => s.status === "ok" && !s.simulated && s.kind === "tool" && !!s.action && keepsCopy(s.action));
