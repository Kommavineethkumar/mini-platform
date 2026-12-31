// Made apps for everyone (docs/design/builder-ease.md): what the look with a keyboard and a screen reader reports, what is put right
// by code, the engine's step before an app is handed over, and the help in the page itself. Colours and boxes need a real
// browser: `node tools/builder-eval/ease.mjs apps/builder/test/ease/*.html` looks at the same careless apps in Chrome.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { type EaseFinding, easeLine, easeProblems, type EaseReport, readEase } from "../src/core/app/ease";
import { asksColour, easeByCode, easeMessages, easeScore, newFindings } from "../src/core/app/easeFix";
import { easeBootSource } from "../src/core/app/easeHelp";
import { type ModelOptions, PROGRESS, runTurn, type TurnRequest } from "../src/core/app/engine";
import type { PromptMessage } from "../src/core/app/prompt";
import { appBootSource } from "../src/core/app/runtime";
import { runSmoke, type SmokePass } from "../src/core/app/smoke";
import { problemFindings } from "../src/core/testRun";
import type { ModelChunk } from "@mini/sdk";
import { runApp } from "./smokeRun";

const finding = (kind: EaseFinding["kind"], more: Partial<EaseFinding> = {}): EaseFinding => ({ kind, what: "Milk", where: "", tag: "<div class=\"row\">", ...more });
const report = (...findings: EaseFinding[]): EaseReport => ({ findings, screens: 1, controls: 4, pressed: 2, texts: 9 });
// biome-ignore lint/suspicious/noTemplateCurlyInString: the page writes it, not the test
const PAGE = '<!doctype html><html lang="en"><head><style>.row{color:red}</style></head><body><button class="x" data-del="1">×</button><p class="row">Milk</p><script>const a = `<button class="x" data-del="${1}">×</button>`;</script></body></html>';

describe("the report of the look", () => {
  it("keeps what is well formed and nothing that could write into a style rule", () => {
    const read = readEase({ findings: [
      { kind: "contrast", what: " Total  cost ", tag: "<b>", ratio: 2.34, need: 4.5, themes: ["dark", "blue"], sel: ".row b", reach: 3, hits: 2, ok: ["--danger 70", "--text", "#ffffff", "solid", "url(x)", "--x;}"] },
      { kind: "ring", what: "", tag: "<a>", sel: ".a{}body", reach: 1 },
      { kind: "nonsense", what: "x" }, null,
    ], screens: 2, controls: "9", pressed: 1, texts: 3 });
    expect(read?.findings).toEqual([
      { kind: "contrast", what: "Total cost", where: "", tag: "<b>", ratio: 2.3, need: 4.5, themes: ["dark"], hits: 2, sel: ".row b", reach: 3, ok: ["--danger 70", "--text", "#ffffff", "solid"] },
      { kind: "ring", what: "part", where: "", tag: "<a>" },
    ]);
    expect(read).toMatchObject({ screens: 2, controls: 0, pressed: 1, texts: 3 });
    expect(readEase({ findings: "no" })).toBeUndefined();
  });

  it("says the worst first, as warnings, and what puts each right", () => {
    const problems = easeProblems(report(finding("heading"), finding("contrast", { ratio: 2, need: 4.5, themes: ["dark"] }), finding("reach")));
    expect(problems.map((p) => [p.code, p.severity])).toEqual([["ease.reach", "warn"], ["ease.contrast", "warn"], ["ease.heading", "warn"]]);
    expect(problems[0]?.message).toContain('"Milk" can be pressed with a mouse only');
    expect(problems[1]?.message).toContain("in dark mode: 2 to 1, and it needs 4.5");
    expect(easeLine(report())).toContain("Everything can be reached and pressed with the keyboard");
  });

  it("shows what is left in Test and fix, but not what its own copies measure", () => {
    const shown = problemFindings(easeProblems(report(finding("reach"), finding("picture"), finding("contrast", { ratio: 2, need: 4.5 }), finding("name"))));
    expect(shown.map((f) => [f.title, f.severity])).toEqual([["“Milk” can be pressed with a mouse only", "hard"], ["A picture has no words", "minor"]]);
  });
});

