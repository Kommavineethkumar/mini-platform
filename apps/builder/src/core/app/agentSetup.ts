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
import { CATALOG, checkKit, type BoardDoc, type BoardKit, type Link, type Part } from "@mini/boardkit";
import { asImage, kitPicture } from "@mini/boardkit/still";
import { AGENT_WORK_GET, AGENT_WORK_SET, type AgentSetupOffer, type AppControl, type AppStage, type AppWork, readOffer, slug } from "@mini/types/agentSetup";
import { attrsOf } from "./look";
import type { SendAnswer } from "./sends";

export const SETUP_ATTR = "data-mini-setup";
/** `mini.work` as a call or a test, never `somemini.work`. */
export const WORK_USE = /(?<![\w$.])mini\s*\.\s*work(?![\w$])/;
export const agentSetupActionId = (ns: string): string => `${ns}.agent-setup.v1`;
/** What an app with a setup may ask of the Agent: its own work, and nothing else. */
export const AGENT_WORK_IDS: readonly string[] = [AGENT_WORK_GET, AGENT_WORK_SET];

const SCRIPT_RE = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const DEFAULT_STAGES: readonly { id: string; label: string; about: string; art: string }[] = [
  { id: "understand", label: "Understand", about: "Read what is there before changing anything", art: "book" },
  { id: "plan", label: "Plan", about: "Pick the approach and note choices", art: "map" },
  { id: "make-the-change", label: "Make the change", about: "Carry out the work step by step", art: "wrench" },
  { id: "check", label: "Check", about: "Verify the result and account for it", art: "check" },
];
const STAGE_ARTS = ["book", "dial", "wrench", "chart", "check", "boxes", "map", "shield"] as const;

function normalizeKit(raw: Record<string, unknown>, fallbackName: string): { kit: BoardKit } | { wrong: string[] } {
  const id = typeof raw.id === "string" && raw.id.trim() ? raw.id : slug(fallbackName).replace(/_/g, "-") || "kit";
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name : fallbackName;
  return checkKit({ v: 1, id, name, ...raw }, { kept: true });
}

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
    const asked = raw as { fill?: unknown; indicators?: unknown; stages?: unknown; controls?: unknown; kit?: unknown };
    // A box or an indicator that was left out would be missing on the page without a word, so it is said here.
    if (Array.isArray(asked.fill) && asked.fill.length > read.spec.fill.length) bad(`has ${asked.fill.length - read.spec.fill.length} boxes that cannot be read. Each needs a label and a role: focus, target, must, quality, keep, remember, doubt, stop or direction; at most 12.`);
    if (Array.isArray(asked.indicators) && asked.indicators.length > read.spec.indicators.length) bad(`has ${asked.indicators.length - read.spec.indicators.length} indicators that cannot be read. Each is { "rule": "targets" } (or request, known, steady, proof, security, guesses), or has a label and 2 to 5 values; at most 8.`);
    if (Array.isArray(asked.stages) && asked.stages.length > (read.spec.stages?.length ?? 0)) bad("has stages that cannot be read. Each needs a label of its own; from 2 to 8.");
    if (Array.isArray(asked.controls) && asked.controls.length > (read.spec.controls?.length ?? 0)) bad("has controls that cannot be read. Each needs a label and a shape: steps with 2 or more options, number with min and max, or switch; at most 8.");
    let kit: BoardKit | undefined;
    if (asked.kit !== undefined && typeof asked.kit === "object" && asked.kit !== null && !Array.isArray(asked.kit)) {
      const checked = normalizeKit(asked.kit as Record<string, unknown>, read.name);
      if ("wrong" in checked) bad(`has a board kit that cannot be used: ${checked.wrong.slice(0, 3).join(" ")}`);
      else kit = checked.kit;
    }
    const knownArt = new Set<string>([...Object.keys(CATALOG), ...(kit?.objects ?? []).map((o) => o.name)]);
    const badArt = (read.spec.stages ?? []).map((s) => s.art).filter((a): a is string => !!a && !knownArt.has(a));
    if (badArt.length) bad(`names stage art that is not in the board kit: ${[...new Set(badArt)].join(", ")}.`);
    setup = kit ? { name: read.name, spec: read.spec, kit: kit as unknown as Record<string, unknown> } : { name: read.name, spec: read.spec };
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
  const data = JSON.stringify({ name: setup.name, ...setup.spec, ...(setup.kit ? { kit: setup.kit } : {}) }).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  return `{${JSON.stringify(agentSetupActionId(ns))}:async function(){return ${data}}}`;
}
export const agentSetupNote = (html: string): string[] => {
  const s = agentSetupOf(html);
  if (!s) return [];
  const kitName = typeof s.kit?.name === "string" && s.kit.name.trim() ? s.kit.name.trim() : "";
  return [kitName ? `It brings a setup for the Agent, “${s.name}”, with its own Canvas board kit (“${kitName}”). You add it in the Agent under Setups.` : `It brings a setup for the Agent, “${s.name}”. You add it in the Agent under Setups.`];
};

