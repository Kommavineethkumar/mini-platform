// Pure generator for custom Agent setup ("harness") apps with full Canvas integration in Mini Builder.
// Produces a self-contained, accessible HTML app carrying `<script type="application/json" data-mini-setup>` (including optional
// Canvas Board Kit, stages and controls) and a live `mini.work` interface that works both in Builder's preview and once installed.
import { CATALOG, checkKit, type BoardKit } from "@mini/boardkit";
import { isRecord, readOffer, readSpec, slug, type FillRole, type RuleId } from "@mini/types/agentSetup";
import { draftOf } from "./blueprints";
import { commit, withApp } from "./app/history";
import { isGlyph } from "./appIcon";
import { checkName } from "./kinds";
import type { Draft } from "./types";
import { isReservedId, suggestId } from "./validate";

export interface HarnessStageDraft {
  label: string;
  about?: string;
  art?: string;
}

export type HarnessControlDraft =
  | { label: string; about?: string; shape: "steps"; options: string[]; start?: string }
  | { label: string; about?: string; shape: "number"; min: number; max: number; step?: number; unit?: string; start?: number }
  | { label: string; about?: string; shape: "switch"; start?: boolean };

export interface HarnessFillDraft {
  id?: string;
  label: string;
  role: FillRole;
  need?: boolean;
  hint?: string;
}

export interface HarnessDraftInput {
  name: string;
  about: string;
  method: string;
  fits?: string[];
  icon?: string;
  stages: HarnessStageDraft[];
  controls: HarnessControlDraft[];
  fill: HarnessFillDraft[];
  rules: RuleId[];
  kit?: BoardKit;
}

export interface HarnessPreset {
  id: string;
  title: string;
  sub: string;
  draft: HarnessDraftInput;
}

export const HARNESS_RULES: readonly { id: RuleId; label: string }[] = [
  { id: "request", label: "Your request" },
  { id: "known", label: "What it knows" },
  { id: "targets", label: "Targets" },
  { id: "steady", label: "Steady numbers" },
  { id: "proof", label: "Proof" },
  { id: "security", label: "Security" },
  { id: "guesses", label: "Guesses" },
];

export const STAGE_ART_CHOICES: readonly { value: string; label: string }[] = [
  { value: "", label: "Automatic" },
  { value: "book", label: "Book" },
  { value: "map", label: "Map" },
  { value: "dial", label: "Dial" },
  { value: "wrench", label: "Wrench" },
  { value: "chart", label: "Chart" },
  { value: "boxes", label: "Boxes" },
  { value: "check", label: "Check" },
  { value: "shield", label: "Shield" },
];

export const HARNESS_PRESETS: readonly HarnessPreset[] = [
  {
    id: "release",
    title: "Release check",
    sub: "Audit changes, verify tests, and hold before sign-off",
    draft: {
      name: "Release check",
      about: "Check a release thoroughly before it ships, with clear evidence.",
      method: "Read every change in scope first.\nVerify tests and security checks before approving.\nHold before sign-off if anything is unproven.",
      fits: ["release", "ship", "deploy", "audit"],
      icon: "shield",
      stages: [
        { label: "Gather changes", about: "List what changed and what could be affected", art: "book" },
        { label: "Check tests and risk", about: "Run checks and note any gaps", art: "dial" },
        { label: "Draft release summary", about: "Summarise changes and follow-ups", art: "boxes" },
        { label: "Final sign-off", about: "Review proof before shipping", art: "check" },
      ],
      controls: [
        { label: "How thorough", shape: "steps", options: ["Quick", "Usual", "Strict"], start: "Usual" },
        { label: "Checks to verify", shape: "number", min: 1, max: 10, step: 1, start: 5 },
        { label: "Hold if unproven", shape: "switch", start: true },
      ],
      fill: [
        { id: "scope", label: "What is shipping", role: "focus", need: true, hint: "Version 2.4 API and web release" },
        { id: "must", label: "Must hold", role: "must", hint: "Zero regressions in login or billing" },
        { id: "targets", label: "Targets", role: "target", hint: "Error rate under 0.1%" },
      ],
      rules: ["proof", "security", "guesses"],
    },
  },
  {
    id: "speed",
    title: "Speed work",
    sub: "Measure first, change one thing, and verify every gain",
    draft: {
      name: "Speed work",
      about: "Make a workflow faster with steady measurements before and after.",
      method: "Measure the baseline first.\nChange one thing at a time and re-measure.\nKeep code clear and avoid unverified tweaks.",
      fits: ["slow", "speed", "performance", "latency"],
      icon: "zap",
      stages: [
        { label: "Measure baseline", about: "Take repeatable starting numbers", art: "dial" },
        { label: "Find bottleneck", about: "Locate what takes the most time", art: "chart" },
        { label: "Change one thing", about: "Apply a focused improvement", art: "wrench" },
        { label: "Measure again", about: "Confirm the gain and check stability", art: "check" },
      ],
      controls: [
        { label: "How far it may go", shape: "steps", options: ["Small fixes", "Usual", "Rework"], start: "Usual" },
        { label: "Runs per reading", shape: "number", min: 1, max: 15, step: 1, start: 5 },
        { label: "Keep code readable", shape: "switch", start: true },
      ],
      fill: [
        { id: "targets", label: "Targets", role: "target", need: true, hint: "Opens in under 200 ms" },
        { id: "keep", label: "Must not change", role: "keep", hint: "Same public API and output format" },
      ],
      rules: ["targets", "steady", "proof"],
    },
  },
  {
    id: "research",
    title: "Research brief",
    sub: "Frame a question, compare sources, and flag guesses",
    draft: {
      name: "Research brief",
      about: "Investigate a question, compare options clearly, and separate facts from guesses.",
      method: "Clarify what decision this brief informs.\nCompare credible options with trade-offs.\nMark any assumption that still needs checking.",
      fits: ["research", "compare", "brief", "options"],
      icon: "book",
      stages: [
        { label: "Frame question", about: "Clarify scope and decision criteria", art: "map" },
        { label: "Gather evidence", about: "Read sources and collect facts", art: "book" },
        { label: "Compare options", about: "Weigh benefits, costs and risks", art: "chart" },
        { label: "Write brief", about: "Summarise recommendation and open questions", art: "check" },
      ],
      controls: [
        { label: "Depth", shape: "steps", options: ["Quick scan", "Balanced", "Deep dive"], start: "Balanced" },
        { label: "Options to compare", shape: "number", min: 2, max: 8, step: 1, start: 3 },
        { label: "Flag unverified claims", shape: "switch", start: true },
      ],
      fill: [
        { id: "question", label: "Question", role: "focus", need: true, hint: "Which sync architecture fits offline notes?" },
        { id: "must", label: "Must answer", role: "must", hint: "Cost, reliability and migration effort" },
      ],
      rules: ["request", "known", "guesses"],
    },
  },
  {
    id: "blank",
    title: "Custom setup",
    sub: "Start clean with three stages and one control",
    draft: {
      name: "My agent setup",
      about: "Guide the Agent step by step with your own Canvas stages and controls.",
      method: "Read the context before acting.\nExplain important choices clearly.\nCheck the result before finishing.",
      fits: [],
      icon: "tools",
      stages: [
        { label: "Understand", about: "Read the task and constraints", art: "book" },
        { label: "Work", about: "Carry out the changes", art: "wrench" },
        { label: "Verify", about: "Check the outcome", art: "check" },
      ],
      controls: [
        { label: "Care level", shape: "steps", options: ["Quick", "Usual", "Careful"], start: "Usual" },
      ],
      fill: [
        { id: "goal", label: "Goal", role: "focus", need: true, hint: "What good looks like for this task" },
        { id: "must", label: "Constraints", role: "must", hint: "Anything the Agent must keep or avoid" },
      ],
      rules: ["request", "proof"],
    },
  },
];

