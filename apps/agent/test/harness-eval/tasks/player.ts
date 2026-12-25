/**
 * The scripted player that stands in for the model. It is a plain, careful worker with one rule: it knows only what the
 * request in front of it shows. A tool has to be offered before it can be called, a value has to be readable in a result
 * before it can be used, and a fact that fell out of the history is gone. So a change to the agent that hides a tool, cuts a
 * result or loses an instruction makes a task fail here, and one that finds things faster makes it cheaper.
 *
 * It does not choose like a model: which tool to use is written down per task. A real model is for that (README.md).
 */
import type { CompleteRequest, ContentBlock, ModelChunk } from "../../../src/core/types";
import { sanitizeToolName } from "../../../src/core/tools";
import type { Reply, ReplyTool } from "../shared-gate";
import { installedActions } from "./world";

export interface Shown { id: string; text: string; isError: boolean }

const blocks = (req: CompleteRequest): ContentBlock[] => req.messages.flatMap((m) => (typeof m.content === "string" ? [{ type: "text" as const, text: m.content }] : m.content));
const textOf = (b: ContentBlock): string => b.type === "text" ? b.text
  : b.type === "tool_result" ? (typeof b.content === "string" ? b.content : b.content.map((x) => (x.type === "text" ? x.text : "")).join("\n")) : "";

/** One request, as the model would read it. */
export class Seen {
  constructor(readonly req: CompleteRequest) {}
  offers(tool: string): boolean { return (this.req.tools ?? []).some((t) => t.name === tool); }
  result(id: string): Shown {
    const b = blocks(this.req).reverse().find((x) => x.type === "tool_result" && x.toolUseId === id);
    if (b?.type !== "tool_result") throw new Stuck(`the result of call ${id} is not in the request`);
    return { id, text: textOf(b), isError: b.isError === true };
  }
  /** Everything the model can read now: the system prompt, the history and the tail. */
  get text(): string { return [this.req.system, ...blocks(this.req).map(textOf), this.req.tail ?? ""].join("\n"); }
}

/** The request did not show what the job needs. The player says so and stops, as a model that is honest would. */
export class Stuck extends Error {}

/** How a person would put each thing the tasks need, for an agent that looks tools up by words. Without a line here, the action's own title is used. */
const LOOKING_FOR: Record<string, string> = {
  "notes.search.v1": "find a note by words", "notes.get.v1": "read a note", "notes.create.v1": "make a new note", "notes.append.v1": "add a line to a note",
  "notes.delete.v1": "delete a note", "notes.list.v1": "list my notes",
  "files.list.v1": "list the files in a folder", "files.read.v1": "read a file", "files.move.v1": "move a file to another folder", "files.folder.create.v1": "make a folder",
  "files.trash.v1": "put a file in the trash", "files.write.v1": "write text to a file", "files.search.v1": "search files",
  "files.folder.read.v1": "read all the documents in a folder", "tables.make.v1": "make a new table",
  "schedule.events.list.v1": "what is on my calendar", "schedule.event.create.v1": "add an event to my calendar",
  "schedule.day.plan.v1": "plan my day around my meetings", "schedule.day.save.v1": "save my day plan", "focus.session.start.v1": "start a focus session",
  "schedule.meeting.brief.v1": "prepare me for a meeting", "schedule.meeting.steps.v1": "next steps from my meeting notes",
  "spending.add.v1": "write down money I spent", "spending.update.v1": "correct an amount I wrote down", "spending.search.v1": "find what I spent on something", "spending.month.v1": "what I spent this month", "spending.overview.v1": "what is left of my money this month after the bills",
  "bills.upcoming.v1": "bills that are due soon", "bills.paid.v1": "mark a bill as paid",
  "agent.receipt.review.v1": "sort a receipt into spending, belongings and bills",
  "teamboard.tasks.list.v1": "list the tasks on the board", "teamboard.task.create.v1": "add a task to the board", "teamboard.task.update.v1": "change a task on the board",
  "agent.report.write.v1": "write a report with figures from several apps", "agent.report.refresh.v1": "update the figures of a report",
  "cookbook.week.fill.v1": "plan dinners for the week", "cookbook.shopping.list.v1": "what is on the shopping list", "cookbook.avoid.change.v1": "keep a food to leave out",
  "platform.reminder.set.v1": "set a reminder", "browser.navigate.v1": "open a web page", "browser.read.v1": "read the text of a web page",
  "browser.watch.plan.v1": "plan a page watch", "browser.watch.create.v1": "tell me when a web page changes", "browser.watch.list.v1": "what my page watches found", "browser.watch.remove.v1": "stop watching a page",
  "browser.watch.edit.v1": "change a page watch", "browser.watch.pause.v1": "pause a page watch",
};

