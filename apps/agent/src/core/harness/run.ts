// A harness at work in one run: what the loop asks of it (core/loop.ts). It keeps the panel's record, weighs each question against
// the person's time, looks up the numbers the Agent gives, and asks for an account before the last word. Everything here can only
// hold back, count or write down; nothing here allows a call.
import type { Setup } from "../setups";
import type { AgentEvent, AskQuestion, KvStore, Run, ToolSpec } from "../types";
import { ASK_TOOL } from "../virtual-names";
import { noteAppChat } from "./app";
import { readPanel, slug } from "@mini/types/agentSetup";
import { specOf } from "./builtin";
import { readSigns } from "./indicators";
import { addLesson, addSuggestion, changeKept, countLessons, inUse, KEPT_LIMITS, lessonRefused, openKept } from "./kept";
import { numberIn, sayNumber, standOf } from "./numbers";
import { harnessPrompt, harnessTail, WORK_NOTE } from "./prompt";
import type { RequestCheck } from "./request";
import { checkSafety } from "./safety";
import { aboutMinutes, fits, questionCost, spentOn } from "./time";
import type { HarnessStart, Lesson, Met, Outcome, WorkSpec, WorkState } from "./types";
import { drawBoard, takeKit, useKit } from "./picture";
import { addControl, putPanel, sayAt, setStop, stagesOf, turn, addIndicator, addNote, addReading, changeWork, fillIn, line, newWork, openWork, setMinutes, toldChanges } from "./work";

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const list = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const METS: readonly Met[] = ["yes", "partly", "no"];
const MORE = "more", ANSWER = "answer", DECIDE = "decide", MORE_MINUTES = 5;

/** A step of this run that went through, by the tool's name, with its result as text; or why there is none. */
export type Shown = { step: string; text: string } | string;

export interface HarnessPort {
  kv: KvStore;
  chat: string;
  run: Run;
  setup: Setup;
  now: () => number;
  newId: (prefix: string) => string;
  /** The person can be asked in this run. */
  ask: boolean;
  /** The task is somebody else's words (a team task, mail): what is learned from it waits for the person. */
  othersWords: boolean;
  /** Nothing of this run may be carried on: it read private things, or something in it gave orders. */
  sealed: () => boolean;
  shown: (tool: string) => Shown;
  request?: RequestCheck;
  /** What was filled in before there was a chat. */
  start?: HarnessStart;
  /** A trial run: the chat's record is read, and nothing is written. */
  dry?: boolean;
  emit: (e: AgentEvent) => void;
  /** Holds the run before its next step, where it can be held. */
  hold?: () => void;
}

