// What a chat had in front of the model when it saves a note (D162): the words the person typed themself, and what its
// earlier turns read. Read from the host's own records of the chat and its runs, never from anything the model says.
import { runWasPrivate } from "../run-card";
import type { ConvItem, Run } from "../types";
import { webHostsSeen } from "./config";
import { toolsRead } from "./notebook";
import type { Who } from "./types";

/** How many turns back are looked at. */
export const HEARD_TURNS = 20;

type HeardRun = Pick<Run, "origin" | "steps" | "sources" | "context"> & Partial<Pick<Run, "triggerSource" | "mail" | "work" | "parentRunId" | "guard">>;

/** Was this turn started by the person's own message? Not a schedule, a hook, mail, a task, another app or another agent. */
const theirs = (r: HeardRun) => r.origin === "ui" && !r.triggerSource && !r.mail && !r.work && !r.parentRunId;

/** Attachments that carry someone's text into the chat. A page has an address, and is counted as a site. */
const CARRIES_TEXT = new Set(["file", "text", "doc", "terminal", "image", "chat", "run"]);
const attached = (i: Extract<ConvItem, { kind: "user" }>) => (i.attachments ?? []).filter((a) => !a.url && CARRIES_TEXT.has(a.kind)).map(() => "attachment");

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
/** The sites a run's sources name. */
export const sitesOf = (run: Pick<Run, "sources">) => webHostsSeen((run.sources ?? []).flatMap((s) => (s.url ? [hostOf(s.url)] : [])));

/** The parts of `Who` that say what this chat had heard and read when run `runId` saves. */
export function heardInChat(items: readonly ConvItem[], runs: ReadonlyMap<string, HeardRun>, runId: string, own: ReadonlySet<string>): Pick<Who, "said" | "earlier" | "tools"> {
  const said: string[] = [];
  const web: string[] = [];
  const tools: string[] = [];
  let here: string[] = [];
  let flagged = false;
  let hidden = false;
  // A user message and the run it started stand next to each other.
  const turns: { run: string; user?: Extract<ConvItem, { kind: "user" }> }[] = [];
  let user: Extract<ConvItem, { kind: "user" }> | undefined;
  for (const i of items) {
    if (i.kind === "user") user = i;
    else if (i.kind === "run") {
      turns.push({ run: i.runId, ...(user ? { user } : {}) });
      user = undefined;
      if (i.runId === runId) break;
    }
  }
  for (const t of turns.slice(-HEARD_TURNS)) {
    const run = runs.get(t.run);
    if (t.user && run && theirs(run)) said.push(t.user.text);
    const carried = t.user ? attached(t.user) : [];
    if (t.run === runId) {
      here = [...new Set([...(run ? toolsRead(run.steps, own) : []), ...carried])];
      break;
    }
    tools.push(...carried);
    if (!run) continue;
    web.push(...sitesOf(run));
    tools.push(...toolsRead(run.steps, own));
    flagged ||= run.guard?.flagged === true;
    hidden ||= runWasPrivate(run as Run);
  }
  const earlier = { ...(web.length ? { web: webHostsSeen(web) } : {}), ...(tools.length ? { tools: [...new Set(tools)] } : {}), ...(flagged ? { flagged } : {}), ...(hidden ? { private: true } : {}) };
  return { said, ...(here.length ? { tools: here } : {}), ...(Object.keys(earlier).length ? { earlier } : {}) };
}

/** The ids of the runs `heardInChat` reads. */
export const heardRunIds = (items: readonly ConvItem[]) => items.flatMap((i) => (i.kind === "run" ? [i.runId] : [])).slice(-HEARD_TURNS);