/** What the box on Start says when the person came from the Agent's Setups to make one. It is theirs to change before they press Make it. */
export const AGENT_SETUP_START = "Make an app for [one kind of work, such as checking a release]: the Agent's setup for it, its Canvas stages, controls and board kit, and its own screen. I want to say what I am after, how much time I have for its questions, what it should watch for, and steer it while it works.";
/** Whether this turn is about how the Agent works, so that only then the model is told of it. */
const ABOUT = /\b(?:harness|agent(?:'s)? (?:setup|panel|work|run|task|canvas)|setup for (?:the|my|an?) agent|how the agent (?:works|should)|work (?:panel|canvas)|steer(?:ing)? the agent|human time|canvas (?:board kit|integration|stages))\b/i;
const KIT_COLORS = '{"blue":"#1d6fb8","sun":"#f4b942","leaf":"#2a9d8f"}'; // style-ok: an example for the model, not colours of Mini's
/** How the app does it, for the planner, the builder and a change. */
export const AGENT_SETUP_TEXT = `A SETUP FOR MINI'S AGENT, WITH THIS PAGE AS ITS SCREEN AND CANVAS INTEGRATION
- The app holds one block before the main script: <script type="application/json" ${SETUP_ATTR}>{"name":"Speed work","about":"Make something faster, with numbers that show it.","fits":["slow","performance"],"method":"Measure first.\\nChange one thing at a time.","fill":[{"id":"targets","label":"Targets","role":"target","need":true,"hint":"Opens in under 200 ms","ask":{"text":"What number is good enough?","worth":3}}],"indicators":[{"rule":"targets"},{"rule":"proof"},{"label":"Risk","values":[{"label":"Low","tone":"ok"},{"label":"High","tone":"bad"}],"how":"What could break"}],"stages":[{"label":"Measure","about":"Take the first readings","art":"dial"},{"label":"Change one thing","art":"wrench"},{"label":"Measure again","art":"chart"}],"controls":[{"label":"How far it may go","shape":"steps","options":["Small fixes","Usual","Rework it"],"start":"Usual"},{"label":"Runs for each number","shape":"number","min":1,"max":15,"start":5},{"label":"Keep the code easy to read","shape":"switch","start":true}],"kit":{"v":1,"id":"speed-kit","name":"Speed look","colors":${KIT_COLORS}}}</script>
- method: how the Agent works, one short sentence a line. fill: what the person fills in; role is one of focus, target (numbers, one a line), must, quality, keep, remember, doubt, stop, direction; ask is what the Agent asks when it is empty, worth 1 to 3. indicators: Mini's own rules (request, known, targets, steady, proof, security, guesses), or one of the app's with 2 to 5 values and a tone (ok, warn, bad, none). stages: the 2 to 8 parts of the work in order, drawn as stations on the Agent's Canvas; art, if you want one, names the board kit's object for it, like dial, wrench, chart, book, map, boxes or check. controls: up to 8 things the person can turn while it works (steps, number or switch). kit (optional): a Canvas board kit ({ v: 1, id, name, colors, words, objects, scenes }) used automatically when the Agent draws its Canvas picture for this setup. A setup can never say what the Agent may do without asking.
- const note = await mini.work.start(text, { fill: { targets: "…" }, minutes: 5, controls: { "how-far-it-may-go": "Usual" }, stops: ["measure-again"], canvas: true }), from a button press: opens the Agent on a new chat with this setup (and opens on the Canvas side when canvas is true or the setup has stages, controls or a kit) and puts text as a draft for the person to send. minutes is how long they have for the Agent's questions (0 none, null any).
- From a button press: await mini.work.openCanvas() opens the live Agent Canvas for this setup's active task; await mini.work.openBoard() opens Mini Canvas's live "Agent work" board across setups.
- mini.work.watch(function (work) { ... }): calls back at once and on each change. work is null before the Agent has worked by it, else { running, hidden (true after a private task: say so, the lists and picture are empty), minutes, minutesUsed, fill: { id: text }, targets: [{ id, text, unit, before, now, goal, state, measured }], signs: [{ id, label, value, tone, why, basis }], stages: [{ id, label, about, art, state, stop, text }], heldAt, controls: [{ id, label, about, shape, options, min, max, step, unit, value }], panels: [{ id, title, shape, note, rows, columns, cells }], picture: { title, goal, svg, parts: [{ id, kind, title, note, value, state, tag, group }], links: [[from, to, kind, label]] }, kit: { id, name, from }, choices: [{ id, about, text, why, options: [{ label, gives, costs }] }], guesses: [{ id, text, ifWrong }], found: [{ text, shown }], varies: [{ text, pin }], learned: [text], done: { text, met: [{ what, state }], left: [text] } }. target state is none, started, same, closer, reached or worse; stage state is next, now, held, done or skipped; basis is measured, rule or agent, and the page says which. Render picture.svg in an <img src="..."> element (never innerHTML). Any part may be missing.
- While it works: await mini.work.fill(id, text), mini.work.time(minutes), mini.work.turn(controlId, value), mini.work.stop(stageId, on), mini.work.choose(choiceId, optionLabel), mini.work.correct(guessId, text). Each gives "" or a sentence to show.
- Draw this the way the task is best steered: a Canvas stage rail with stop toggles, live controls (sliders/switches/segmented buttons), the live Board Kit picture (<img alt="...">), large numbers for targets, panels, and buttons to open Agent Canvas or Mini Canvas's work board. Show a plain start form while work is null. Builder's preview shows an interactive example with a real Board Kit picture and starts nothing. Test first: if (typeof mini !== "undefined" && mini.work).`;
export const agentSetupText = (ask: string | undefined, before?: string): string => ((ask && ABOUT.test(ask)) || (before !== undefined && before.includes(SETUP_ATTR)) ? AGENT_SETUP_TEXT : "");

// ---- the page ---------------------------------------------------------------------------------------------------------------

function previewBoard(o: AgentSetupOffer, stages: readonly AppStage[], kit: BoardKit | undefined): Omit<BoardDoc, "title"> {
  const firstScene = kit?.scenes?.[0]?.board;
  if (firstScene) return firstScene;
  const PREVIEW_KINDS = ["store", "part", "change", "limit"] as const;
  const parts: Part[] = stages.slice(0, 4).map((s, i) => ({
    id: s.id,
    kind: PREVIEW_KINDS[i % PREVIEW_KINDS.length]!,
    title: s.label,
    ...(s.about ? { note: s.about } : {}),
    state: s.state === "done" ? "done" : s.state === "now" ? "doing" : "todo",
    object: { is: s.art && (s.art in CATALOG || kit?.objects?.some((ob) => ob.name === s.art)) ? s.art : STAGE_ARTS[i % STAGE_ARTS.length]! },
  }));
  const links: Link[] = parts.slice(0, -1).map((p, i) => [p.id, parts[i + 1]!.id, "flow"]);
  return { goal: o.spec.about || o.name, picture: { parts, links } };
}

/** What the preview shows as the Agent's work, made from the setup itself, so every part of the page and Canvas can be seen and tried. */
export function exampleWork(o: AgentSetupOffer): AppWork {
  const { spec } = o, targets = spec.fill.filter((f) => f.role === "target");
  const checkedKit = o.kit ? normalizeKit(o.kit, o.name) : undefined;
  const kit = checkedKit && "kit" in checkedKit ? checkedKit.kit : undefined;
  const rawStages = spec.stages?.length ? spec.stages : DEFAULT_STAGES;
  const stages: AppStage[] = rawStages.map((s, i) => ({
    id: s.id,
    label: s.label,
    ...(s.about ? { about: s.about } : {}),
    ...(s.art ? { art: s.art } : {}),
    state: i === 0 ? "done" : i === 1 ? "now" : "next",
    stop: false,
    ...(i === 1 ? { text: "Working on this stage in preview" } : {}),
  }));
  const controls: AppControl[] = (spec.controls ?? []).map((c): AppControl => ({ ...c, value: c.start }));
  const board = previewBoard(o, stages, kit);
  const svg = asImage(kitPicture(board, kit ?? {}, { goal: false }));
  const panels: NonNullable<AppWork["panels"]> = targets.length
    ? [{ id: "p1", title: "Live readings", shape: "bars", note: "Example readings for this setup", rows: targets.slice(0, 4).map((f) => ({ label: f.label, value: 260, was: 400, tone: "ok" })) }]
    : [{ id: "p1", title: "Progress notes", shape: "list", rows: [{ label: stages[0]?.label ?? "Start", text: "Checked before changing anything", tone: "ok" }, { label: stages[1]?.label ?? "Next", text: "In progress", tone: "none" }] }];
  return {
    running: true, minutes: 5, minutesUsed: 1.5,
    fill: Object.fromEntries(spec.fill.filter((f) => f.hint).map((f) => [f.id, f.hint!])),
    targets: targets.map((f, n) => ({ id: `t${n + 1}`, text: f.hint ?? f.label, before: 400, now: 260, goal: 200, state: "closer", measured: true })),
    signs: spec.indicators.map((i) => ({ id: i.id, label: i.rule ? { request: "Your request", known: "What it knows", targets: "Targets", steady: "Steady numbers", proof: "Proof", security: "Security", guesses: "Guesses" }[i.rule] : i.label, value: i.values[0]?.label ?? "Clear", tone: i.values[0]?.tone ?? "ok", why: "An example", basis: i.rule ? "rule" : "agent" })),
    stages,
    controls,
    panels,
    picture: {
      title: o.name,
      goal: board.goal,
      svg,
      parts: board.picture.parts.map((p) => ({
        id: p.id,
        kind: p.kind,
        title: p.title,
        ...(p.tag ? { tag: p.tag } : {}),
        ...(p.value ? { value: p.value } : {}),
        ...(p.note ? { note: p.note } : {}),
        ...(p.state ? { state: p.state } : {}),
        ...(p.group ? { group: p.group } : {}),
      })),
      links: (board.picture.links ?? []).map((l) => [...l] as [string, string, string?, string?]),
    },
    ...(kit ? { kit: { id: kit.id, name: kit.name, from: "setup" } } : {}),
    choices: [{ id: "c1", about: "An example choice", text: "The first way", why: "It fits what you said", options: [{ label: "The first way", gives: "quick", costs: "uses more room" }, { label: "The second way", gives: "small", costs: "takes longer" }] }],
    guesses: [{ id: "g1", text: "Something it took as true", ifWrong: "the first way would not fit" }],
    found: [{ text: "Something it found, with the step that shows it", shown: true }], varies: [], learned: ["A line it learned from an earlier task"],
  };
}

interface WorkConfig { name: string; preferCanvas: boolean; get: string; set: string; everyMs: number; idleMs: number; pressMs: number; example: AppWork }

/** The source the page runs after the runtime, only for an app with a setup. */
export function agentWorkBootSource(html: string): string {
  const setup = agentSetupOf(html);
  if (!setup || !WORK_USE.test(html)) return "";
  const preferCanvas = Boolean(setup.kit || setup.spec.stages?.length || setup.spec.controls?.length);
  const config: WorkConfig = { name: setup.name, preferCanvas, get: AGENT_WORK_GET, set: AGENT_WORK_SET, everyMs: 3000, idleMs: 20_000, pressMs: 5000, example: exampleWork(setup) };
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
    const sample = live ? null : (JSON.parse(JSON.stringify(cfg.example)) as Record<string, unknown>);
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
        const work = live ? ((await ask(cfg.get, {}))?.work ?? null) : sample;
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
    // Mini marks the page of an app in a tab that is not on screen, which raises no event of its own.
    const Observer = (win as unknown as { MutationObserver?: typeof MutationObserver }).MutationObserver;
    if (Observer) new Observer(back).observe(doc.documentElement, { attributes: true, attributeFilter: ["data-frame-hidden"] });
    const applySample = (input: Record<string, unknown>) => {
      if (!sample) return;
      if (input.fill && typeof input.fill === "object") {
        const cur = (sample.fill && typeof sample.fill === "object" ? sample.fill : {}) as Record<string, string>;
        for (const [k, v] of Object.entries(input.fill as Record<string, unknown>)) if (typeof v === "string") cur[k] = v;
        sample.fill = cur;
      }
      if ("minutes" in input) sample.minutes = input.minutes;
      if (input.turn && typeof input.turn === "object" && Array.isArray(sample.controls)) {
        const t = input.turn as { id?: unknown; value?: unknown };
        for (const c of sample.controls as Record<string, unknown>[]) if (c.id === t.id) c.value = t.value;
      }
      if (input.stop && typeof input.stop === "object" && Array.isArray(sample.stages)) {
        const s = input.stop as { stage?: unknown; on?: unknown };
        for (const st of sample.stages as Record<string, unknown>[]) if (st.id === s.stage) st.stop = s.on !== false;
      }
      if (input.choose && typeof input.choose === "object" && Array.isArray(sample.choices)) {
        const ch = input.choose as { id?: unknown; to?: unknown };
        for (const c of sample.choices as Record<string, unknown>[]) if (c.id === ch.id && typeof ch.to === "string") c.text = ch.to;
      }
      if (input.correct && typeof input.correct === "object" && Array.isArray(sample.guesses)) {
        const g = input.correct as { id?: unknown; to?: unknown };
        for (const x of sample.guesses as Record<string, unknown>[]) if (x.id === g.id && typeof g.to === "string") x.text = g.to;
      }
      void read();
    };
    const write = async (input: Record<string, unknown>): Promise<string> => {
      if (!live) { applySample(input); return ""; }
      try {
        const out = await ask(cfg.set, input);
        void read();
        return out?.ok === true ? "" : typeof out?.reason === "string" ? out.reason : "This could not be kept. Try again.";
      } catch (e) {
        return (e instanceof Error && e.message) || "This could not be kept. Try again.";
      }
    };
    const text = (v: unknown, max: number) => (typeof v === "string" || typeof v === "number" ? String(v).slice(0, max) : "");
    const valueOf = (v: unknown) => (typeof v === "boolean" ? v : typeof v === "number" && Number.isFinite(v) ? v : text(v, 40));
    const checkGesture = (msg: string): string => {
      if (!(pressedAt > 0 && Date.now() - pressedAt <= cfg.pressMs && (!activation || activation.isActive))) return msg;
      pressedAt = 0;
      return "";
    };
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
          const o = (given && typeof given === "object" ? given : {}) as { fill?: unknown; minutes?: unknown; controls?: unknown; stops?: unknown; canvas?: unknown };
          const fill: Record<string, string> = {}, controls: Record<string, string | number | boolean> = {};
          for (const [id, v] of Object.entries(o.fill && typeof o.fill === "object" ? o.fill : {}).slice(0, 12)) { const t = text(v, 4000); if (t.trim()) fill[id] = t; }
          for (const [id, v] of Object.entries(o.controls && typeof o.controls === "object" ? o.controls : {}).slice(0, 12)) {
            const k = text(id, 40);
            if (!k) continue;
            const val = valueOf(v);
            if (val !== "") controls[k] = val;
          }
          const stops = Array.isArray(o.stops) ? o.stops.map((s) => text(s, 40).trim()).filter(Boolean).slice(0, 8) : [];
          if (!live) return "This starts the Agent once the app is added to Mini. Nothing starts in this preview.";
          if (typeof host.send !== "function") return "The Agent cannot be started from here.";
          const noPress = checkGesture("The Agent is started only when you press a button for it.");
          if (noPress) return noPress;
          const promptText = text(say, 8000);
          const wantCanvas = o.canvas === true || (cfg.preferCanvas && o.canvas !== false);
          try {
            const a = await host.send("ask.agent", {
              prompt: promptText.trim() ? promptText : cfg.name,
              ...(!promptText.trim() ? { blank: true } : {}),
              setup: true,
              fill,
              ...(o.minutes === null || typeof o.minutes === "number" ? { minutes: o.minutes } : {}),
              ...(Object.keys(controls).length ? { controls } : {}),
              ...(stops.length ? { stops } : {}),
              ...(wantCanvas ? { canvas: true } : {}),
            });
            return a.ok || a.status === "cancelled" ? "" : a.status === "none" ? "The Agent is not installed here, or it is turned off." : a.message || "The Agent could not be opened. Try again.";
          } catch (e) {
            return (e instanceof Error && e.message) || "The Agent could not be opened. Try again.";
          }
        },
        openCanvas: async (): Promise<string> => {
          if (!live) return "This opens the Agent's Canvas once the app is added to Mini. Nothing opens in this preview.";
          if (typeof host.send !== "function") return "The Agent cannot be opened from here.";
          const noPress = checkGesture("The Agent's Canvas opens only when you press a button for it.");
          if (noPress) return noPress;
          try {
            const a = await host.send("ask.agent", { prompt: cfg.name, blank: true, setup: true, openCanvas: true });
            return a.ok || a.status === "cancelled" ? "" : a.status === "none" ? "The Agent is not installed here, or it is turned off." : a.message || "The Agent could not be opened. Try again.";
          } catch (e) {
            return (e instanceof Error && e.message) || "The Agent could not be opened. Try again.";
          }
        },
        openBoard: async (): Promise<string> => {
          if (!live) return "This opens your Agent work board in Canvas once the app is added to Mini. Nothing opens in this preview.";
          if (typeof host.send !== "function") return "Canvas cannot be opened from here.";
          const noPress = checkGesture("Canvas opens only when you press a button for it.");
          if (noPress) return noPress;
          try {
            const a = await host.send("canvas.open", { layWork: "all" });
            return a.ok || a.status === "cancelled" ? "" : a.status === "none" ? "Canvas is not installed here, or it is turned off." : a.message || "Canvas could not be opened. Try again.";
          } catch (e) {
            return (e instanceof Error && e.message) || "Canvas could not be opened. Try again.";
          }
        },
        fill: (id: unknown, v: unknown) => write({ fill: { [text(id, 40)]: text(v, 4000) } }),
        time: (m: unknown) => write({ minutes: m === null ? null : Math.max(0, Math.min(1440, Number(m) || 0)) }),
        turn: (id: unknown, v: unknown) => write({ turn: { id: text(id, 40), value: valueOf(v) } }),
        stop: (stage: unknown, on?: unknown) => write({ stop: { stage: text(stage, 40), on: on !== false } }),
        choose: (id: unknown, to: unknown) => write({ choose: { id: text(id, 80), to: text(to, 300) } }),
        correct: (id: unknown, to: unknown) => write({ correct: { id: text(id, 80), to: text(to, 300) } }),
      }),
    };
  });
}