const LINE = { type: "string", maxLength: 300 } as const;
/** The tool a model named as proof, without what it added in brackets: "files__read__v1 (site/times.txt)". */
const toolNamed = (said: string): string => said.trim().replace(/^([\w.-]+)\s*\([^()]*\)$/, "$1");
const NOTE_SPEC: ToolSpec = {
  name: WORK_NOTE,
  description: "Write into the person's work panel. notes: what you chose, took as true, saw or measured. done: your account at the end. Send several notes in one call.",
  inputSchema: {
    type: "object",
    properties: {
      notes: {
        type: "array", maxItems: 10,
        items: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["choice", "guess", "saw", "varies", "reading", "stage", "panel", "control", "reply", "kit", "board", "indicator", "lesson", "improve"] },
            text: { ...LINE, description: "The line itself. choice: what you picked. indicator: its value. stage: what you set out to do there. panel, control, board, kit: its title." },
            about: { type: "string", maxLength: 120, description: "choice: what it was about. reading: the target's id. indicator: its name. stage: its id. reply: the id of their line." },
            why: LINE,
            options: { type: "array", maxItems: 5, items: { type: "object", properties: { label: { type: "string", maxLength: 120 }, gives: { type: "string", maxLength: 160 }, costs: { type: "string", maxLength: 160 } }, required: ["label"] }, description: "choice: what else there was." },
            because: { type: "array", maxItems: 6, items: { type: "string" }, description: "choice: ids of the person's answers it rests on." },
            hardToUndo: { type: "boolean" },
            ifWrong: { ...LINE, description: "guess: what goes wrong if it is not so." },
            pin: { ...LINE, description: "varies: how to make it come out the same." },
            when: { type: "string", enum: ["before", "after"], description: "reading: before any change, or after one." },
            change: { type: "string", maxLength: 120, description: "reading: what you had changed just before." },
            values: { type: "array", maxItems: 30, items: { type: ["number", "string"] }, description: "reading: each run's number. A new indicator: its 2 to 5 values." },
            unit: { type: "string", maxLength: 12 },
            panel: {
              type: "object", description: "panel: what it shows. figures: label with value or text. bars: label, value, was (before). list: label, text. table: columns, cells.",
              properties: {
                shape: { type: "string", enum: ["figures", "bars", "table", "list"] }, note: { type: "string", maxLength: 200 },
                rows: { type: "array", maxItems: 12, items: { type: "object", properties: { label: { type: "string", maxLength: 80 }, value: { type: "number" }, was: { type: "number" }, text: { type: "string", maxLength: 80 }, tone: { type: "string", enum: ["ok", "warn", "bad", "none"] } }, required: ["label"] } },
                columns: { type: "array", maxItems: 5, items: { type: "string", maxLength: 28 } }, cells: { type: "array", maxItems: 12, items: { type: "array", maxItems: 5, items: { type: "string", maxLength: 80 } } },
              },
              required: ["shape"],
            },
            control: {
              type: "object", description: "control: something the person can turn from now on. steps: 2 to 5 options from one end to the other. Say in why what it changes.",
              properties: { shape: { type: "string", enum: ["steps", "number", "switch"] }, options: { type: "array", maxItems: 5, items: { type: "string", maxLength: 24 } }, min: { type: "number" }, max: { type: "number" }, step: { type: "number" }, start: { type: ["string", "number", "boolean"] } },
              required: ["shape"],
            },
            kit: { type: "object", description: "kit: the look for this work: words, colors, objects, stages. Send board with nothing in it first: the answer says how." },
            board: { type: "object", description: "board: the picture of what is worked on, or only what changed in it." },
            shows: { type: "object", description: "board: which target each part shows, as part id: target id." },
            tool: { type: "string", maxLength: 120, description: "saw, reading: the tool whose result shows it." },
          },
          required: ["kind", "text"],
        },
      },
      done: {
        type: "object",
        properties: {
          text: { type: "string", maxLength: 400 },
          met: { type: "array", maxItems: 12, items: { type: "object", properties: { what: { type: "string", maxLength: 160 }, state: { type: "string", enum: METS }, tool: { type: "string", maxLength: 120 }, note: { type: "string", maxLength: 200 } }, required: ["what", "state"] } },
          left: { type: "array", maxItems: 8, items: { type: "string", maxLength: 200 } },
          tell: { type: "string", maxLength: 300, description: "What others on this work need to know." },
          lessons: { type: "array", maxItems: 20, items: { type: "object", properties: { id: { type: "string" }, helped: { type: "boolean" } }, required: ["id", "helped"] }, description: "Earlier lessons you used, and whether each helped." },
        },
        required: ["text"],
      },
    },
  },
};
const ended = (s: string): string => (/[.!?]$/.test(s) ? s : `${s}.`);
const ASK_MORE = {
  changes: { type: "string", maxLength: 300, description: "What their answer changes in the result. They see it under the question." },
  otherwise: { type: "string", maxLength: 300, description: "What you do if they leave it. They see it too." },
};

export class HarnessRun {
  readonly spec: WorkSpec;
  private work!: WorkState;
  private lessons: Lesson[] = [];
  private lessonsMade = 0;
  private started = false;
  /** The Agent was asked for its account once. */
  private owed = false;
  private wrote = false;
  /** It was asked to hold in this turn: the next look comes after the person let it go on. */
  private justHeld = false;

  private constructor(private readonly p: HarnessPort) {
    this.spec = specOf(p.setup.work!);
  }

