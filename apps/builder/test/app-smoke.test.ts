// @vitest-environment happy-dom
// E11: the smoke run (build plan §1.10, with plan-review item 9). The frame's document is run in a fresh happy-dom window (its
// boot script, then the app's wrapped script), and `runSmoke` is driven with fake runs.
import { Window } from "happy-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  FRESH_SEED,
  MAX_PRESSES,
  PASS_NAMES,
  readSmokePass,
  runSmoke,
  SMOKE_DEADLINE_MS,
  SMOKE_FIXTURE,
  SMOKE_FRAME_STYLE,
  SMOKE_SANDBOX,
  type SmokePass,
  smokeDoc,
  tryProblem,
  nearlyEmpty,
  noDataYet,
  themeOf,
  TIMEOUT_MESSAGE,
} from "../src/core/app/smoke";
import type { TryStep } from "../src/core/app/planread";

const page = (body: string, script: string, style = "") => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Test</title>
<style>${style}</style>
</head>
<body>
${body}
<script>
${script}
</script>
</body>
</html>`;

const scripts = (doc: string) => [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

let win: Window;
beforeEach(() => {
  win = new Window({ url: "http://localhost:7561/" });
});

/** Runs the smoke document of `html` in `win` and returns the frame's report. */
async function runInWindow(html: string, seed: Record<string, string> = {}, tries?: readonly TryStep[]) {
  const doc = smokeDoc(html, seed, "chan", { settleMs: 0, stepMs: 0 }, tries);
  // happy-dom has no layout: a height comes from the element's own style, else 40 px.
  Object.defineProperty(win.HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return Number.parseFloat(this.style.height) || 40;
    },
  });
  const sent: unknown[] = [];
  Object.defineProperty(win, "parent", { configurable: true, value: { postMessage: (message: unknown) => sent.push(message) } });
  win.document.write(doc.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
  const [boot, ...rest] = scripts(doc);
  new Function("window", boot ?? "")(win);
  const mb = (win as unknown as { __mb: unknown }).__mb;
  // Run here, the app's free names would reach this realm's globals, so it gets the window and document of `win`.
  new Function("__mb", "window", "document", rest.at(-1) ?? "")(mb, win, win.document);
  if (win.document.readyState !== "complete") win.dispatchEvent(new win.Event("load"));
  let report: SmokePass | null = null;
  await vi.waitFor(() => {
    const envelope = sent.find((m) => (m as { miniPreview?: number }).miniPreview === 1) as { channel: string; payload: string } | undefined;
    expect(envelope?.channel).toBe("chan");
    report = readSmokePass(JSON.parse(envelope?.payload ?? "null"));
    expect(report).not.toBeNull();
  }, { timeout: 20_000 });
  return report as unknown as SmokePass;
}

const pass = (over: Partial<SmokePass> = {}): SmokePass => ({ errors: [], warnings: [], pressed: [], skipped: [], filled: 0, saved: {}, ...over });
const signal = () => new AbortController().signal;

describe("the frame", () => {
  it("installs the dialog stubs and never asks for allow-modals", async () => {
    const html = page(
      `<button id="go">Archive</button>`,
      `document.getElementById('go').addEventListener('click', () => {
        if (window.confirm('Sure?')) localStorage.setItem('app:archived', JSON.stringify([window.alert('x') === undefined, window.prompt('y')]));
      });`,
    );
    const report = await runInWindow(html);
    const w = win as unknown as { confirm(): unknown; alert(): unknown; prompt(): unknown };
    expect(w.confirm()).toBe(true);
    expect(w.alert()).toBeUndefined();
    expect(w.prompt()).toBeNull();
    expect(report.pressed).toEqual(["Archive"]);
    expect(report.saved).toEqual({ "app:archived": "[true,null]" });
    expect(report.errors).toEqual([]);
    // A form's submit has to reach the app, as it does once installed; the page's CSP still sends it nowhere.
    expect(SMOKE_SANDBOX).toBe("allow-scripts allow-forms");
    expect(smokeDoc(html, {}, "c")).toContain("form-action 'none'");
    expect(smokeDoc(html, {}, "c")).not.toContain("allow-modals");
  });

  it("says what the last step was and what the page read when a worked example goes wrong, and picks a choice by its words", async () => {
    const html = page(
      `<label>Stage <select id="s"><option value="n">New</option><option value="w">Won</option></select></label><button id="go">Save lead</button><p id="out">Nothing saved</p>`,
      `document.getElementById('go').addEventListener('click', () => { document.getElementById('out').textContent = 'Saved as ' + document.getElementById('s').value; });`,
    );
    const steps: TryStep[] = [{ kind: "fill", name: "Stage", value: "Won" }, { kind: "press", name: "Save lead" }, { kind: "expect", text: "Total 5" }];
    const report = await runInWindow(html, {}, steps);
    expect(report.tried?.failed).toMatchObject({ after: true, last: 'pressing "Save lead"' });
    expect(report.tried?.failed?.saw).toContain("Saved as w");
    const told = tryProblem(report.tried ?? { done: 0, total: 0 });
    expect(told).toMatchObject({ code: "try.failed", severity: "warn" });
    expect(told?.message).toContain('after pressing "Save lead", the text "Total 5" showing did not hold. The page then read: "');
  });

  it("sits in the viewport unseen, never hidden or off screen, so Chromium does not throttle its timers", () => {
    // Live test 2026-12-15: with visibility:hidden at left:-10000px, ten 40 ms timeouts took ~9.9 s and a 146-line app timed out.
    const el = win.document.createElement("iframe");
    el.style.cssText = SMOKE_FRAME_STYLE;
    expect(el.style.visibility).not.toBe("hidden");
    expect(el.style.display).not.toBe("none");
    expect(Number.parseFloat(el.style.left)).toBeGreaterThanOrEqual(0);
    expect(Number.parseFloat(el.style.top)).toBeGreaterThanOrEqual(0);
    expect(el.style.opacity).toBe("0");
    expect(el.style.pointerEvents).toBe("none");
    // Desktop size, so the layout lint measures what a person sees in Mini's window.
    expect(SMOKE_FRAME_STYLE).toContain("width:min(1280px,100vw);height:min(800px,100vh)");
  });

  it("skips delete-like buttons, fills text fields with Test and presses Enter", async () => {
    const html = page(
      `<form id="f"><input id="name" placeholder="Name"></form>
       <button>Add</button><button>Delete all</button><button>Remove</button><button>Clear</button><button>Reset</button>
       <button aria-label="Delete item">×</button>`,
      `const seen = [];
       document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); seen.push('submit:' + document.getElementById('name').value); });
       for (const b of document.querySelectorAll('button')) b.addEventListener('click', () => {
         seen.push(b.textContent);
         localStorage.setItem('app:seen', JSON.stringify(seen));
       });`,
    );
    const report = await runInWindow(html);
    expect(report.pressed).toEqual(["Add"]);
    expect(report.skipped).toEqual(["Delete all", "Remove", "Clear", "Reset", "Delete item"]);
    expect(report.filled).toBe(1);
    expect(JSON.parse(report.saved["app:seen"] ?? "[]")).toEqual(["submit:Test", "Add"]);
  });

  it("presses at most 40 buttons", async () => {
    const html = page(`<div id="list"></div>`, `
      const list = document.getElementById('list');
      const add = () => { const b = document.createElement('button'); b.textContent = 'More'; b.addEventListener('click', add); list.append(b); };
      add();`);
    const report = await runInWindow(html);
    expect(report.pressed).toHaveLength(MAX_PRESSES);
  });

  it("lint flags a button hidden with opacity:0 and a 20 px button", async () => {
    const html = page(
      `<button style="opacity:0">Edit</button><button style="height:20px">Tiny</button><button>Fine</button>
       <label style="height:32px"><input type="checkbox" style="opacity:0;height:12px"> Done</label>`,
      `document.body.dataset.ok = '1';`,
    );
    const report = await runInWindow(html);
    expect(report.warnings).toContainEqual({ code: "layout.hidden", label: "Edit" });
    expect(report.warnings).toContainEqual({ code: "layout.small", label: "Tiny" });
    expect(report.warnings.map((w) => w.label)).not.toContain("Fine");
    expect(report.warnings.map((w) => w.label)).not.toContain("Done");
    // An invisible button is not pressed either.
    expect(report.pressed).toEqual(["Tiny", "Fine"]);

    const { problems, run } = await runSmoke(async () => report, { signal: signal() });
    // happy-dom has no layout, so the look lint (overlap, blank and the rest) is left to a real browser.
    const controls = problems.filter((p) => p.severity === "warn" && (p.code === "layout.hidden" || p.code === "layout.small"));
    expect(controls.map((p) => p.code).sort()).toEqual(["layout.hidden", "layout.small"]);
    expect(run.passed).toBe(true);
  });

  it("reports an error with the button pressed before it", async () => {
    const html = page(`<button>Save</button>`, `document.querySelector('button').addEventListener('click', () => { throw new Error('boom'); });`);
    const report = await runInWindow(html);
    expect(report.errors).toEqual([expect.objectContaining({ message: "boom", trigger: "Save" })]);
  });
});

describe("runSmoke", () => {
  it("runs Empty, then With sample data seeded with up to 3 records per app: key from the first save, then Started fresh", async () => {
    const seeds: Array<Record<string, string>> = [];
    const items = JSON.stringify([1, 2, 3, 4, 5].map((n) => ({ id: n })));
    const result = await runSmoke(
      async (seed) => {
        seeds.push(seed);
        return pass({ pressed: ["Add"], filled: 1, saved: seeds.length === 1 ? { "app:items": items, "app:name": '"Sam"', other: "x" } : {} });
      },
      { signal: signal() },
    );
    expect(seeds).toEqual([{}, { "app:items": JSON.stringify([{ id: 1 }, { id: 2 }, { id: 3 }]), "app:name": '"Sam"' }, { "app:seeded": "1" }]);
    expect(FRESH_SEED).toEqual({ "app:seeded": "1" });
    expect(result.sample).toEqual(seeds[1]);
    expect(result.run.steps.map((s) => s.action)).toEqual([
      `${PASS_NAMES.empty}: start`,
      `${PASS_NAMES.empty}: press buttons and fill fields`,
      `${PASS_NAMES.sample}: start`,
      `${PASS_NAMES.sample}: press buttons and fill fields`,
      `${PASS_NAMES.fresh}: start`,
      `${PASS_NAMES.fresh}: press buttons and fill fields`,
      "Layout",
    ]);
    expect(result.run.passed).toBe(true);
  });

  it("skips the sample run when the app saved nothing, and still starts it fresh", async () => {
    const runPass = vi.fn(async () => pass());
    const result = await runSmoke(runPass, { signal: signal() });
    expect(runPass.mock.calls.map((call) => (call as unknown[])[0])).toEqual([{}, { "app:seeded": "1" }]);
    expect(result.run.steps).toContainEqual(expect.objectContaining({ action: `${PASS_NAMES.sample}: skipped`, ok: true }));
  });

  it("returns a FixtureRun named Smoke run; an uncaught error fails it and becomes a repairable problem", async () => {
    const result = await runSmoke(async () => pass({ errors: [{ message: "x is not defined", line: 12, trigger: "Add" }], pressed: ["Add"] }), {
      signal: signal(),
    });
    expect(result.run).toEqual({
      fixture: SMOKE_FIXTURE,
      passed: false,
      steps: [
        { action: "Empty: start", ok: true },
        { action: "Empty: press buttons and fill fields", ok: false, error: 'The app hit an error: x is not defined. (after "Add")' },
        { action: "With sample data: skipped", ok: true, output: expect.any(String) },
        { action: "Started fresh: start", ok: true },
        { action: "Started fresh: press buttons and fill fields", ok: false, error: 'The app hit an error: x is not defined. (after "Add")' },
        { action: "Layout", ok: true, output: "Every button and field can be seen and pressed." },
      ],
    });
    expect(SMOKE_FIXTURE).toBe("Smoke run");
    expect(result.problems).toEqual([{ code: "js.error", severity: "error", message: "The app hit an error: x is not defined.", line: 12, after: "Add" }]);
  });

  it("turns a parse error into js.syntax and does not run With sample data", async () => {
    const runPass = vi.fn(async () => pass({ syntax: { message: "Unexpected token '}'", line: 9 }, saved: { "app:a": "[1]" } }));
    const result = await runSmoke(runPass, { signal: signal() });
    expect(runPass).toHaveBeenCalledTimes(1);
    expect(result.problems).toEqual([expect.objectContaining({ code: "js.syntax", severity: "error", line: 9 })]);
    expect(result.run.passed).toBe(false);
  });

  it("fails with 'The app took too long to start.' at the deadline and ends the run's frame", async () => {
    expect(SMOKE_DEADLINE_MS).toBe(15_000);
    let passSignal: AbortSignal | undefined;
    const runPass = vi.fn((_seed: Record<string, string>, s: AbortSignal) => {
      passSignal = s;
      return new Promise<SmokePass>(() => undefined);
    });
    const result = await runSmoke(runPass, { signal: signal(), deadlineMs: 20 });
    expect(runPass).toHaveBeenCalledTimes(1);
    expect(passSignal?.aborted).toBe(true);
    expect(result.run.passed).toBe(false);
    expect(result.run.steps[0]).toEqual({ action: "Empty: start", ok: false, error: TIMEOUT_MESSAGE });
    expect(TIMEOUT_MESSAGE).toBe("The app took too long to start.");
    expect(result.problems).toEqual([{ code: "app.timeout", severity: "error", message: TIMEOUT_MESSAGE }]);
  });

  it("stops when the caller aborts", async () => {
    const controller = new AbortController();
    const done = runSmoke((_seed, s) => new Promise<SmokePass>((_, reject) => s.addEventListener("abort", () => reject(s.reason))), {
      signal: controller.signal,
    });
    controller.abort(new Error("stopped"));
    await expect(done).rejects.toThrow("stopped");
  });
});

describe("readSmokePass", () => {
  it("trims what the frame sends and drops what it should not", () => {
    expect(readSmokePass({ type: "other" })).toBeNull();
    const read = readSmokePass({
      type: "smoke-report",
      errors: [{ message: "a".repeat(500), line: -3 }, "junk"],
      warnings: [{ code: "layout.small", label: "Go" }, { code: "nope", label: "x" }],
      pressed: ["Go"],
      skipped: [],
      filled: 2.7,
      saved: { "app:x": [1, 2] },
    });
    expect(read?.errors).toEqual([{ message: "a".repeat(300), line: null }]);
    expect(read?.warnings).toEqual([{ code: "layout.small", label: "Go" }]);
    expect(read?.filled).toBe(2);
    expect(read?.saved).toEqual({ "app:x": "[1,2]" });
  });

  it("accepts the look lint's codes and turns them into plain repair lines", async () => {
    const codes = ["layout.overlap", "layout.overflow", "layout.clipped", "layout.contrast", "layout.blank"];
    const read = readSmokePass({
      type: "smoke-report",
      errors: [],
      warnings: [
        { code: "layout.overlap", label: '"Total" and "Groceries"' },
        { code: "layout.overflow", label: "page" },
        { code: "layout.clipped", label: "A long title" },
        { code: "layout.contrast", label: '"Due today" (2.1:1)' },
        { code: "layout.blank", label: "first screen" },
      ],
      pressed: [],
      skipped: [],
      filled: 0,
      saved: {},
    });
    expect(read?.warnings.map((w) => w.code)).toEqual(codes);
    const { problems, run } = await runSmoke(async () => read ?? Promise.reject(new Error("unread")), { signal: signal() });
    expect(run.passed).toBe(true);
    expect(problems.every((p) => p.severity === "warn")).toBe(true);
    expect(problems.map((p) => p.message)).toEqual([
      'Text overlaps other text: "Total" and "Groceries". Give each label its own space (grid or flex with a gap; SVG labels outside the shapes).',
      "The page scrolls sideways at desktop width. Let wide parts wrap or shrink (min-width:0, flex-wrap, max-width:100%).",
      'Text is cut off: "A long title". Let it wrap, or end it with an ellipsis.',
      'Text is hard to read: "Due today" (2.1:1). Use var(--text) or var(--muted) on var(--page) or var(--card), and var(--on-accent) on accent fills.',
      "The first screen is nearly empty. On first run, save the brief's SAMPLE content so the app opens full.",
    ]);
  });

  it("says what a narrow window and the largest text do to a page", async () => {
    const pass = (warnings: unknown[]) => readSmokePass({ type: "smoke-report", errors: [], warnings, pressed: [], skipped: [], filled: 0, saved: {} });
    const seen = pass([{ code: "layout.squeezed", label: "Internet for the shop" }, { code: "layout.overflow", label: "page", larger: true }, { code: "layout.clipped", label: "Late", larger: "yes" }]);
    expect(seen?.warnings).toEqual([{ code: "layout.squeezed", label: "Internet for the shop" }, { code: "layout.overflow", label: "page", larger: true }, { code: "layout.clipped", label: "Late" }]);
    const { problems } = await runSmoke(async (_seed, _signal, mode) => (mode?.kind === "narrow" ? seen : pass([])) ?? Promise.reject(new Error("unread")), { signal: signal(), narrow: true });
    const messages = problems.map((p) => p.message);
    expect(messages).toContain('In a narrow window: Text is squeezed into a column a few letters wide: "Internet for the shop". Let the row wrap (flex-wrap, and a flex-basis of about 9em on its text).');
    expect(messages).toContain("In a narrow window (390 px) with the text size set to Largest the page scrolls sideways. Let rows wrap, and stack columns in a media query.");
  });

  it("looks for a nearly empty first screen only in the Empty run", () => {
    const config = (seed: Record<string, string>) => /"blank":(true|false)/.exec(smokeDoc("<p>x</p>", seed, "c"))?.[1];
    expect(config({})).toBe("true");
    expect(config({ ...FRESH_SEED })).toBe("false");
    expect(config({ "app:items": "[1]" })).toBe("false");
  });
});

describe("both themes", () => {
  it("runs Started fresh dark and the other passes light, and says which theme a finding came from", async () => {
    expect(themeOf({ ...FRESH_SEED })).toBe("dark");
    expect(themeOf({})).toBe("light");
    expect(themeOf({ "app:seeded": "1", "app:items": "[]" })).toBe("light");
    expect(smokeDoc("<p>x</p>", { ...FRESH_SEED }, "c")).toContain('"theme":"dark"');
    expect(smokeDoc("<p>x</p>", {}, "c")).toContain('"theme":"light"');

    const warning = { code: "layout.contrast" as const, label: '"Total" (2.1:1)' };
    const runPass = async (seed: Record<string, string>) => pass({ warnings: themeOf(seed) === "dark" ? [warning] : [] });
    const { problems } = await runSmoke(runPass, { signal: signal() });
    const contrast = problems.filter((p) => p.code === "layout.contrast");
    expect(contrast).toHaveLength(1);
    expect(contrast[0].message).toContain("(dark theme)");
  });
});

describe("false alarms the look lint leaves out", () => {
  it("a chart whose every number is zero has no data yet, so no marks is right; any other number is a chart to draw", () => {
    for (const empty of [["0", "Dec 5", "Dec 6"], ["$0.00", "0", "Mon"], ["0 kg", "0%"]]) expect(noDataYet(empty)).toBe(true);
    for (const full of [["0", "50", "100"], ["Dec 5", "Dec 6"], ["$12.40", "$0.00"], []]) expect(noDataYet(full)).toBe(false);
  });

  it("a timer, a calculator or a small game is not an empty first screen; a page with one line and a button is", () => {
    const base = { things: 2, chars: 9, controls: 0, drawing: false, big: false };
    expect(nearlyEmpty(base)).toBe(true);
    expect(nearlyEmpty({ ...base, controls: 1 })).toBe(true);
    expect(nearlyEmpty({ ...base, big: true, controls: 1 })).toBe(false); // a timer: 00:00 and Start
    expect(nearlyEmpty({ ...base, controls: 16 })).toBe(false); // a calculator's keys
    expect(nearlyEmpty({ ...base, drawing: true })).toBe(false); // a game board
    expect(nearlyEmpty({ ...base, big: true })).toBe(true); // a big number alone, nothing to do
    expect(nearlyEmpty({ things: 6, chars: 80, controls: 1, drawing: false, big: false })).toBe(false);
  });

  it("passes the helpers into the frame by key, so the frame script stands alone", () => {
    const doc = smokeDoc("<!doctype html><html><head></head><body><p>x</p><script>1</script></body></html>", {}, "c");
    expect(doc).toContain("noDataYet:(function");
    expect(doc).toContain("nearlyEmpty:(function");
  });
});