function uniqueSlug(label: string, fallback: string, seen: Set<string>): string {
  const base = slug(label) || fallback;
  let id = base, n = 2;
  while (seen.has(id)) id = `${base.slice(0, 34)}_${n++}`;
  seen.add(id);
  return id;
}

/** Builds the validated JSON payload for `<script type="application/json" data-mini-setup>`. */
export function buildSetupBlock(input: HarnessDraftInput): Record<string, unknown> {
  const name = input.name.replace(/\s+/g, " ").trim().slice(0, 40) || "Agent setup";
  const about = input.about.replace(/\s+/g, " ").trim().slice(0, 160) || `Guide the Agent for ${name}.`;
  const method = input.method.trim() || "Read carefully first.\nExplain choices.\nCheck the result.";
  const fits = (input.fits ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 8);

  let validKit: BoardKit | undefined;
  if (input.kit) {
    const kitId = (input.kit.id || slug(name) || "kit").replace(/_/g, "-");
    const checked = checkKit({ ...input.kit, v: 1, id: kitId, name: input.kit.name || name }, { kept: true });
    if ("kit" in checked) validKit = checked.kit;
  }
  const knownArt = new Set<string>([...Object.keys(CATALOG), ...(validKit?.objects ?? []).map((o) => o.name)]);

  const fillIds = new Set<string>();
  const fill = input.fill
    .filter((f) => f.label.trim())
    .slice(0, 12)
    .map((f, i) => ({
      id: uniqueSlug(f.id?.trim() || f.label, `box-${i + 1}`, fillIds),
      label: f.label.trim().slice(0, 40),
      role: f.role,
      ...(f.need ? { need: true } : {}),
      ...(f.hint?.trim() ? { hint: f.hint.trim().slice(0, 120) } : {}),
    }));

  const stageIds = new Set<string>();
  const stages = input.stages
    .filter((s) => s.label.trim())
    .slice(0, 8)
    .map((s, i) => ({
      id: uniqueSlug(s.label, `stage-${i + 1}`, stageIds),
      label: s.label.trim().slice(0, 28),
      ...(s.about?.trim() ? { about: s.about.trim().slice(0, 100) } : {}),
      ...(s.art && knownArt.has(s.art) ? { art: s.art } : {}),
    }));

  const controlIds = new Set<string>();
  const controls = input.controls
    .filter((c) => c.label.trim())
    .slice(0, 8)
    .flatMap((c, i): Record<string, unknown>[] => {
      const label = c.label.trim().slice(0, 40);
      const id = uniqueSlug(label, `control-${i + 1}`, controlIds);
      const aboutPart = c.about?.trim() ? { about: c.about.trim().slice(0, 120) } : {};
      if (c.shape === "steps") {
        const options = [...new Set(c.options.map((o) => o.trim().slice(0, 24)).filter(Boolean))].slice(0, 5);
        if (options.length < 2) return [];
        const start = c.start && options.includes(c.start) ? c.start : options[0]!;
        return [{ id, label, ...aboutPart, shape: "steps", options, start }];
      }
      if (c.shape === "number") {
        const min = Number.isFinite(c.min) ? c.min : 0;
        const max = Number.isFinite(c.max) && c.max > min ? c.max : min + 10;
        const step = c.step && Number.isFinite(c.step) && c.step > 0 ? c.step : 1;
        const start = c.start !== undefined && Number.isFinite(c.start) ? Math.min(max, Math.max(min, c.start)) : min;
        return [{ id, label, ...aboutPart, shape: "number", min, max, step, ...(c.unit?.trim() ? { unit: c.unit.trim().slice(0, 12) } : {}), start }];
      }
      return [{ id, label, ...aboutPart, shape: "switch", start: Boolean(c.start) }];
    });

  const indicators = [...new Set(input.rules)].slice(0, 8).map((rule) => ({ rule }));

  return {
    name,
    about,
    ...(fits.length ? { fits } : {}),
    method,
    fill,
    indicators,
    ...(stages.length >= 2 ? { stages } : {}),
    ...(controls.length ? { controls } : {}),
    ...(validKit ? { kit: validKit } : {}),
  };
}