describe("what code puts right", () => {
  const css = (f: EaseFinding) => easeByCode(PAGE, [f]).html.split('<style id="fit-and-finish">')[1]?.split("</style>")[0]?.trim() ?? "";
  it("gives faint words the nearest colour that can be read, and keeps their own where it can", () => {
    const faint = { sel: ".row", reach: 1, hits: 1 };
    expect(css(finding("contrast", { ...faint, ok: ["--danger 70", "--text"] }))).toBe(".row { color: color-mix(in srgb, var(--danger) 70%, var(--text)) !important; }");
    expect(css(finding("contrast", { ...faint, ok: ["--muted"], part: "placeholder" }))).toBe(".row::placeholder { color: var(--muted) !important; }");
    expect(css(finding("contrast", { ...faint, ok: ["#1b1b1f"], part: "fill" }))).toBe(".row { fill: #1b1b1f !important; }");
    expect(css(finding("contrast", { ...faint, ok: ["solid", "--text"] }))).toBe(".row { opacity: 1 !important; }");
  });
  it("leaves words alone when the rule would take the colour of many that could be read, or nothing fits", () => {
    expect(easeByCode(PAGE, [finding("contrast", { sel: ".row", reach: 9, hits: 1, ok: ["--text"] })])).toEqual({ html: PAGE, tried: 0 });
    expect(easeByCode(PAGE, [finding("contrast", { sel: ".row", reach: 1, hits: 1 }), finding("contrast", { ok: ["--text"] })]).tried).toBe(0);
  });
  it("shows where the keyboard is, also on a box that its label draws", () => {
    expect(css(finding("ring", { sel: ".row" }))).toContain(".row:focus-visible {");
    expect(css(finding("ring"))).toContain(":is(a, button, input, select, textarea, summary, [tabindex]):focus-visible {");
    expect(css(finding("ring", { sel: ".tick", tag: '<input class="tick" type="checkbox">' }))).toContain("label:has(.tick:focus-visible)");
  });
  it("names a button that is only a sign, wherever the page writes it", () => {
    const { html, tried } = easeByCode(PAGE, [finding("name", { tag: '<button class="x" data-del="1">', glyph: "×", note: "button" })]);
    expect(tried).toBe(1);
    expect(html.match(/aria-label="Remove"/g)).toHaveLength(2);
  });
  it("counts a change's own faults only, and hears when the person chose the colour", () => {
    const old = finding("contrast", { sel: ".row", what: "Milk" });
    expect(newFindings([finding("contrast", { sel: ".row", what: "Bread" }), finding("reach")], [old]).map((f) => f.kind)).toEqual(["reach"]);
    expect(easeScore([finding("reach"), finding("heading")])).toBe(4);
    expect(asksColour("Make the total light grey")).toBe(true);
    expect(asksColour("Add a search box")).toBe(false);
  });
  it("tells the model where each is drawn", () => {
    const text = easeMessages(PAGE, [finding("reach")])?.[1]?.content ?? "";
    expect(text).toContain('- "Milk" can be pressed with a mouse only.');
    expect(text).toContain('It is drawn as <div class="row">');
  });
});