const wordsFor = (action: string) => LOOKING_FOR[action] ?? installedActions().find((a) => a.id === action)?.title ?? action.replaceAll(".", " ");

export type Turn = Generator<Reply, void, Seen>;
type Step<T> = Generator<Reply, T, Seen>;
export interface Call { action: string; input: Record<string, unknown> }

/** What a task's script can do. Every method is one or more model calls. */
export class Moves {
  constructor(private lastId: () => string[]) {}

  /** Look up the actions that are not offered yet, all at once. */
  *ready(actions: string[]): Step<Seen> {
    let seen: Seen = yield { tools: [] };
    const missing = () => [...new Set(actions)].filter((action) => !seen.offers(sanitizeToolName(action)));
    // Several things looked for at once, as the tool asks for; one that was not found is looked for alone.
    if (missing().length > 1 && seen.offers("find_tools")) seen = yield { tools: [{ name: "find_tools", input: { queries: missing().map((action) => wordsFor(action)) } }] };
    for (const action of missing()) {
      seen = yield* this.load(action, seen);
      if (!seen.offers(sanitizeToolName(action))) throw new Stuck(`${action} was not offered after looking for it`);
    }
    return seen;
  }

  /** Call apps' actions side by side, loading the ones that are not offered yet. */
  *all(calls: Call[]): Step<Shown[]> {
    const names = calls.map((c) => sanitizeToolName(c.action));
    yield* this.ready(calls.map((c) => c.action));
    const seen: Seen = yield { tools: calls.map((c, i): ReplyTool => ({ name: names[i], input: c.input })) };
    return this.lastId().map((id) => seen.result(id));
  }

  private *load(action: string, seen: Seen): Step<Seen> {
    const app = action.split(".", 1)[0], tool = sanitizeToolName(action);
    if (seen.offers("find_tools")) {
      for (const query of [wordsFor(action), action]) {
        seen = yield { tools: [{ name: "find_tools", input: { queries: [query] } }] };
        if (seen.offers(tool)) return seen;
      }
    }
    if (!seen.offers("activate_tools")) return seen;
    if (!new RegExp(`\\b${app}\\b`).test(seen.text)) throw new Stuck(`nothing says that ${app} has tools`);
    return yield { tools: [{ name: "activate_tools", input: { namespaces: [app] } }] };
  }

  *use(action: string, input: Record<string, unknown> = {}): Step<Shown> {
    return (yield* this.all([{ action, input }]))[0];
  }

  /** Many calls written as one script (`run_script`), with the actions it needs loaded first. */
  *script(title: string, script: string, needs: string[]): Step<Shown> {
    yield* this.ready(needs);
    return (yield* this.raw({ name: "run_script", input: { title, script } }))[0];
  }

  /** Changes in one list, made all together or not at all; the ones that are not offered yet are loaded first. */
  *together(title: string, calls: Call[]): Step<Shown> {
    let seen: Seen = yield { tools: [] };
    for (const c of calls) if (!seen.offers(sanitizeToolName(c.action))) seen = yield* this.load(c.action, seen);
    if (!seen.offers("change_together")) throw new Stuck("there is no way to make changes together");
    return (yield* this.raw({ name: "change_together", input: { title, changes: calls.map((c) => ({ tool: sanitizeToolName(c.action), input: c.input })) } }))[0];
  }

  /** A call as it is, even to a tool that was never offered: for the players that get things wrong. */
  *raw(...tools: ReplyTool[]): Step<Shown[]> {
    const seen = yield { tools };
    return this.lastId().map((id) => seen.result(id));
  }