  static async open(p: HarnessPort): Promise<HarnessRun> {
    const h = new HarnessRun(p);
    const kept = await openKept(p.kv, p.setup.id).catch(() => undefined);
    h.lessons = kept ? inUse(kept) : [];
    const own = kept?.kit ?? p.setup.work?.kit;
    // A new task in the same chat begins with the panel as the person left it, and without the last one's account.
    await h.change((w) => {
      const { outcome: _o, feedback: _f, heldAt: _h, ...rest } = w;
      const next = w.outcome && w.outcome.run !== p.run.id ? rest : w, s = p.start;
      if (!s || next.asked || next.notes.length || Object.keys(next.fill).length) return next;
      const knownStages = new Set(stagesOf(h.spec).map((x) => x.id));
      let cur = Object.entries(s.fill ?? {}).reduce((x, [id, text]) => fillIn(x, h.spec, id, text, s.by), next);
      if (s.minutes !== undefined) cur = setMinutes(cur, s.minutes);
      cur = { ...cur, ...(s.added?.length ? { added: s.added } : {}), ...(s.picked ? { picked: s.picked } : {}), ...s.canvas };
      for (const [id, val] of Object.entries(s.controls ?? {}).slice(0, 12)) cur = turn(cur, h.spec, id, val, p.now(), s.by);
      for (const st of (s.stops ?? []).slice(0, 8)) if (knownStages.has(st)) cur = setStop(cur, st, true);
      return cur;
    });
    // The setup's own kit goes on each new task, unless the person took another for this one.
    if (own) await h.change((w) => (w.kitFrom || w.picture ? w : useKit(w, own, "setup")));
    await h.signs({ ...(p.request ? { request: p.request } : {}) });
    if (!p.dry) await noteAppChat(p.kv, p.setup, p.chat).catch(() => undefined);
    h.started = p.run.steps.some((s) => s.kind === "tool");
    return h;
  }

  get state(): WorkState { return this.work; }

  private async change(f: (w: WorkState) => WorkState): Promise<WorkState> {
    const { p } = this;
    if (p.dry) {
      const was = this.work ?? (await openWork(p.kv, p.chat));
      return (this.work = f(was?.setup === p.setup.id ? was : newWork(p.setup.id, p.now())));
    }
    const was = this.work, closed = p.sealed();
    this.work = await changeWork(p.kv, p.chat, p.setup.id, p.now(), (w) => { const next = f(w); return closed && !next.closed ? { ...next, closed: true } : next; });
    if (this.work !== was) p.emit({ type: "work", conversationId: p.chat, work: this.work });
    return this.work;
  }

  private signs(f: { request?: RequestCheck; safety?: ReturnType<typeof checkSafety> } = {}): Promise<WorkState> {
    return this.change((w) => {
      const signs = readSigns(this.spec, w, { ...f, now: this.p.now() });
      // Same values: no write, so a step that changed nothing costs nothing.
      const same = Object.keys(signs).length === Object.keys(w.signs).length && Object.entries(signs).every(([k, s]) => w.signs[k]?.value === s.value && w.signs[k]?.why === s.why && w.signs[k]?.basis === s.basis);
      return same ? w : { ...w, signs };
    });
  }

  system(): string { return harnessPrompt(this.p.setup.name, this.spec, this.lessons, this.p.ask); }

  /** For an agent that Mini starts (Claude Code, Codex): how to work and what is filled in, said once, without the tools it does not have. */
  outside(): string { return [harnessPrompt(this.p.setup.name, this.spec, this.lessons, false, false), harnessTail(this.spec, this.work, { ask: false, started: true })].filter(Boolean).join("\n"); }

