// A setup for Mini's Agent that an app brings: how the Agent works on one kind of task, with the app's page as its screen
// (docs/design/agent-harnesses.md, "Made in Builder"). The app holds the setup as data:
//
//   <script type="application/json" data-mini-setup>{ "name": "Speed work", "about": "…", "method": "…", "fill": [ … ], "indicators": [ … ] }</script>
//
// The package gains one read-only action (`<ns>.agent-setup.v1`) that answers with it. The person adds the setup in the Agent, where
// they read what it says first. The page gets `mini.work`: it starts the Agent on it, shows what the Agent writes in the work panel, and
// fills in the boxes. It reaches only the chat that works by this app's own setup, and no word that was said there: the Agent holds it to
// that (apps/agent/src/core/harness/app.ts), and nothing here is trusted for it.
//
// Pure: no DOM at module level, no Preact. `bootAgentWork` is serialised with `toString()`, so it references nothing outside its body.
import { AGENT_WORK_GET, AGENT_WORK_SET, type AgentSetupOffer, type AppWork, readOffer } from "@mini/types/agentSetup";
import { attrsOf } from "./look";
import type { SendAnswer } from "./sends";

export const SETUP_ATTR = "data-mini-setup";
/** `mini.work` as a call or a test, never `somemini.work`. */
export const WORK_USE = /(?<![\w$.])mini\s*\.\s*work(?![\w$])/;
export const agentSetupActionId = (ns: string): string => `${ns}.agent-setup.v1`;
/** What an app with a setup may ask of the Agent: its own work, and nothing else. */
export const AGENT_WORK_IDS: readonly string[] = [AGENT_WORK_GET, AGENT_WORK_SET];

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;

/** The setup an app's page holds, and what is wrong with it, written for the model. */
export function readAgentSetup(html: string): { setup?: AgentSetupOffer; problems: { at: number; message: string }[] } {
  const problems: { at: number; message: string }[] = [];
  let setup: AgentSetupOffer | undefined, seen = 0;
  for (const m of html.matchAll(SCRIPT_RE)) {
    if (!attrsOf(m[1] ?? "").has(SETUP_ATTR)) continue;
    const at = m.index ?? 0, bad = (message: string) => { problems.push({ at, message: `The Agent setup ${message}` }); };
    if (++seen > 1) { bad("is there twice. An app brings one."); continue; }
    let raw: unknown;
    try { raw = JSON.parse(m[2] ?? ""); } catch { bad("is not valid JSON. Write one object, with no comments."); continue; }
    const read = readOffer(raw);
    if ("error" in read) { bad(`cannot be read. ${read.error}`); continue; }
    const asked = raw as { fill?: unknown; indicators?: unknown; stages?: unknown; controls?: unknown };
    // A box or an indicator that was left out would be missing on the page without a word, so it is said here.
    if (Array.isArray(asked.fill) && asked.fill.length > read.spec.fill.length) bad(`has ${asked.fill.length - read.spec.fill.length} boxes that cannot be read. Each needs a label and a role: focus, target, must, quality, keep, remember, doubt, stop or direction; at most 12.`);
    if (Array.isArray(asked.indicators) && asked.indicators.length > read.spec.indicators.length) bad(`has ${asked.indicators.length - read.spec.indicators.length} indicators that cannot be read. Each is { "rule": "targets" } (or request, known, steady, proof, security, guesses), or has a label and 2 to 5 values; at most 8.`);
    if (Array.isArray(asked.stages) && asked.stages.length > (read.spec.stages?.length ?? 0)) bad("has stages that cannot be read. Each needs a label of its own; from 2 to 8.");
    if (Array.isArray(asked.controls) && asked.controls.length > (read.spec.controls?.length ?? 0)) bad("has controls that cannot be read. Each needs a label and a shape: steps with 2 or more options, number with min and max, or switch; at most 8.");
    setup = read;
  }
  if (!seen && WORK_USE.test(html)) problems.push({ at: html.search(WORK_USE), message: `The Agent setup is missing: the page calls mini.work, but has no <script type="application/json" ${SETUP_ATTR}> block.` });
  return { ...(setup ? { setup } : {}), problems };
}
export const agentSetupOf = (html: string): AgentSetupOffer | undefined => readAgentSetup(html).setup;