const escHtml = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const safeJson = (x: unknown): string => JSON.stringify(x).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");

/** Generates a complete, accessible, Canvas-integrated custom Agent setup app page. */
export function buildAgentHarnessHtml(input: HarnessDraftInput): string {
  const setup = buildSetupBlock(input);
  const name = String(setup.name);
  const about = String(setup.about);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escHtml(name)}</title>
<style>
.ah-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px}
.ah-title{display:grid;gap:4px;min-width:0}
.ah-title h1{font-size:24px;line-height:1.25}
.ah-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.ah-status{padding:10px 14px;border-radius:10px;border:1px solid var(--border);background:var(--accent-soft);color:var(--text);font-size:13px}
.ah-status[data-tone="warn"]{border-color:var(--danger);background:var(--card)}
.ah-picture{display:grid;gap:10px}
.ah-picture-head{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:8px}
.ah-picture-frame{border:1px solid var(--border);border-radius:12px;background:var(--page);padding:12px;overflow:auto}
.ah-picture-frame img{display:block;max-width:100%;height:auto;margin:0 auto}
.ah-stages{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px}
.ah-stage{display:grid;gap:8px;align-content:space-between;padding:12px;border:1px solid var(--border);border-radius:12px;background:var(--card)}
.ah-stage[data-state="now"]{border-color:var(--accent);box-shadow:0 0 0 2px var(--accent-soft)}
.ah-stage[data-state="held"]{border-color:var(--danger)}
.ah-stage-top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ah-stage-num{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:999px;background:var(--page);border:1px solid var(--border);font-size:12px;font-weight:600;flex:none}
.ah-stage[data-state="done"] .ah-stage-num{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.ah-stop{justify-self:start;min-height:30px;padding:0 10px;font-size:12px}
.ah-stop[aria-pressed="true"]{background:var(--accent-soft);border-color:var(--accent);color:var(--accent)}
.ah-grid{display:grid;grid-template-columns:minmax(280px,340px) minmax(0,1fr);gap:16px;align-items:start}
@media (max-width:820px){.ah-grid{grid-template-columns:1fr}}
.ah-col{display:grid;gap:16px;min-width:0}
.ah-stack{display:grid;gap:12px}
.ah-fieldset{border:0;margin:0;padding:0;display:grid;gap:8px}
.ah-fieldset legend{font-size:12px;color:var(--muted);font-weight:500;padding:0}
.ah-seg{display:flex;flex-wrap:wrap;gap:6px}
.ah-seg button{min-height:32px;padding:0 10px;border:1px solid var(--border);border-radius:8px;background:var(--card);color:var(--text);font:inherit;font-size:13px;cursor:pointer}
.ah-seg button[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
.ah-knob{display:grid;gap:6px;padding-top:10px;border-top:1px solid var(--border)}
.ah-knob:first-of-type{padding-top:0;border-top:0}
.ah-knob-row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ah-range{width:100%;accent-color:var(--accent)}
.ah-signs{display:flex;flex-wrap:wrap;gap:8px}
.ah-sign{display:grid;gap:2px;padding:8px 12px;border:1px solid var(--border);border-radius:10px;background:var(--page);min-width:130px}
.ah-sign[data-tone="bad"]{border-color:var(--danger)}
.ah-sign[data-tone="ok"]{border-color:var(--accent)}
.ah-targets{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}
.ah-target{display:grid;gap:4px;padding:12px;border:1px solid var(--border);border-radius:10px;background:var(--page)}
.ah-big{font-size:22px;font-weight:700;font-variant-numeric:tabular-nums}
.ah-table{width:100%;border-collapse:collapse;font-size:13px}
.ah-table th,.ah-table td{padding:8px 10px;border-bottom:1px solid var(--border);text-align:start}
.ah-table th{color:var(--muted);font-weight:500}
.ah-bar-row{display:grid;gap:4px}
.ah-bar-track{height:8px;border-radius:999px;background:var(--page);overflow:hidden;border:1px solid var(--border)}
.ah-bar-fill{height:100%;background:var(--accent)}
.ah-choice,.ah-guess{display:grid;gap:8px;padding:12px;border:1px solid var(--border);border-radius:10px;background:var(--page)}
.ah-inline{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.ah-pill{display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:12px;font-weight:500;background:var(--page);border:1px solid var(--border);color:var(--muted)}
.ah-pill[data-live="true"]{background:var(--accent-soft);border-color:var(--accent);color:var(--accent)}
.ah-fold summary{cursor:pointer;font-weight:600;list-style:none}
.ah-fold summary::-webkit-details-marker{display:none}
</style>
</head>
<body>
<main class="page wide">
  <header class="ah-head">
    <div class="ah-title">
      <div class="ah-inline">
        <h1>${escHtml(name)}</h1>
        <span class="ah-pill" id="live-pill">Ready</span>
      </div>
      <p class="sub">${escHtml(about)}</p>
    </div>
    <div class="ah-actions">
      <button type="button" class="button" id="open-canvas">Open Agent Canvas</button>
      <button type="button" class="button" id="open-board">Open on Canvas board</button>
    </div>
  </header>

  <div class="ah-status" id="notice" role="status" aria-live="polite" hidden></div>

  <section class="panel ah-picture" id="picture-card" aria-labelledby="picture-heading" hidden>
    <div class="ah-picture-head">
      <div>
        <h2 id="picture-heading">Canvas picture</h2>
        <p class="sub" id="picture-goal"></p>
      </div>
      <span class="tag" id="kit-tag" hidden></span>
    </div>
    <div class="ah-picture-frame"><img id="picture-img" alt="Live picture of the Agent's work" /></div>
    <div class="ah-inline" id="picture-parts"></div>
  </section>

  <section class="panel ah-stack" aria-labelledby="stages-heading">
    <div class="ah-picture-head">
      <h2 id="stages-heading">Stages</h2>
      <span class="sub" id="stages-note">Set a stop before any stage where you want to check in first.</span>
    </div>
    <div class="ah-stages" id="stages-list"></div>
  </section>

  <div class="ah-grid">
    <div class="ah-col">
      <section class="panel ah-stack" id="start-panel" aria-labelledby="start-heading">
        <h2 id="start-heading">Start a task</h2>
        <form class="ah-stack" id="start-form">
          <label class="label" for="task-prompt">What should the Agent work on?
            <textarea class="field" id="task-prompt" rows="3" placeholder="Describe the task, files or goal"></textarea>
          </label>
          <div id="start-fills" class="ah-stack"></div>
          <fieldset class="ah-fieldset">
            <legend>Your time for questions (minutes)</legend>
            <div class="ah-seg" id="time-seg" role="group" aria-label="Time for questions"></div>
          </fieldset>
          <div class="toolbar">
            <button type="submit" class="button primary">Start in Agent Canvas</button>
          </div>
        </form>
      </section>

      <section class="panel ah-stack" id="controls-panel" aria-labelledby="controls-heading" hidden>
        <h2 id="controls-heading">Controls</h2>
        <div id="controls-list" class="ah-stack"></div>
      </section>

      <section class="panel ah-stack" id="method-panel" aria-labelledby="method-heading">
        <details class="ah-fold">
          <summary id="method-heading">How this setup works</summary>
          <ul class="list" id="method-list"></ul>
        </details>
      </section>
    </div>

    <div class="ah-col">
      <section class="panel ah-stack" id="hidden-panel" hidden>
        <h2>Private task</h2>
        <p class="sub">This task read something private, so findings, choices and the Canvas picture stay inside the Agent.</p>
      </section>

      <section class="panel ah-stack" id="signs-panel" aria-labelledby="signs-heading" hidden>
        <h2 id="signs-heading">Watch signs</h2>
        <div class="ah-signs" id="signs-list"></div>
      </section>

      <section class="panel ah-stack" id="targets-panel" aria-labelledby="targets-heading" hidden>
        <h2 id="targets-heading">Targets</h2>
        <div class="ah-targets" id="targets-list"></div>
      </section>

      <section class="panel ah-stack" id="panels-wrap" aria-labelledby="panels-heading" hidden>
        <h2 id="panels-heading">Live panels</h2>
        <div id="panels-list" class="ah-stack"></div>
      </section>

      <section class="panel ah-stack" id="decisions-panel" aria-labelledby="decisions-heading" hidden>
        <h2 id="decisions-heading">Choices and guesses</h2>
        <div id="decisions-list" class="ah-stack"></div>
      </section>

      <section class="panel ah-stack" id="findings-panel" aria-labelledby="findings-heading" hidden>
        <h2 id="findings-heading">Findings and account</h2>
        <div id="findings-list" class="ah-stack"></div>
      </section>
    </div>
  </div>
</main>
<script type="application/json" data-mini-setup>${safeJson(setup)}</script>
<script>
(function () {
  var raw = document.querySelector("script[data-mini-setup]");
  var setup = raw ? JSON.parse(raw.textContent || "{}") : {};
  var TIMES = [
    { value: 0, label: "None" },
    { value: 2, label: "2" },
    { value: 5, label: "5" },
    { value: 10, label: "10" },
    { value: null, label: "Any" }
  ];
  var STAGE_WORDS = { next: "Next", now: "Working", held: "Stopped for you", done: "Done", skipped: "Skipped" };
  var draftFills = {};
  var draftControls = {};
  var draftStops = {};
  var draftMinutes = 5;
  var latestWork = null;

  (setup.fill || []).forEach(function (f) {
    draftFills[f.id] = "";
  });
  (setup.controls || []).forEach(function (c) {
    draftControls[c.id] = c.start !== undefined ? c.start : (c.shape === "steps" ? c.options[0] : c.shape === "number" ? c.min : false);
  });

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = String(text);
    return n;
  }

  function say(msg, warn) {
    var box = document.getElementById("notice");
    if (!msg) { box.hidden = true; box.textContent = ""; return; }
    box.hidden = false;
    box.dataset.tone = warn ? "warn" : "info";
    box.textContent = msg;
  }

  function renderMethod() {
    var list = document.getElementById("method-list");
    list.textContent = "";
    String(setup.method || "").split("\\n").filter(Boolean).forEach(function (line) {
      var li = el("li", "item", line);
      list.appendChild(li);
    });
  }

  function renderTime() {
    var seg = document.getElementById("time-seg");
    seg.textContent = "";
    var active = latestWork && latestWork.minutes !== undefined ? latestWork.minutes : draftMinutes;
    TIMES.forEach(function (t) {
      var btn = el("button", "", t.label);
      btn.type = "button";
      btn.setAttribute("aria-pressed", String(active === t.value));
      btn.addEventListener("click", function () {
        draftMinutes = t.value;
        if (latestWork && typeof mini !== "undefined" && mini.work) {
          mini.work.time(t.value).then(function (err) { if (err) say(err, true); else say(""); });
        } else {
          renderTime();
        }
      });
      seg.appendChild(btn);
    });
  }

  function renderFills() {
    var wrap = document.getElementById("start-fills");
    wrap.textContent = "";
    (setup.fill || []).forEach(function (f) {
      var id = "fill-" + f.id;
      var label = el("label", "label");
      label.setAttribute("for", id);
      label.textContent = f.label + (f.need ? " (helps most)" : "");
      var input = el("textarea", "field");
      input.id = id;
      input.rows = 2;
      if (f.hint) input.placeholder = f.hint;
      var current = latestWork && latestWork.fill && latestWork.fill[f.id] !== undefined ? latestWork.fill[f.id] : (draftFills[f.id] || "");
      input.value = current;
      input.addEventListener("input", function () {
        draftFills[f.id] = input.value;
      });
      input.addEventListener("change", function () {
        draftFills[f.id] = input.value;
        if (latestWork && typeof mini !== "undefined" && mini.work) {
          mini.work.fill(f.id, input.value).then(function (err) { if (err) say(err, true); else say(""); });
        }
      });
      label.appendChild(input);
      wrap.appendChild(label);
    });
  }

  function renderStages(work) {
    var list = document.getElementById("stages-list");
    list.textContent = "";
    var stages = (work && Array.isArray(work.stages) && work.stages.length)
      ? work.stages
      : (setup.stages || []).map(function (s) { return { id: s.id, label: s.label, about: s.about, state: "next", stop: !!draftStops[s.id] }; });
    stages.forEach(function (s, idx) {
      var card = el("article", "ah-stage");
      card.dataset.state = s.state || "next";
      var top = el("div", "ah-stage-top");
      var left = el("div", "ah-inline");
      left.appendChild(el("span", "ah-stage-num", String(idx + 1)));
      left.appendChild(el("h3", "", s.label));
      top.appendChild(left);
      top.appendChild(el("span", "ah-pill", STAGE_WORDS[s.state] || "Next"));
      card.appendChild(top);
      if (s.text || s.about) card.appendChild(el("p", "sub", s.text || s.about));
      if (idx > 0) {
        var stopped = work ? !!s.stop : !!draftStops[s.id];
        var btn = el("button", "button ah-stop", stopped ? "Stop set" : "Stop before");
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(stopped));
        btn.addEventListener("click", function () {
          var nextOn = !stopped;
          draftStops[s.id] = nextOn;
          if (work && typeof mini !== "undefined" && mini.work) {
            mini.work.stop(s.id, nextOn).then(function (err) { if (err) say(err, true); else say(""); });
          } else {
            renderStages(null);
          }
        });
        card.appendChild(btn);
      }
      list.appendChild(card);
    });
  }

  function renderControls(work) {
    var panel = document.getElementById("controls-panel");
    var list = document.getElementById("controls-list");
    var controls = (work && Array.isArray(work.controls) && work.controls.length)
      ? work.controls
      : (setup.controls || []).map(function (c) {
          return Object.assign({}, c, { value: draftControls[c.id] });
        });
    panel.hidden = controls.length === 0;
    list.textContent = "";
    controls.forEach(function (c) {
      var box = el("div", "ah-knob");
      var row = el("div", "ah-knob-row");
      row.appendChild(el("strong", "", c.label));
      if (c.shape === "switch") {
        var check = document.createElement("input");
        check.type = "checkbox";
        check.checked = c.value === true;
        check.setAttribute("aria-label", c.label);
        check.addEventListener("change", function () {
          draftControls[c.id] = check.checked;
          if (work && typeof mini !== "undefined" && mini.work) {
            mini.work.turn(c.id, check.checked).then(function (err) { if (err) say(err, true); else say(""); });
          }
        });
        row.appendChild(check);
        box.appendChild(row);
      } else if (c.shape === "number") {
        var readout = el("span", "sub", String(c.value) + (c.unit ? " " + c.unit : ""));
        row.appendChild(readout);
        box.appendChild(row);
        var range = document.createElement("input");
        range.type = "range";
        range.className = "ah-range";
        range.min = String(c.min !== undefined ? c.min : 0);
        range.max = String(c.max !== undefined ? c.max : 10);
        range.step = String(c.step !== undefined ? c.step : 1);
        range.value = String(c.value !== undefined ? c.value : range.min);
        range.setAttribute("aria-label", c.label);
        range.addEventListener("input", function () {
          readout.textContent = range.value + (c.unit ? " " + c.unit : "");
        });
        range.addEventListener("change", function () {
          var num = Number(range.value);
          draftControls[c.id] = num;
          if (work && typeof mini !== "undefined" && mini.work) {
            mini.work.turn(c.id, num).then(function (err) { if (err) say(err, true); else say(""); });
          }
        });
        box.appendChild(range);
      } else if (c.shape === "steps" && Array.isArray(c.options)) {
        row.appendChild(el("span", "sub", String(c.value || c.options[0])));
        box.appendChild(row);
        var seg = el("div", "ah-seg");
        c.options.forEach(function (opt) {
          var btn = el("button", "", opt);
          btn.type = "button";
          btn.setAttribute("aria-pressed", String(c.value === opt));
          btn.addEventListener("click", function () {
            draftControls[c.id] = opt;
            if (work && typeof mini !== "undefined" && mini.work) {
              mini.work.turn(c.id, opt).then(function (err) { if (err) say(err, true); else say(""); });
            } else {
              renderControls(null);
            }
          });
          seg.appendChild(btn);
        });
        box.appendChild(seg);
      }
      if (c.about) box.appendChild(el("p", "sub", c.about));
      list.appendChild(box);
    });
  }

  function renderPicture(work) {
    var card = document.getElementById("picture-card");
    var pic = work && !work.hidden ? work.picture : null;
    if (!pic || !pic.svg) { card.hidden = true; return; }
    card.hidden = false;
    document.getElementById("picture-heading").textContent = pic.title || "Canvas picture";
    document.getElementById("picture-goal").textContent = pic.goal || "";
    var kitTag = document.getElementById("kit-tag");
    if (work.kit && work.kit.name) { kitTag.hidden = false; kitTag.textContent = "Board kit: " + work.kit.name; }
    else { kitTag.hidden = true; }
    var img = document.getElementById("picture-img");
    img.src = pic.svg;
    img.alt = (pic.title || "Canvas picture") + (pic.goal ? " — " + pic.goal : "");
    var parts = document.getElementById("picture-parts");
    parts.textContent = "";
    (pic.parts || []).slice(0, 8).forEach(function (p) {
      parts.appendChild(el("span", "ah-pill", p.title + (p.state ? " · " + p.state : "")));
    });
  }

  function renderRight(work) {
    document.getElementById("hidden-panel").hidden = !(work && work.hidden);
    var signsPanel = document.getElementById("signs-panel");
    var signsList = document.getElementById("signs-list");
    signsList.textContent = "";
    var signs = work && Array.isArray(work.signs) ? work.signs : [];
    signsPanel.hidden = signs.length === 0;
    signs.forEach(function (s) {
      var item = el("div", "ah-sign");
      item.dataset.tone = s.tone || "none";
      item.appendChild(el("span", "sub", s.label));
      item.appendChild(el("strong", "", s.value));
      item.appendChild(el("span", "sub", s.why ? s.why + " (" + s.basis + ")" : s.basis));
      signsList.appendChild(item);
    });

    var targetsPanel = document.getElementById("targets-panel");
    var targetsList = document.getElementById("targets-list");
    targetsList.textContent = "";
    var targets = work && Array.isArray(work.targets) ? work.targets : [];
    targetsPanel.hidden = targets.length === 0;
    targets.forEach(function (t) {
      var card = el("div", "ah-target");
      card.appendChild(el("span", "sub", t.text));
      var nowVal = t.now !== undefined ? String(t.now) + (t.unit ? " " + t.unit : "") : "—";
      card.appendChild(el("div", "ah-big", nowVal));
      var meta = [t.before !== undefined ? "Was " + t.before : "", t.goal !== undefined ? "Goal " + t.goal : "", t.state].filter(Boolean).join(" · ");
      card.appendChild(el("span", "sub", meta));
      targetsList.appendChild(card);
    });

    var panelsWrap = document.getElementById("panels-wrap");
    var panelsList = document.getElementById("panels-list");
    panelsList.textContent = "";
    var panels = work && !work.hidden && Array.isArray(work.panels) ? work.panels : [];
    panelsWrap.hidden = panels.length === 0;
    panels.forEach(function (p) {
      var box = el("div", "ah-stack");
      box.appendChild(el("h3", "", p.title));
      if (p.note) box.appendChild(el("p", "sub", p.note));
      if (p.shape === "table" && Array.isArray(p.columns)) {
        var tbl = el("table", "ah-table");
        var tr = document.createElement("tr");
        p.columns.forEach(function (col) { tr.appendChild(el("th", "", col)); });
        var thead = document.createElement("thead");
        thead.appendChild(tr);
        tbl.appendChild(thead);
        var tbody = document.createElement("tbody");
        (p.cells || []).forEach(function (row) {
          var r = document.createElement("tr");
          row.forEach(function (cell) { r.appendChild(el("td", "", cell)); });
          tbody.appendChild(r);
        });
        tbl.appendChild(tbody);
        box.appendChild(tbl);
      } else if (p.shape === "bars" && Array.isArray(p.rows)) {
        var max = Math.max.apply(null, [1].concat(p.rows.map(function (r) { return Math.max(Number(r.value) || 0, Number(r.was) || 0); })));
        p.rows.forEach(function (r) {
          var row = el("div", "ah-bar-row");
          var head = el("div", "ah-knob-row");
          head.appendChild(el("span", "", r.label));
          head.appendChild(el("span", "sub", r.was !== undefined ? String(r.was) + " -> " + String(r.value) : String(r.value !== undefined ? r.value : r.text || "")));
          row.appendChild(head);
          var track = el("div", "ah-bar-track");
          var fill = el("div", "ah-bar-fill");
          fill.style.width = Math.round(Math.min(100, Math.max(4, ((Number(r.value) || 0) / max) * 100))) + "%";
          track.appendChild(fill);
          row.appendChild(track);
          box.appendChild(row);
        });
      } else if (Array.isArray(p.rows)) {
        var ul = el("ul", "list");
        p.rows.forEach(function (r) {
          var li = el("li", "item");
          li.appendChild(el("strong", "", r.label));
          li.appendChild(el("span", "sub", r.text !== undefined ? r.text : (r.value !== undefined ? String(r.value) : "")));
          ul.appendChild(li);
        });
        box.appendChild(ul);
      }
      panelsList.appendChild(box);
    });

    var decPanel = document.getElementById("decisions-panel");
    var decList = document.getElementById("decisions-list");
    decList.textContent = "";
    var choices = work && !work.hidden && Array.isArray(work.choices) ? work.choices : [];
    var guesses = work && !work.hidden && Array.isArray(work.guesses) ? work.guesses : [];
    decPanel.hidden = choices.length === 0 && guesses.length === 0;
    choices.forEach(function (c) {
      var box = el("div", "ah-choice");
      box.appendChild(el("strong", "", c.about || "Choice"));
      box.appendChild(el("p", "", c.text + (c.why ? " — " + c.why : "")));
      if (Array.isArray(c.options) && c.options.length) {
        var seg = el("div", "ah-seg");
        c.options.forEach(function (opt) {
          var btn = el("button", "", opt.label);
          btn.type = "button";
          btn.setAttribute("aria-pressed", String(opt.label === c.text));
          btn.addEventListener("click", function () {
            if (typeof mini !== "undefined" && mini.work) {
              mini.work.choose(c.id, opt.label).then(function (err) { if (err) say(err, true); else say(""); });
            }
          });
          seg.appendChild(btn);
        });
        box.appendChild(seg);
      }
      decList.appendChild(box);
    });
    guesses.forEach(function (g) {
      var box = el("div", "ah-guess");
      box.appendChild(el("strong", "", "Assumed: " + g.text));
      if (g.ifWrong) box.appendChild(el("p", "sub", "If wrong: " + g.ifWrong));
      var form = el("form", "ah-inline");
      var inp = el("input", "field");
      inp.type = "text";
      inp.placeholder = "Correct this assumption";
      inp.setAttribute("aria-label", "Correct assumption: " + g.text);
      var btn = el("button", "button", "Update");
      btn.type = "submit";
      form.appendChild(inp);
      form.appendChild(btn);
      form.addEventListener("submit", function (e) {
        e.preventDefault();
        if (!inp.value.trim()) return;
        if (typeof mini !== "undefined" && mini.work) {
          mini.work.correct(g.id, inp.value.trim()).then(function (err) { if (err) say(err, true); else { inp.value = ""; say(""); } });
        }
      });
      box.appendChild(form);
      decList.appendChild(box);
    });

    var findPanel = document.getElementById("findings-panel");
    var findList = document.getElementById("findings-list");
    findList.textContent = "";
    var found = work && !work.hidden && Array.isArray(work.found) ? work.found : [];
    var done = work && !work.hidden ? work.done : null;
    findPanel.hidden = found.length === 0 && !done;
    if (done) {
      findList.appendChild(el("p", "", done.text));
    }
    if (found.length) {
      var ul = el("ul", "list");
      found.forEach(function (f) { ul.appendChild(el("li", "item", f.text + (f.shown ? " (verified)" : ""))); });
      findList.appendChild(ul);
    }
  }

  function render(work) {
    latestWork = work;
    var pill = document.getElementById("live-pill");
    if (!work) { pill.textContent = "Ready"; pill.dataset.live = "false"; }
    else if (work.heldAt) { pill.textContent = "Stopped for you"; pill.dataset.live = "true"; }
    else if (work.running) { pill.textContent = "Working"; pill.dataset.live = "true"; }
    else { pill.textContent = "Idle"; pill.dataset.live = "false"; }
    renderTime();
    renderFills();
    renderStages(work);
    renderControls(work);
    renderPicture(work);
    renderRight(work);
  }

  document.getElementById("start-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var promptEl = document.getElementById("task-prompt");
    var stops = Object.keys(draftStops).filter(function (k) { return draftStops[k]; });
    if (typeof mini !== "undefined" && mini.work) {
      mini.work.start(promptEl.value.trim(), {
        fill: draftFills,
        minutes: draftMinutes,
        controls: draftControls,
        stops: stops,
        canvas: true
      }).then(function (msg) { say(msg || "Opened in Agent Canvas.", false); });
    } else {
      say("Add this app to Mini to start the Agent.", true);
    }
  });

  document.getElementById("open-canvas").addEventListener("click", function () {
    if (typeof mini !== "undefined" && mini.work && mini.work.openCanvas) {
      mini.work.openCanvas().then(function (msg) { if (msg) say(msg, false); });
    }
  });

  document.getElementById("open-board").addEventListener("click", function () {
    if (typeof mini !== "undefined" && mini.work && mini.work.openBoard) {
      mini.work.openBoard().then(function (msg) { if (msg) say(msg, false); });
    }
  });

  renderMethod();
  render(null);
  if (typeof mini !== "undefined" && mini.work) {
    mini.work.watch(function (work) { render(work); });
  }
})();
</script>
</body>
</html>
`;
}

/** Creates a ready-to-preview, ready-to-install Builder Draft for a custom Agent setup with Canvas integration. */
export async function buildAgentHarnessDraft(input: HarnessDraftInput, base: Draft, projectId: string): Promise<Draft> {
  const checked = checkName(input.name);
  if (checked.error) throw new Error(checked.error);
  const name = checked.name;
  const description = input.about.replace(/\s+/g, " ").trim().slice(0, 160) || `Custom Agent setup for ${name}.`;
  const icon = input.icon && isGlyph(input.icon) ? input.icon : "tools";
  const html = buildAgentHarnessHtml({ ...input, name, about: description });
  const app = await commit(undefined, {
    html,
    header: { name, description, icon, permissions: [] },
    ask: `Create an Agent setup app for ${name} with Canvas stages, controls${input.kit ? ` and the ${input.kit.name} board kit` : ""}.`,
    say: `Made ${name} with its Agent setup, Canvas stages, controls and live preview.`,
    status: "done",
    mine: true,
  });
  const seed = draftOf("focus");
  const keep = base.publisherId.trim() && base.publisherName.trim() && !isReservedId(base.publisherId);
  const publisherId = keep ? base.publisherId : seed.publisherId;
  const publisherName = keep ? base.publisherName : seed.publisherName;
  const next: Draft = {
    ...seed,
    projectId,
    id: suggestId({ name, publisherId }),
    name,
    description,
    publisherId,
    publisherName,
    surfaces: ["main"],
  };
  return withApp(next, app);
}

export const STANDALONE_SETUP_FORMAT = "mini.agent.setup";
export const STANDALONE_SETUP_VERSION = 1;
export const STANDALONE_SETUP_ENDING = ".mini-setup.json";
const STANDALONE_SETUP_MAX_BYTES = 128 * 1024;

function safeSetupFileName(name: string): string {
  const base = name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  return `${Array.from(base).slice(0, 60).join("").trim() || "Agent setup"}${STANDALONE_SETUP_ENDING}`;
}

/**
 * Export a custom Agent setup as a standalone `.mini-setup.json` file that Agent can import directly,
 * without packaging a full Builder `.minipkg` app bundle.
 */
export function exportStandaloneSetupFile(input: HarnessDraftInput): { name: string; text: string } {
  const block = buildSetupBlock(input);
  const name = String(block.name || "Agent setup");
  const { name: _n, kit, ...specRaw } = block;
  const spec = readSpec(specRaw);
  if ("error" in spec) throw new Error(spec.error);
  const payload = {
    format: STANDALONE_SETUP_FORMAT,
    version: STANDALONE_SETUP_VERSION,
    setup: {
      name,
      work: {
        spec,
        ...(isRecord(kit) ? { kit } : {}),
      },
    },
  };
  return { name: safeSetupFileName(name), text: `${JSON.stringify(payload, null, 2)}\n` };
}

/**
 * Read a standalone `.mini-setup.json` file (or raw setup block JSON) back into Builder's AgentSetupMaker draft shape.
 */
export function importStandaloneSetupFile(text: string): { ok: true; draft: HarnessDraftInput; kit?: BoardKit } | { ok: false; message: string } {
  if (typeof text !== "string" || !text.trim()) return { ok: false, message: "This file is empty." };
  if (new TextEncoder().encode(text).length > STANDALONE_SETUP_MAX_BYTES) {
    return { ok: false, message: "This setup file is larger than 128 KB." };
  }
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, message: "This file is not valid JSON." }; }
  if (!isRecord(raw)) return { ok: false, message: "This file does not contain an Agent setup." };

  let name = "";
  let specRaw: unknown;
  let kitRaw: unknown;
  if (raw.format !== undefined) {
    if (raw.format !== STANDALONE_SETUP_FORMAT || raw.version !== STANDALONE_SETUP_VERSION || !isRecord(raw.setup)) {
      return { ok: false, message: "This file is not a supported Mini Agent setup file." };
    }
    name = typeof raw.setup.name === "string" ? raw.setup.name.replace(/\s+/g, " ").trim().slice(0, 40) : "";
    const work = isRecord(raw.setup.work) ? raw.setup.work : undefined;
    specRaw = work?.spec;
    kitRaw = work?.kit;
  } else {
    const offer = readOffer(raw);
    if ("error" in offer) return { ok: false, message: offer.error };
    name = offer.name;
    specRaw = offer.spec;
    kitRaw = offer.kit;
  }

  if (!name) return { ok: false, message: "This setup has no name." };
  const spec = readSpec(specRaw);
  if ("error" in spec) return { ok: false, message: `This setup has no editable workflow: ${spec.error}` };

  let kit: BoardKit | undefined;
  if (isRecord(kitRaw)) {
    const checked = checkKit({ ...kitRaw, v: 1 }, { kept: true });
    if ("kit" in checked) kit = checked.kit;
  }

  const draft: HarnessDraftInput = {
    name,
    about: spec.about,
    method: spec.method,
    fits: [...spec.fits],
    stages: (spec.stages?.length ? spec.stages : [{ label: "Understand", about: "", art: "book" }, { label: "Work", about: "", art: "wrench" }, { label: "Verify", about: "", art: "check" }])
      .map((s) => ({ label: s.label, about: s.about ?? "", art: s.art ?? "" })),
    controls: (spec.controls ?? []).map((c): HarnessControlDraft =>
      c.shape === "steps"
        ? { label: c.label, ...(c.about ? { about: c.about } : {}), shape: "steps", options: [...c.options], start: c.start }
        : c.shape === "number"
          ? { label: c.label, ...(c.about ? { about: c.about } : {}), shape: "number", min: c.min, max: c.max, step: c.step, ...(c.unit ? { unit: c.unit } : {}), start: c.start }
          : { label: c.label, ...(c.about ? { about: c.about } : {}), shape: "switch", start: c.start },
    ),
    fill: spec.fill.map((f) => ({ id: f.id, label: f.label, role: f.role, ...(f.need ? { need: true } : {}), ...(f.hint ? { hint: f.hint } : {}) })),
    rules: spec.indicators.flatMap((i) => (i.rule ? [i.rule] : [])),
    ...(kit ? { kit } : {}),
  };
  return { ok: true, draft, ...(kit ? { kit } : {}) };
}