const APP = `@@SAY Made a list.\n@@APP\n{"name":"List","description":"A list.","icon":"check","permissions":[]}\n@@END\n<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><title>List</title><style>.quiet2{color:#cccccc}</style></head>\n<body><h1>List</h1><div class="open" id="open">Milk</div><p class="quiet2" id="n">2 left</p>\n<script>\ndocument.getElementById("open").addEventListener("click", () => { document.getElementById("n").textContent = "1 left"; });\n</script></body></html>`;
const edit = (from: string, to: string) => `<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE`;
const REAL_BUTTON = edit('<div class="open" id="open">Milk</div>', '<button class="open" id="open">Milk</button>');
const reach = finding("reach", { sel: ".open", tag: '<div class="open" id="open">' });
const faint = finding("contrast", { what: "2 left", sel: ".quiet2", reach: 1, hits: 1, ratio: 1.6, need: 4.5, ok: ["--muted"] });
/** What the look would find in this page. */
const look = async (html: string) => ({ problems: [], ease: report(...(html.includes('<div class="open"') ? [reach] : []), ...(/quiet2 \{ color: var\(--muted\)/.test(html) || !html.includes("#cccccc") ? [] : [faint])) });

function turn(replies: readonly (string | Error)[], extra: Partial<TurnRequest> = {}) {
  const calls: PromptMessage[][] = [], lines: string[] = [], looked: string[] = [];
  const model = async function* (messages: PromptMessage[], _options: ModelOptions): AsyncIterable<ModelChunk> {
    const reply = replies[calls.push(messages) - 1];
    if (reply === undefined) throw new Error(`No reply scripted for call ${calls.length}`);
    if (reply instanceof Error) throw reply;
    yield { type: "text", text: reply };
    yield { type: "done" };
  };
  const req: TurnRequest = { draft: draftOf("focus"), ask: "A list", model, signal: new AbortController().signal, emit: (l) => lines.push(l), ...extra, smoke: async (html, signal) => { looked.push(html); return extra.smoke ? extra.smoke(html, signal) : look(html); } };
  return { req, calls, lines, looked };
}
const made = async (req: TurnRequest) => { const r = await runTurn(req); expect(r).toMatchObject({ status: "done", committed: true }); return r.draft; };

describe("before an app is handed over", () => {
  it("puts right by code what it can, asks once for the rest, and looks again each time", async () => {
    const { req, calls, lines } = turn([APP, REAL_BUTTON]);
    const html = (await made(req)).app?.html ?? "";
    expect(html).toContain(".quiet2 { color: var(--muted) !important; }");
    expect(html).toContain('<button class="open" id="open">');
    expect(calls).toHaveLength(2);
    expect(calls[1]?.[1]?.content.split("What was found:")[1]).not.toContain("2 left");
    expect(lines).toEqual(expect.arrayContaining([PROGRESS.easing, PROGRESS.easeFix]));
  });

  it("asks nothing when code was enough, and nothing at all when nobody would trip", async () => {
    const quick = turn([APP.replace('<div class="open" id="open">Milk</div>', '<button id="open">Milk</button>')]);
    await made(quick.req);
    expect(quick.calls).toHaveLength(1);
    const fine = turn([APP], { smoke: async () => ({ problems: [], ease: report() }) });
    await made(fine.req);
    expect([fine.calls.length, fine.looked.length]).toEqual([1, 1]);
  });

  it("keeps the app as it was when the fix misses, breaks it, takes something away or never comes", async () => {
    for (const reply of ["@@OK", "Looks fine.", edit("<nope>", "<p>"), edit('<div class="open" id="open">Milk</div>', ""), new Error("The model is busy.")]) {
      expect((await made(turn([APP, reply]).req)).app?.html, String(reply)).toContain('<div class="open" id="open">');
    }
    const breaks = async (html: string) => ({ ...(await look(html)), problems: html.includes("<button class=\"open\"") ? [{ code: "js.error", message: "It broke." }] : [] });
    expect((await made(turn([APP, REAL_BUTTON], { smoke: breaks }).req)).app?.html).toContain('<div class="open" id="open">');
  });

  it("keeps the blocks that fit when another of the same reply does not", async () => {
    const html = (await made(turn([APP, `${edit("<p>Not in this file at all</p>", "<p>")}\n${REAL_BUTTON}`]).req)).app?.html;
    expect(html).toContain('<button class="open" id="open">');
  });

  it("asks no model with a small memory", async () => {
    const { req, calls } = turn([APP], { contextWindow: 8192 });
    expect((await made(req)).app?.html).toContain(".quiet2 { color: var(--muted) !important; }");
    expect(calls).toHaveLength(1);
  });

  it("lets a change answer for what it brought, and keeps a colour that was asked for", async () => {
    const draft = await made(turn([APP, "@@OK"]).req);
    const words = turn([edit("<h1>List</h1>", "<h1>My list</h1>")], { draft, ask: "Call it My list on the page" });
    await made(words.req);
    expect(words.calls).toHaveLength(1);
    const pale = edit('<p class="quiet2"', '<p class="pale" style="color:#dddddd">Hi</p><p class="quiet2"');
    const hi = finding("contrast", { what: "Hi", sel: ".pale", reach: 1, hits: 1, ratio: 1.3, need: 4.5, ok: ["--text"] });
    const smoke = async (html: string) => { const r = await look(html); return html.includes("pale") && !html.includes(".pale { color") ? { ...r, ease: report(...r.ease.findings, hi) } : r; };
    expect((await made(turn([pale], { draft, ask: "Say hi", smoke }).req)).app?.html).toContain(".pale { color: var(--text) !important; }");
    expect((await made(turn([pale], { draft, ask: "Say hi in pale grey", smoke }).req)).app?.html).not.toContain(".pale { color");
  });
});

describe("the look in the frame", () => {
  it("runs beside the smoke run, and its findings do not fail it", async () => {
    const pass = (over: Partial<SmokePass> = {}): SmokePass => ({ errors: [], warnings: [], pressed: [], skipped: [], filled: 0, saved: {}, ...over }) as SmokePass;
    const modes: unknown[] = [];
    const result = await runSmoke(async (_seed, _signal, mode) => { modes.push(mode?.kind); return mode?.kind === "ease" ? pass({ ease: report(reach) }) : pass(); }, { signal: new AbortController().signal, ease: true });
    expect(modes.filter((m) => m === "ease")).toHaveLength(1);
    expect(result.run.passed).toBe(true);
    expect(result.ease?.findings).toHaveLength(1);
    expect(result.problems.map((p) => p.code)).toContain("ease.reach");
  });

  it("reports from a made page without an error", async () => {
    const page = readFileSync(new URL("./ease/memory.html", import.meta.url), "utf8");
    const got = await runApp(page, {}, undefined, { kind: "ease" });
    expect(got.ease?.screens).toBeGreaterThan(0);
  });

  it("waits for a busy page to give the keyboard its place back, and says when it never does", async () => {
    // The help in the page hands the place on; here it gets round to that late, or not at all.
    const page = (focus: string) => `<!doctype html><html><head></head><body><h1>Milk</h1><p id="box"><button id="go">Take it</button></p>
      <script>
      document.getElementById("go").addEventListener("click", () => {
        const own = window.HTMLElement.prototype.focus;
        window.HTMLElement.prototype.focus = function (o) { ${focus} };
        document.getElementById("box").innerHTML = '<button id="go">Take it</button>';
      });
      </script></body></html>`;
    const lost = async (html: string) => (await runApp(html, {}, undefined, { kind: "ease" })).ease?.findings.filter((f) => f.kind === "lost").map((f) => f.what);
    expect(await lost(page("setTimeout(() => own.call(this, o), 200);"))).toEqual([]);
    expect(await lost(page(""))).toEqual(["Take it"]);
  });

  it("knows a window that was closed and opened again at once, whose first close is only told afterwards", async () => {
    // A browser tells of a close a moment later; the test window does it at once, so the page tells it once more.
    const page = `<!doctype html><html><head></head><body><h1>Milk</h1><button id="go">Change milk</button>
      <dialog id="d" class="dialog" aria-label="Milk"><button id="keep" onclick="d.close()">Keep</button></dialog>
      <script>
      const box = { width: 100, height: 30, top: 0, left: 0, right: 100, bottom: 30, x: 0, y: 0 };
      window.Element.prototype.getBoundingClientRect = () => box;
      const d = document.getElementById("d");
      document.getElementById("go").addEventListener("click", () => {
        d.showModal(); d.close(); d.showModal();
        d.dispatchEvent(new window.Event("close"));
      });
      </script></body></html>`;
    expect((await runApp(page, {}, undefined, { kind: "ease" })).ease?.findings.filter((f) => f.kind === "dialog")).toEqual([]);
  });

  it("reads the words of a view that opens with a fade as they end up, where the browser draws no frames", async () => {
    // A copy nobody sees: the fade stands at its faint start until it is taken to its end.
    const page = `<!doctype html><html><head><style>*{background-image:none}body{background-color:rgb(255,255,255);color:rgb(20,20,20)}#more{opacity:.2}</style></head><body>
      <nav role="tablist"><button role="tab" aria-selected="true">Now</button><button role="tab" aria-selected="false">More</button></nav>
      <section id="more"><p class="words">Every word here is dark on white</p></section>
      <script>
      const box = { width: 100, height: 30, top: 0, left: 0, right: 100, bottom: 30, x: 0, y: 0 };
      window.Element.prototype.getBoundingClientRect = () => box;
      document.elementsFromPoint = () => [];
      document.getAnimations = () => [{ finish() { throw new Error("no end"); } }, { finish() { document.getElementById("more").style.opacity = "1"; } }];
      </script></body></html>`;
    const faint = page.replace(/document\.getAnimations.*\n/, "\n");
    const contrast = async (html: string) => (await runApp(html, {}, undefined, { kind: "ease" })).ease?.findings.filter((f) => f.kind === "contrast").map((f) => f.what);
    expect(await contrast(faint)).toContain("Every word here is dark on white");
    expect(await contrast(page)).toEqual([]);
  });
});

describe("the help in the page", () => {
  it("goes along with every made app, in the preview and when it is installed", () => {
    expect(appBootSource({} as never)).toContain(easeBootSource().slice(0, 60));
  });

  async function page(body: string) {
    const win = new Window({ url: "http://localhost:7561/" });
    win.document.write(`<!doctype html><html><head><style>.row{cursor:pointer}</style></head><body>${body}</body></html>`);
    win.Element.prototype.getBoundingClientRect = () => ({ width: 100, height: 30, top: 0, left: 0, right: 100, bottom: 30, x: 0, y: 0 }) as never;
    new Function("window", "document", `${easeBootSource()}`)(win, win.document);
    win.document.dispatchEvent(new win.Event("DOMContentLoaded"));
    await new Promise((r) => setTimeout(r, 320));
    return win;
  }
  const press = (win: Window, el: { dispatchEvent(e: unknown): unknown }, key: string) => el.dispatchEvent(new win.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

  it("lets the keyboard into a row that only a mouse could open", async () => {
    const win = await page('<div class="row" id="a"><b>Milk</b></div>');
    const row = win.document.getElementById("a");
    if (!row) throw new Error("no row");
    let opened = 0;
    row.addEventListener("click", () => { opened += 1; });
    expect([row.getAttribute("tabindex"), row.getAttribute("role")]).toEqual(["0", "button"]);
    press(win, row, "Enter");
    expect(opened).toBe(1);
    await win.happyDOM.abort();
  });

  it("reads how full every bar is before it marks the first, so that many bars do not have the page worked out again for each", async () => {
    const win = new Window({ url: "http://localhost:7561/" }), did: string[] = [], look = win.getComputedStyle.bind(win), mark = win.Element.prototype.setAttribute;
    win.document.write(`<!doctype html><html><head></head><body><ul>${[0.25, 0.5, 1].map((v) => `<li><strong>Paint ${v}</strong><div class="meter-bar" data-v="${v}"></div></li>`).join("")}</ul></body></html>`);
    const isBar = (el: unknown) => (el as Element).classList.contains("meter-bar");
    // A page sets it in its style rules; happy-dom does not read those here.
    win.getComputedStyle = ((el: Element) => {
      if (!isBar(el)) return look(el as never);
      did.push("read");
      return { getPropertyValue: () => el.getAttribute("data-v") };
    }) as never;
    win.Element.prototype.setAttribute = function (name: string, value: string) { if (isBar(this)) did.push("mark"); mark.call(this, name, value); };
    new Function("window", "document", `${easeBootSource()}`)(win, win.document);
    win.document.dispatchEvent(new win.Event("DOMContentLoaded"));
    await new Promise((r) => setTimeout(r, 320));
    expect(did.lastIndexOf("read")).toBe(2);
    expect(did.slice(0, 4)).toEqual(["read", "read", "read", "mark"]);
    expect([...win.document.querySelectorAll(".meter-bar")].map((el) => [el.getAttribute("role"), el.getAttribute("aria-valuenow"), el.getAttribute("aria-label")])).toEqual([["progressbar", "25", "Paint 0.25"], ["progressbar", "50", "Paint 0.5"], ["progressbar", "100", "Paint 1"]]);
    await win.happyDOM.abort();
  });

  it("names a field by the words before it, and leaves a name that is there alone", async () => {
    const win = await page('<p>Cost</p><input id="c"><input id="d" aria-label="Date">');
    expect(win.document.getElementById("c")?.getAttribute("aria-label")).toMatch(/Cost/);
    expect(win.document.getElementById("d")?.getAttribute("aria-label")).toBe("Date");
    await win.happyDOM.abort();
  });
});