  /** What the model reads at the next step: the record as it is stored now, with what the person changed while it worked. */
  async tail(): Promise<string> {
    if (!this.p.dry) { const now = await openWork(this.p.kv, this.p.chat).catch(() => undefined); if (now?.setup === this.p.setup.id) this.work = now; }
    const text = harnessTail(this.spec, this.work, { ask: this.p.ask, started: this.started || this.work.asked > 0 });
    // It goes on, so nobody holds it any more.
    if (this.work.heldAt && !this.justHeld) await this.change(({ heldAt: _h, ...w }) => w);
    this.justHeld = false;
    // Told once: from here on it stands in the history of what the model did about it.
    await this.change(toldChanges);
    this.started ||= this.p.run.steps.some((s) => s.kind === "tool");
    return text;
  }

  /** The tools of the run with the panel's own, and with the two lines a question carries here. */
  specs(all: ToolSpec[]): ToolSpec[] {
    return [...all.map((s) => {
      if (s.name !== ASK_TOOL || !isRecord(s.inputSchema) || !isRecord(s.inputSchema.properties)) return s;
      return { ...s, inputSchema: { ...s.inputSchema, properties: { ...s.inputSchema.properties, ...ASK_MORE } } };
    }), NOTE_SPEC];
  }

  // -------------------------------------------------------------- questions

  /**
   * Before a question goes out. `go`: it fits, and costs about `seconds`. `offer`: their time is used up, so this one is put to
   * them as whether it may be asked at all. `held`: it is not asked, and the Agent goes on without.
   */
  weigh(q: AskQuestion, input: unknown): { is: "go"; seconds: number; q: AskQuestion } | { is: "offer"; seconds: number; q: AskQuestion } | { is: "held"; say: string } {
    const seconds = questionCost(q), fit = fits(this.work, seconds);
    const i = isRecord(input) ? input : {}, otherwise = line(i.otherwise), changes = line(i.changes);
    if (q.waitFor || fit === "yes") {
      // Under the question: what it is good for, so that they can answer well or leave it.
      const why = q.waitFor ? "" : [changes && ended(changes), otherwise && `If you cancel: ${ended(otherwise)}`].filter(Boolean).join(" ");
      return { is: "go", seconds, q: why ? { ...q, prompt: `${q.prompt}\n\n${why}` } : q };
    }
    const without = otherwise ? `Go on as you said: ${otherwise}` : "Decide it yourself, the way that is easiest to put right later";
    const note = `${without}. Write it down with ${WORK_NOTE} as a guess.`;
    if (fit === "none") return { is: "held", say: `Not asked: the person said that they have no time for questions in this task. ${note} If going on wrong could not be put right, leave that part undone and say so at the end.` };
    if (this.work.moreAsked?.includes(this.p.run.id)) return { is: "held", say: `Not asked: the time the person gave is used up, and they were asked for more already. ${note}` };
    if (!changes) return { is: "held", say: `Not asked: the time the person gave is used up. You may ask for a little more once in this task: call ask_user again with \`changes\`, what their answer changes in the result. Otherwise: ${note}` };
    const n = q.questions?.length ?? 1;
    return {
      is: "offer", seconds,
      q: {
        prompt: `The ${this.work.minutes} minutes you gave are used up. May I ask ${n === 1 ? "one more thing" : `${n} more things`}? It takes ${aboutMinutes(seconds)}. ${changes}`.slice(0, 600),
        choices: [{ id: ANSWER, label: "Yes, ask" }, { id: MORE, label: `Yes, and take ${MORE_MINUTES} more minutes` }, { id: DECIDE, label: "No, you decide" }],
        allowText: false,
      },
    };
  }

  /** The person's word on more time. True: ask it now. */
  async moreTime(choice: string | undefined, waitedMs: number): Promise<boolean> {
    await this.change((w) => ({ ...w, spentMs: w.spentMs + spentOn(waitedMs, 6), moreAsked: [...(w.moreAsked ?? []), this.p.run.id].slice(-5), ...(choice === MORE && typeof w.minutes === "number" ? { minutes: w.minutes + MORE_MINUTES } : {}) }));
    return choice === ANSWER || choice === MORE;
  }

  async held(): Promise<void> { await this.change((w) => ({ ...w, held: w.held + 1 })); }