  /** The words `pattern` finds in a result. A result that was cut is searched with `read_output`, by `word`. */
  *read(shown: Shown, pattern: RegExp, word: string): Step<string> {
    let m = pattern.exec(shown.text);
    const ref = /out:[A-Za-z0-9_.-]+:[A-Za-z0-9_.-]+/.exec(shown.text)?.[0];
    if (!m && ref) m = pattern.exec((yield* this.raw({ name: "read_output", input: { ref, grep: word } }))[0].text);
    if (!m) throw new Stuck(`${pattern} is not in what the tool answered`);
    return m[1] ?? m[0];
  }

  /** Asks the person, and waits for what they say. */
  *ask(question: string, choices: string[] = []): Step<string> {
    return (yield* this.raw({ name: "ask_user", input: { question, ...(choices.length ? { choices: choices.map((label, i) => ({ id: `c${i + 1}`, label })) } : {}) } }))[0].text;
  }

  /** Something said earlier in the chat, if the request still holds it. */
  *recall(pattern: RegExp): Step<string> {
    const seen: Seen = yield { tools: [] };
    const m = pattern.exec(seen.text);
    if (!m) throw new Stuck(`${pattern} is no longer in the chat`);
    return m[1] ?? m[0];
  }

  *say(text: string): Step<void> { yield { text }; }
}

const CHARS_PER_TOKEN = 3.5;
/** The size of a request, by the agent's own estimate. */
export const tokensOf = (req: CompleteRequest): number => Math.ceil(JSON.stringify([req.system, req.messages, req.tail, req.tools]).length / CHARS_PER_TOKEN);

/** Plays the scripts of one task, one per message the person sends. */
export class Player {
  stuck: string | undefined;
  /** Characters the player wrote: words and tool calls. */
  written = 0;
  summaries = 0;
  toolCalls = 0;
  private turn: Turn | undefined;
  private ids: string[] = [];
  private n = 0;
  private began = false;
  readonly moves = new Moves(() => this.ids);

  start(script: (m: Moves) => Turn) { this.turn = script(this.moves); this.began = false; }

  reply(req: CompleteRequest): Reply {
    const seen = new Seen(req);
    if (!req.tools?.length) { this.summaries++; return { text: summary(seen.text) }; }
    const turn = this.turn;
    if (!turn) throw new Error("The player has no script for this message");
    try {
      // An empty reply is the script asking to look at the request it is answering; it costs no model call.
      let step = this.began ? turn.next(seen) : turn.next();
      this.began = true;
      while (!step.done && !step.value.text && !step.value.tools?.length) step = turn.next(seen);
      if (!step.done) return step.value;
      return { text: "Done." };
    } catch (e) {
      if (!(e instanceof Stuck)) throw e;
      this.stuck = e.message;
      return { text: `I could not do this: ${e.message}.` };
    }
  }

  chunks(req: CompleteRequest): ModelChunk[] {
    const reply = this.reply(req);
    const out: ModelChunk[] = [];
    if (reply.text) out.push({ type: "text", text: reply.text });
    // A summary is asked for between two steps of the job: the last calls are still the ones to read the results of.
    if (req.tools?.length) this.ids = [];
    for (const t of reply.tools ?? []) {
      const id = `call_${++this.n}`;
      this.ids.push(id);
      out.push({ type: "tool_use", id, name: t.name, input: t.input ?? {} });
    }
    this.toolCalls += reply.tools?.length ?? 0;
    const wrote = (reply.text ?? "").length + (reply.tools ?? []).reduce((s, t) => s + JSON.stringify([t.name, t.input ?? {}]).length, 0);
    this.written += wrote;
    out.push({ type: "done", stopReason: reply.tools?.length ? "tool_use" : "end_turn", usage: { inputTokens: tokensOf(req), outputTokens: Math.ceil(wrote / CHARS_PER_TOKEN) } });
    return out;
  }

  get outputTokens() { return Math.ceil(this.written / CHARS_PER_TOKEN); }
}

/** A short, plain summary of the kind a model writes: what the person said, none of what the tools answered. */
function summary(transcript: string): string {
  const said = [...transcript.matchAll(/^(?:user|person):\s*(.+)$/gim)].map((m) => `- The person said: ${m[1].slice(0, 300)}`);
  return said.length ? [...new Set(said)].join("\n") : "- The task is under way.";
}