/** The setup as a worker action. */
export function agentSetupAction(ns: string, name: string): Record<string, unknown> {
  return {
    id: agentSetupActionId(ns), title: `${name} setup`, description: `For Mini itself: how the Agent works with ${name}.`,
    input: { type: "object", properties: {} }, output: { type: "object" }, sideEffect: "none", handler: "worker",
  };
}
/** The worker's part: a table of one action that answers with data. */
export function agentSetupWorkerSource(ns: string, html: string): string | null {
  const setup = agentSetupOf(html);
  if (!setup) return null;
  const data = JSON.stringify({ name: setup.name, ...setup.spec }).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `{${JSON.stringify(agentSetupActionId(ns))}:async function(){return ${data}}}`;
}
export const agentSetupNote = (html: string): string[] => {
  const s = agentSetupOf(html);
  return s ? [`It brings a setup for the Agent, “${s.name}”. You add it in the Agent under Setups.`] : [];
};

/** Whether this turn is about how the Agent works, so that only then the model is told of it. */
/** What the box on Start says when the person came from the Agent's Setups to make one. It is theirs to change before they press Make it. */
export const AGENT_SETUP_START = "Make an app for [one kind of work, such as checking a release]: the Agent's setup for it, and its own screen. I want to say what I am after, how much time I have for its questions, and what it should watch for. While it works, show how far it is and the few things that matter most.";
const ABOUT = /\b(?:harness|agent(?:'s)? (?:setup|panel|work|run|task)|setup for (?:the|my|an?) agent|how the agent (?:works|should)|work panel|steer(?:ing)? the agent|human time)\b/i;
/** How the app does it, for the planner, the builder and a change. */
export const AGENT_SETUP_TEXT = `A SETUP FOR MINI'S AGENT, WITH THIS PAGE AS ITS SCREEN
- The app holds one block before the main script: <script type="application/json" ${SETUP_ATTR}>{"name":"Speed work","about":"Make something faster, with numbers that show it.","fits":["slow","performance"],"method":"Measure first.\\nChange one thing at a time.","fill":[{"id":"targets","label":"Targets","role":"target","need":true,"hint":"Opens in under 200 ms","ask":{"text":"What number is good enough?","worth":3}}],"indicators":[{"rule":"targets"},{"rule":"proof"},{"label":"Risk","values":[{"label":"Low","tone":"ok"},{"label":"High","tone":"bad"}],"how":"What could break"}],"stages":[{"label":"Measure","about":"Take the first readings"},{"label":"Change one thing"},{"label":"Measure again"}],"controls":[{"label":"How far it may go","shape":"steps","options":["Small fixes","Usual","Rework it"],"start":"Usual"},{"label":"Runs for each number","shape":"number","min":1,"max":15,"start":5},{"label":"Keep the code easy to read","shape":"switch","start":true}]}</script>
- method: how the Agent works, one short sentence a line. fill: what the person fills in; role is one of focus, target (numbers, one a line), must, quality, keep, remember, doubt, stop, direction; ask is what the Agent asks when it is empty, worth 1 to 3. indicators: Mini's own rules (request, known, targets, steady, proof, security, guesses), or one of the app's with 2 to 5 values and a tone (ok, warn, bad, none). stages: the 2 to 8 parts of the work in order, drawn as stations on the Agent's Canvas; art, if you want one, names the board kit's object for it, like dial, wrench or chart. controls: up to 8 things the person can turn while it works (steps, number or switch). It can never say what the Agent may do without asking.
- const note = await mini.work.start(text, { fill: { targets: "…" }, minutes: 5 }), from a button press: opens the Agent with this setup and the text as a draft; the person sends it. minutes is how long they have for the Agent's questions (0 none, null any).
- mini.work.watch(function (work) { ... }): calls back at once and on each change. work is null before the Agent has worked by it, else { running, hidden (true after a private task: say so, the lists are empty), minutes, minutesUsed, fill: { id: text }, targets: [{ id, text, unit, before, now, goal, state, measured }], signs: [{ id, label, value, tone, why, basis }], choices: [{ id, about, text, why, options: [{ label, gives, costs }] }], guesses: [{ id, text, ifWrong }], found: [{ text, shown }], varies: [{ text, pin }], learned: [text], done: { text, met: [{ what, state }], left: [text] } }. state is none, started, same, closer, reached or worse; basis is measured, rule or agent, and the page says which. Any part may be missing.
- While it works: await mini.work.fill(id, text), mini.work.time(minutes), mini.work.choose(choiceId, optionLabel), mini.work.correct(guessId, text). Each gives "" or a sentence to show.
- Draw this the way the task is best steered: large numbers for targets, a slider for time, a board of choices. Show a plain start form while work is null. Builder's preview has an example and starts nothing. Test first: if (typeof mini !== "undefined" && mini.work).`;
export const agentSetupText = (ask: string | undefined, before?: string): string => ((ask && ABOUT.test(ask)) || (before !== undefined && before.includes(SETUP_ATTR)) ? AGENT_SETUP_TEXT : "");

// ---- the page ---------------------------------------------------------------------------------------------------------------

/** What the preview shows as the Agent's work, made from the setup itself, so every part of the page can be seen. */
export function exampleWork(o: AgentSetupOffer): AppWork {
  const { spec } = o, targets = spec.fill.filter((f) => f.role === "target");
  return {
    running: true, minutes: 5, minutesUsed: 1.5,
    fill: Object.fromEntries(spec.fill.filter((f) => f.hint).map((f) => [f.id, f.hint!])),
    targets: targets.map((f, n) => ({ id: `t${n + 1}`, text: f.hint ?? f.label, before: 400, now: 260, goal: 200, state: "closer", measured: true })),
    signs: spec.indicators.map((i) => ({ id: i.id, label: i.rule ? { request: "Your request", known: "What it knows", targets: "Targets", steady: "Steady numbers", proof: "Proof", security: "Security", guesses: "Guesses" }[i.rule] : i.label, value: i.values[0]?.label ?? "Clear", tone: i.values[0]?.tone ?? "ok", why: "An example", basis: i.rule ? "rule" : "agent" })),
    choices: [{ id: "c1", about: "An example choice", text: "The first way", why: "It fits what you said", options: [{ label: "The first way", gives: "quick", costs: "uses more room" }, { label: "The second way", gives: "small", costs: "takes longer" }] }],
    guesses: [{ id: "g1", text: "Something it took as true", ifWrong: "the first way would not fit" }],
    found: [{ text: "Something it found, with the step that shows it", shown: true }], varies: [], learned: ["A line it learned from an earlier task"],
  };
}

interface WorkConfig { get: string; set: string; everyMs: number; idleMs: number; pressMs: number; example: AppWork }

/** The source the page runs after the runtime, only for an app with a setup. */
export function agentWorkBootSource(html: string): string {
  const setup = agentSetupOf(html);
  if (!setup || !WORK_USE.test(html)) return "";
  const config: WorkConfig = { get: AGENT_WORK_GET, set: AGENT_WORK_SET, everyMs: 3000, idleMs: 20_000, pressMs: 5000, example: exampleWork(setup) };
  return `\n(${bootAgentWork.toString()})(window,${JSON.stringify(config).replace(/</g, "\\u003c")});`;
}

interface WorkHost {
  cap(capability: string, op: string, args: Record<string, unknown>): Promise<unknown>;
  send?(intent: string, data: Record<string, unknown>): Promise<SendAnswer>;
  /** Only the preview's own host has it. */
  dump?: unknown;
}

/** Adds `mini.work` through the runtime's `__mb.plug`. Nothing in it throws: what is wrong comes back as a sentence. */
function bootAgentWork(win: Window & { __mb?: unknown }, cfg: WorkConfig) {
  const mb = win.__mb as { plug?: (plug: (host: unknown, local: unknown, fail: (e: unknown) => void) => Record<string, unknown>) => void } | undefined;
  if (!mb || typeof mb.plug !== "function") return;
  const doc = win.document;
  const activation = (win.navigator as { userActivation?: { isActive: boolean } }).userActivation;
  let pressedAt = 0;
  for (const type of ["pointerdown", "click", "keydown"]) win.addEventListener(type, (e) => { if (e.isTrusted) pressedAt = Date.now(); }, true);

  mb.plug((given, _local, fail) => {
    const host = given as WorkHost | null;
    if (!host) return {};
    const live = typeof host.dump !== "function", on: ((work: unknown) => void)[] = [];
    let last: string | undefined, timer: ReturnType<typeof setTimeout> | undefined, reading = false;
    const hidden = () => doc.visibilityState === "hidden" || doc.documentElement.hasAttribute("data-frame-hidden");
    const ask = async (action: string, input: Record<string, unknown>) => ((await host.cap("actions.invoke", "invoke", { action, input })) as { output?: unknown } | null)?.output as Record<string, unknown> | undefined;
    const tell = (fn: (work: unknown) => void) => { try { fn(last === undefined ? null : JSON.parse(last)); } catch (e) { fail(e); } };
    const read = async () => {
      if (reading) return;
      clearTimeout(timer);
      reading = true;
      let running = false, now = last ?? "null";
      try {
        const work = live ? ((await ask(cfg.get, {}))?.work ?? null) : cfg.example;
        running = !!(work as { running?: boolean } | null)?.running;
        now = JSON.stringify(work);
      } catch {
        // The Agent is not here, or does not know this yet: the page keeps what it shows.
      }
      reading = false;
      if (now !== last) { last = now; for (const fn of on) tell(fn); }
      if (live && on.length && !hidden()) timer = setTimeout(() => void read(), running ? cfg.everyMs : cfg.idleMs);
    };
    const back = () => { if (on.length && !hidden()) void read(); };
    win.addEventListener("focus", back);
    doc.addEventListener("visibilitychange", back);
    const write = async (input: Record<string, unknown>): Promise<string> => {
      if (!live) return "";
      try {
        const out = await ask(cfg.set, input);
        void read();
        return out?.ok === true ? "" : typeof out?.reason === "string" ? out.reason : "This could not be kept. Try again.";
      } catch (e) {
        return (e instanceof Error && e.message) || "This could not be kept. Try again.";
      }
    };
    const text = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
    return {
      work: Object.freeze({
        watch: (fn: unknown): (() => void) => {
          if (typeof fn !== "function") { fail(new Error("mini.work.watch needs a function that shows the work: mini.work.watch(function (work) { ... }).")); return () => {}; }
          const f = fn as (work: unknown) => void;
          on.push(f);
          if (last !== undefined) tell(f);
          void read();
          return () => { const i = on.indexOf(f); if (i >= 0) on.splice(i, 1); };
        },
        start: async (say: unknown, given?: unknown): Promise<string> => {
          const o = (given && typeof given === "object" ? given : {}) as { fill?: unknown; minutes?: unknown }, fill: Record<string, string> = {};
          for (const [id, v] of Object.entries(o.fill && typeof o.fill === "object" ? o.fill : {}).slice(0, 12)) { const t = text(v, 4000); if (t.trim()) fill[id] = t; }
          if (!live) return "This starts the Agent once the app is added to Mini. Nothing starts in this preview.";
          if (typeof host.send !== "function") return "The Agent cannot be started from here.";
          if (!(pressedAt > 0 && Date.now() - pressedAt <= cfg.pressMs && (!activation || activation.isActive))) return "The Agent is started only when you press a button for it.";
          pressedAt = 0;
          try {
            const a = await host.send("ask.agent", { prompt: text(say, 8000), setup: true, fill, ...(o.minutes === null || typeof o.minutes === "number" ? { minutes: o.minutes } : {}) });
            return a.ok || a.status === "cancelled" ? "" : a.status === "none" ? "The Agent is not installed here, or it is turned off." : a.message || "The Agent could not be opened. Try again.";
          } catch (e) {
            return (e instanceof Error && e.message) || "The Agent could not be opened. Try again.";
          }
        },
        fill: (id: unknown, v: unknown) => write({ fill: { [text(id, 40)]: text(v, 4000) } }),
        time: (m: unknown) => write({ minutes: m === null ? null : Math.max(0, Math.min(1440, Number(m) || 0)) }),
        choose: (id: unknown, to: unknown) => write({ choose: { id: text(id, 80), to: text(to, 300) } }),
        correct: (id: unknown, to: unknown) => write({ correct: { id: text(id, 80), to: text(to, 300) } }),
      }),
    };
  });
}