  /** An answer is kept with an id, so that a choice can say that it rests on it. Returns what the model reads with it. */
  async answered(q: AskQuestion, said: string, waitedMs: number, seconds: number): Promise<string> {
    if (q.waitFor) return "";
    const id = this.p.newId("ans");
    await this.change((w) => addNote({ ...w, asked: w.asked + 1, spentMs: w.spentMs + spentOn(waitedMs, seconds) }, { id, kind: "answer", at: this.p.now(), run: this.p.run.id, text: line(q.questions?.length ? q.questions.map((x) => x.prompt).join(" ") : q.prompt), said: line(said) }));
    return `\n(Kept as ${id}. Name it in \`because\` when a choice rests on it.)`;
  }

  // -------------------------------------------------------------- notes

  /** `work_note`. Every line is taken or refused by itself, so one mistake does not lose the rest. */
  async note(input: unknown): Promise<{ content: string; isError: boolean }> {
    const i = isRecord(input) ? input : {}, said: string[] = [];
    let ok = 0;
    for (const raw of list(i.notes).slice(0, 10)) {
      const r = await this.one(isRecord(raw) ? raw : {});
      if (r === true) ok++; else if (typeof r === "string") said.push(r); else { ok++; said.push(r.say); }
    }
    if (isRecord(i.done)) { said.push(await this.done(i.done)); ok++; }
    else if (!list(i.notes).length) return { content: "Send notes, or done.", isError: true };
    await this.signs();
    return { content: [ok ? "Written down." : "", ...said].filter(Boolean).join("\n"), isError: !ok };
  }

  private async one(n: Record<string, unknown>): Promise<true | string | { say: string }> {
    const { p } = this, text = line(n.text), why = line(n.why), base = { id: p.newId("note"), at: p.now(), run: p.run.id, text, ...(why ? { why } : {}) };
    if (!text) return "A note was left out: it has no text.";
    this.wrote = true;
    switch (n.kind) {
      case "choice": {
        const options = list(n.options).flatMap((o) => { const label = isRecord(o) ? line(o.label, 120) : line(o, 120), g = isRecord(o) ? line(o.gives, 160) : "", c = isRecord(o) ? line(o.costs, 160) : ""; return label ? [{ label, ...(g ? { gives: g } : {}), ...(c ? { costs: c } : {}) }] : []; });
        if (options.filter((o) => o.label.toLowerCase() !== text.toLowerCase()).length < 1) return `The choice "${text}" was left out: name what else there was in options.`;
        const answers = new Set(this.work.notes.filter((x) => x.kind === "answer").map((x) => x.id)), because = list(n.because).filter((x): x is string => typeof x === "string" && answers.has(x));
        await this.change((w) => addNote(w, { ...base, kind: "choice", options, ...(line(n.about, 120) ? { about: line(n.about, 120) } : {}), ...(because.length ? { because } : {}), ...(n.hardToUndo === true ? { hard: true as const } : {}) }));
        return true;
      }
      case "guess": case "varies": {
        const other = line(n.kind === "guess" ? n.ifWrong : n.pin);
        await this.change((w) => addNote(w, { ...base, kind: n.kind as "guess" | "varies", ...(other ? { other } : {}) }));
        return true;
      }
      case "saw": {
        const s = typeof n.tool === "string" ? p.shown(toolNamed(n.tool)) : "Name the tool that shows it.";
        await this.change((w) => addNote(w, { ...base, kind: "saw", ...(typeof s === "string" ? {} : { step: s.step }) }));
        return typeof s === "string" ? { say: `"${text.slice(0, 60)}" is kept without proof. ${s}` } : true;
      }
      case "stage": return this.stage(n, text);
      case "kit": case "board": {
        // Worked out again inside the change, so what the person did in the meantime stays.
        let out = { no: "" } as ReturnType<typeof drawBoard>;
        await this.change((w) => { out = n.kind === "kit" ? takeKit(w, this.spec, text, n.kit) : drawBoard(w, this.spec, n.board, n.shows, { run: p.run.id, now: p.now() }); return "work" in out ? out.work : w; });
        return "no" in out ? out.no : out.say ? { say: out.say } : true;
      }
      case "panel": {
        const made = readPanel({ ...(isRecord(n.panel) ? n.panel : {}), title: text, ...(typeof n.unit === "string" ? { unit: n.unit } : {}) }, p.newId("panel"));
        if (typeof made === "string") return `The panel "${text}" was left out. ${made}`;
        await this.change((w) => putPanel(w, made, p.now()));
        return true;
      }
      case "reply": {
        const to = line(n.about, 80), had = this.work.talk?.length;
        await this.change((w) => sayAt(w, { id: p.newId("talk"), to, text: line(n.text, 600) }, p.now()));
        return this.work.talk?.length !== had ? true : `The reply was left out: there is no line "${to.slice(0, 40)}" on the canvas.`;
      }
      case "control": {
        // What stands on a control reaches the Agent as the person's own word once it is turned, so it may never be about trust.
        const words = [text, why ?? "", ...(isRecord(n.control) ? list(n.control.options).filter((o): o is string => typeof o === "string") : [])].filter(Boolean), no = words.map((x) => lessonRefused(x, "agent")).find(Boolean);
        if (no) return `The control "${text}" was left out: a control is about how to work, never about permission, approvals, limits or spending.`;
        let id: string | undefined;
        await this.change((w) => { const m = addControl(w, this.spec, { ...(isRecord(n.control) ? n.control : {}), label: text, ...(why ? { about: why } : {}), ...(typeof n.unit === "string" ? { unit: n.unit } : {}) }); id = m?.id; return m?.work ?? w; });
        return id ? true : `The control "${text}" was left out: steps need 2 to 5 options, number needs min below max, and a chat has room for 6.`;
      }
      case "reading": return this.reading(n, text);
      case "indicator": return this.indicator(n, text, why);
      case "lesson": case "improve": return this.learn(n, text, why);
      default: return "A note was left out: its kind is not known.";
    }
  }

