// @vitest-environment happy-dom
// E11: the smoke run (build plan §1.10, with plan-review item 9). The frame's document is run in a fresh happy-dom window (its
// boot script, then the app's wrapped script), and `runSmoke` is driven with fake runs.
import { Window } from "happy-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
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
  TIMEOUT_MESSAGE,
} from "../src/core/app/smoke";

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
async function runInWindow(html: string, seed: Record<string, string> = {}) {
  const doc = smokeDoc(html, seed, "chan", { settleMs: 0, stepMs: 0 });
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
  });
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
    expect(SMOKE_SANDBOX).toBe("allow-scripts");
    expect(smokeDoc(html, {}, "c")).not.toContain("allow-modals");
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
    expect(Number.parseFloat(el.style.width)).toBeGreaterThan(0);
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
    expect(problems.filter((p) => p.severity === "warn").map((p) => p.code).sort()).toEqual(["layout.hidden", "layout.small"]);
    expect(run.passed).toBe(true);
  });

  it("reports an error with the button pressed before it", async () => {
    const html = page(`<button>Save</button>`, `document.querySelector('button').addEventListener('click', () => { throw new Error('boom'); });`);
    const report = await runInWindow(html);
    expect(report.errors).toEqual([expect.objectContaining({ message: "boom", trigger: "Save" })]);
  });
});

describe("runSmoke", () => {
  it("runs Empty, then With sample data seeded with up to 3 records per app: key from the first save", async () => {
    const seeds: Array<Record<string, string>> = [];
    const items = JSON.stringify([1, 2, 3, 4, 5].map((n) => ({ id: n })));
    const result = await runSmoke(
      async (seed) => {
        seeds.push(seed);
        return pass({ pressed: ["Add"], filled: 1, saved: seeds.length === 1 ? { "app:items": items, "app:name": '"Sam"', other: "x" } : {} });
      },
      { signal: signal() },
    );
    expect(seeds).toEqual([{}, { "app:items": JSON.stringify([{ id: 1 }, { id: 2 }, { id: 3 }]), "app:name": '"Sam"' }]);
    expect(result.sample).toEqual(seeds[1]);
    expect(result.run.steps.map((s) => s.action)).toEqual([
      `${PASS_NAMES.empty}: start`,
      `${PASS_NAMES.empty}: press buttons and fill fields`,
      `${PASS_NAMES.sample}: start`,
      `${PASS_NAMES.sample}: press buttons and fill fields`,
      "Layout",
    ]);
    expect(result.run.passed).toBe(true);
  });

  it("skips the second run when the app saved nothing", async () => {
    const runPass = vi.fn(async () => pass());
    const result = await runSmoke(runPass, { signal: signal() });
    expect(runPass).toHaveBeenCalledTimes(1);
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
});