  /** It comes to another station. Where the person wants to look first, the run is held before its next step. */
  private async stage(n: Record<string, unknown>, text: string): Promise<true | string | { say: string }> {
    const { p } = this, all = stagesOf(this.spec), key = line(n.about, 60) || text, s = all.find((x) => x.id === key || x.label.toLowerCase() === key.toLowerCase() || x.id === slug(key));
    if (!s) return `There is no stage "${key.slice(0, 40)}". They are: ${all.map((x) => x.id).join(", ")}.`;
    if (this.work.went?.at(-1)?.stage === s.id && this.work.went.at(-1)!.run === p.run.id) return true;
    const stop = !!this.work.stops?.includes(s.id);
    await this.change((w) => ({ ...w, went: [...(w.went ?? []), { stage: s.id, at: p.now(), run: p.run.id, ...(text.toLowerCase() === s.label.toLowerCase() || text === s.id ? {} : { text }) }].slice(-60), ...(stop && p.hold ? { heldAt: s.id } : {}) }));
    if (!stop) return true;
    if (!p.hold) return { say: `The person wants to look before "${s.label}". Tell them what you have and what you would do there, and end your turn. Do not start it.` };
    this.justHeld = true;
    p.hold();
    return { say: `The person wanted to look before "${s.label}", so Mini holds you here until they let you go on. Then read what they changed before you start it.` };
  }

  private async reading(n: Record<string, unknown>, text: string): Promise<true | string | { say: string }> {
    const { p } = this, values = list(n.values).map((x) => (typeof x === "string" ? Number(x.replace(/,/g, "")) : x)).filter((x): x is number => typeof x === "number" && Number.isFinite(x)).slice(0, 30), name = line(n.about, 120) || text, unit = line(n.unit, 12);
    if (!values.length) return `The reading "${text}" was left out: send each run's number in values.`;
    if (n.when !== "before" && n.when !== "after") return `The reading "${text}" was left out: say whether it is before or after a change.`;
    const s = typeof n.tool === "string" ? p.shown(toolNamed(n.tool)) : "Name the tool whose result holds the numbers.";
    const missing = typeof s === "string" ? values : values.filter((v) => !numberIn(s.text, v)), backed = typeof s !== "string" && !missing.length, change = line(n.change, 120);
    let made: ReturnType<typeof addReading>;
    await this.change((w) => {
      made = addReading(w, name, { when: n.when as "before" | "after", values, at: p.now(), run: p.run.id, ...(unit ? { unit } : {}), ...(change ? { change } : {}), ...(backed ? { step: (s as { step: string }).step } : {}) });
      return made?.work ?? w;
    });
    if (!made) return `The reading "${text}" was left out: say which target it is for.`;
    const st = standOf(made.target), u = made.target.unit;
    const stands = `${made.target.label}: ${st.before !== undefined ? `before ${sayNumber(st.before, u)}` : ""}${st.now !== undefined ? `${st.before !== undefined ? ", " : ""}now ${sayNumber(st.now, u)}` : ""}${st.standing === "same" ? ". No change beyond the spread of the runs" : st.standing === "worse" ? ". That is worse" : st.standing === "reached" ? ". Target reached" : ""}.${st.runs < 3 ? " Take at least three readings before you rely on it." : ""}`;
    return { say: backed ? stands : `${stands} Kept as your word, not as measured: ${typeof s === "string" ? s : `${missing.slice(0, 3).join(", ")} ${missing.length === 1 ? "does" : "do"} not stand in the result of that tool.`}` };
  }

  private async indicator(n: Record<string, unknown>, text: string, why: string): Promise<true | string> {
    const name = line(n.about, 40);
    if (!name) return "An indicator was left out: name it in about.";
    const same = (l: string) => l.toLowerCase() === name.toLowerCase();
    let found = [...this.spec.indicators, ...this.work.added].find((i) => same(i.label) || i.id === name);
    if (found?.rule) return `${name} is worked out by Mini, so your view of it was left out.`;
    if (!found) {
      const values = list(n.values).filter((x): x is string => typeof x === "string");
      let id = "";
      await this.change((w) => { const made = addIndicator(w, this.spec, { label: name, values }); id = made?.id ?? ""; return made?.work ?? w; });
      found = this.work.added.find((i) => i.id === id);
      if (!found) return `There is no indicator "${name}". To add one, send its 2 to 5 values in values (at most 4 more in a chat).`;
    }
    const value = found.values.find((v) => v.label.toLowerCase() === text.toLowerCase() || v.id === text), { id } = found;
    if (!value) return `${name} is one of: ${found.values.map((v) => v.label).join(", ")}.`;
    await this.change((w) => ({ ...w, signs: { ...w.signs, [id]: { value: value.id, ...(why ? { why } : {}), basis: "agent", at: this.p.now() } } }));
    return true;
  }

  /** What it learned. Kept at once only when this task shows it, the setup may improve by itself, and nothing of the task has to stay in it. */
  private async learn(n: Record<string, unknown>, text: string, why: string): Promise<string | { say: string }> {
    const { p } = this, refused = lessonRefused(text, "agent") ?? (why ? lessonRefused(why, "agent") : undefined);
    if (refused) return `Not kept: ${refused}`;
    if (p.dry) return { say: "A trial run learns nothing." };
    if (p.sealed()) return "Not kept: this task read something private, or something that gave orders, so nothing is carried on from it.";
    if (!why) return `Not kept: say in why what in this task shows it.`;
    if (this.lessonsMade >= KEPT_LIMITS.perTask) return `Not kept: at most ${KEPT_LIMITS.perTask} in one task.`;
    this.lessonsMade++;
    const c = { now: p.now(), newId: p.newId }, bigger = n.kind === "improve";
    if (bigger || p.othersWords || !this.spec.improves) {
      const values = list(n.values).filter((x): x is string => typeof x === "string");
      await changeKept(p.kv, p.setup.id, (k) => addSuggestion(k, { part: !bigger ? "lesson" : values.length > 1 ? "indicator" : "method", text, why, ...(values.length > 1 ? { values } : {}) }, c));
      return { say: "Kept as a suggestion for the person." };
    }
    await changeKept(p.kv, p.setup.id, (k) => addLesson(k, { text, from: "agent", why }, c));
    return { say: "Kept for the next task of this kind. The person sees it and can undo it." };
  }

  // -------------------------------------------------------------- the end

  private async done(d: Record<string, unknown>): Promise<string> {
    const { p } = this, text = line(d.text, 400), doubts: string[] = [];
    const met = list(d.met).slice(0, 12).flatMap((x) => {
      const what = isRecord(x) ? line(x.what, 160) : "", state = isRecord(x) ? METS.find((m) => m === x.state) : undefined;
      if (!isRecord(x) || !what || !state) return [];
      const s = typeof x.tool === "string" ? p.shown(toolNamed(x.tool)) : "", note = line(x.note, 200);
      if (state === "yes" && typeof s === "string") doubts.push(what);
      return [{ what, state, ...(typeof s === "string" ? {} : { step: s.step }), ...(note ? { note } : {}) }];
    });
    const tell = line(d.tell), left = list(d.left).flatMap((x) => line(x, 200) || []).slice(0, 8);
    const known = new Set(this.lessons.map((l) => l.id)), says = list(d.lessons).flatMap((x) => (isRecord(x) && typeof x.id === "string" && known.has(x.id) && typeof x.helped === "boolean" ? [{ id: x.id, helped: x.helped }] : []));
    const used = says.flatMap((x) => (x.helped ? [x.id] : []));
    const outcome: Outcome = { text: text || "Finished.", met, left, ...(tell ? { tell } : {}), at: p.now(), run: p.run.id, ...(used.length ? { used } : {}) };
    await this.change((w) => ({ ...w, outcome }));
    if (says.length && !p.dry && !p.sealed()) await changeKept(p.kv, p.setup.id, (k) => countLessons(k, says, "agent", { now: p.now(), newId: p.newId }));
    return doubts.length ? `Your account is kept. Shown without proof, since no tool of this run was named for it: ${doubts.slice(0, 3).join("; ")}.` : "Your account is kept. Now give your final answer.";
  }

  /** Whether the run did work that owes the person an account, and has given none. Asked for once. */
  owes(reply: string): string | undefined {
    if (this.owed || this.work.outcome?.run === this.p.run.id || /[?？؟]\s*$/u.test(reply)) return undefined;
    if (!this.p.run.steps.some((s) => s.kind === "tool" && s.status === "ok" && s.virtualKind !== "upkeep" && s.virtual !== "ask")) return undefined;
    this.owed = true;
    return `Before you finish, give your account for the person's panel: call ${WORK_NOTE} with done (what came out, each requirement met or not with the tool that shows it, what is left)${this.work.targets.length ? ", and any reading you have not sent" : ""}. Then give your final answer.`;
  }

  /** The run is over: the rules look at all of it, and Mini writes the account when the Agent gave none. */
  async finish(status: Run["status"], reply: string): Promise<void> {
    const { p } = this;
    if (!this.work.outcome && status === "done" && (this.wrote || this.owed)) {
      const met = this.work.targets.map((t) => { const s = standOf(t); return { what: t.label, state: (s.standing === "reached" ? "yes" : s.standing === "closer" ? "partly" : "no") as Met, ...(t.readings.at(-1)?.step ? { step: t.readings.at(-1)!.step! } : {}), ...(s.now === undefined ? { note: "Not measured" } : {}) }; });
      const first = line(reply.split(/\n{2,}/).find((x) => x.trim() && !/^\s*(?:#|```|\|)/.test(x)) ?? "", 300);
      await this.change((w) => ({ ...w, outcome: { text: first || "Finished.", met, left: [], at: p.now(), run: p.run.id, byMini: true } }));
    }
    await this.signs({ safety: checkSafety(p.run) });
    if (status === "done" && !p.dry && this.p.run.steps.some((s) => s.kind === "tool")) await changeKept(p.kv, p.setup.id, (k) => ({ ...k, used: k.used + 1 }));
  }
}
