// @vitest-environment happy-dom
// `mini.show`: a made app opens a note, a task, an event or a file in its own app (docs/design/builder-app-opens.md).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelChunk } from "@mini/sdk";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inMini } from "../src/core/appDetails";
import { checkApp } from "../src/core/app/check";
import { type EngineModel, runTurn, type TurnRequest } from "../src/core/app/engine";
import { commit, withApp } from "../src/core/app/history";
import type { OpenAnswer } from "../src/core/app/links";
import { deriveCaps } from "../src/core/app/permissions";
import { changeSystemPrompt } from "../src/core/app/plan";
import { platformPromptLines } from "../src/core/app/platform";
import { BUILD_PROMPT_TOKEN_BUDGET, briefSystemPrompt, estimateTokens, type PromptMessage, systemPrompt } from "../src/core/app/prompt";
import { appBootSource } from "../src/core/app/runtime";
import { SENDS_TEXT } from "../src/core/app/sends";
import { PREVIEW_SHOW_MESSAGE, SHOW_KINDS, SHOW_PRESS_MS, showProblems, SHOWS_SETTING, SHOWS_TEXT, showsOn, showsText } from "../src/core/app/shows";
import { surfaceNotes, surfacesOf } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { Draft } from "../src/core/types";
import { openInstalledPage } from "./installedPage";

const page = (script: string) => `<!doctype html><html><head><style>:root{--page:#fff}</style></head><body><button id="go">Groceries</button><p id="says"></p><script>${script}</script></body></html>`;
const SHOW = `document.getElementById("go").addEventListener("click", async () => {
  if (typeof mini !== "undefined" && mini.show) document.getElementById("says").textContent = (await mini.show("note", "n1")) || "opened";
});`;
const header = { name: "My notes", description: "Notes.", icon: "list", permissions: [] };
const draft = (html: string): Draft => ({ ...draftOf("focus"), app: { html, header, turns: [], head: -1, snapshots: {} } });
const errors = (script: string) => checkApp(page(script), { icon: "list" }).filter((p) => p.severity === "error");

type Show = (kind: unknown, id?: unknown) => Promise<string>;
type Mb = { __mb: { kv(h: unknown): void; start(f: (l: unknown, s: unknown, mini: { show: Show }) => unknown): Promise<void>; errors: unknown[] } };
let win: Window;
beforeEach(() => { win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" }); });
afterEach(async () => { vi.useRealTimers(); await win.happyDOM.close(); });

function press(trusted = true) {
  const e = new win.MouseEvent("click", { bubbles: true });
  Object.defineProperty(e, "isTrusted", { value: trusted });
  win.document.body.dispatchEvent(e);
}
const OPENED: OpenAnswer = { ok: true, status: "opened" };

/** The app's `mini.show` over a host whose shell answers `answer`. */
async function shower(answer: () => Promise<OpenAnswer> = async () => OPENED) {
  new Function("window", appBootSource({ inbox: false, reminders: false, shows: true }))(win);
  const asked: Array<[string, Record<string, unknown>]> = [];
  const { __mb } = win as unknown as Mb;
  __mb.kv({ cap: async () => ({ entries: [] }), show: (intent: string, data: Record<string, unknown>) => { asked.push([intent, data]); return answer(); } });
  let show: Show = async () => { throw new Error("never started"); };
  await __mb.start((_l, _s, mini) => { show = mini.show; });
  return { show, asked };
}

describe("mini.show in the page", () => {
  it("is there only for a script that uses it, and asks for no permission", () => {
    expect(surfacesOf(page(SHOW)).shows).toBe(true);
    for (const other of ["document.title = 'x';", "showMail(); gemini.show(); x.mini.show(); mini.shower();"]) expect(surfacesOf(page(other))).not.toHaveProperty("shows");
    expect(deriveCaps(page(SHOW), [], []).caps).toEqual([]);
    expect(JSON.stringify(draftToManifest(draft(page(SHOW))).capabilities)).not.toContain("shell.views");
    expect(appBootSource({ inbox: false, reminders: false })).not.toContain(PREVIEW_SHOW_MESSAGE);
  });

  it("opens each kind by its id alone, after a press, one thing for each press", async () => {
    const { show, asked } = await shower();
    expect(await show("note", "n1")).toBe("Something is opened only when you press a button for it.");
    const things: [string, unknown][] = [["note", "n1"], ["task", "t_9"], ["event", "e1@2026-12-28"], ["file", "Trip/Budget.csv"], ["task", 42]];
    for (const [kind, id] of things) {
      press();
      expect(await show(kind, id)).toBe("");
      expect(await show(kind, id)).toMatch(/only when you press/);
    }
    expect(asked).toEqual([["show.note", { id: "n1" }], ["show.task", { id: "t_9" }], ["show.event", { id: "e1@2026-12-28" }], ["show.file", { path: "Trip/Budget.csv" }], ["show.task", { id: "42" }]]);
  });

  it("opens nothing else: another kind, or an id that is no plain short text", async () => {
    const { show, asked } = await shower();
    for (const kind of ["mail", "constructor", "show.note", "", undefined]) { press(); expect(await show(kind, "x")).toMatch(/^Only a note, a task, an event or a file/); }
    for (const id of [undefined, null, "", "  ", {}, { id: "n1", text: "secret" }, ["n1"], "a\nb", "a\u0000", "undefined", "undefined@2026-12-28", "null", "a".repeat(257)]) { press(); expect(await show("note", id)).toBe("This note cannot be opened from here."); }
    expect(asked).toEqual([]);
  });

  it("does not take a press the script made, an old press, or one the browser says is over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const first = await shower();
    press(false);
    expect(await first.show("note", "n1")).toMatch(/only when you press/);
    press();
    vi.setSystemTime(Date.now() + SHOW_PRESS_MS + 1);
    expect(await first.show("note", "n1")).toMatch(/only when you press/);
    win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" });
    Object.defineProperty(win.navigator, "userActivation", { value: { isActive: false }, configurable: true });
    const second = await shower();
    press();
    expect(await second.show("note", "n1")).toMatch(/only when you press/);
    expect([...first.asked, ...second.asked]).toEqual([]);
  });

  it("says in one sentence what stopped it, and never rejects", async () => {
    let answer: () => Promise<OpenAnswer> = async () => ({ ok: false, status: "none", message: "No installed app handles this." });
    const { show } = await shower(() => answer());
    const said = async (kind: string) => { press(); return show(kind, "x"); };
    expect(await Promise.all([said("note")])).toEqual(["Notes is not installed here, or it is turned off."]);
    expect(await said("task")).toBe("Board is not installed here, or it is turned off.");
    expect(await said("event")).toBe("Schedule is not installed here, or it is turned off.");
    expect(await said("file")).toBe("Files is not installed here, or it is turned off.");
    answer = async () => ({ ok: false, status: "cancelled" });
    expect(await said("note")).toBe("");
    answer = async () => ({ ok: false, status: "error", message: "Notes is being updated." });
    expect(await said("note")).toBe("Notes is being updated.");
    answer = async () => ({ ok: false, status: "error" });
    expect(await said("note")).toBe("Notes could not open it. Try again.");
    answer = async () => { throw new Error("Open this app inside Mini to open this."); };
    expect(await said("note")).toBe("Open this app inside Mini to open this.");
    let settle: (a: OpenAnswer) => void = () => {};
    answer = () => new Promise((r) => { settle = r; });
    const first = said("note");
    expect(await said("note")).toBe("Mini is already opening something from this app.");
    settle(OPENED);
    expect(await first).toBe("");
  });

  it("asks only for what Notes, Board, Schedule and Files say they take in a view", () => {
    for (const [app, kind] of Object.entries({ notes: "note", teamboard: "task", schedule: "event", files: "file" })) {
      const m = JSON.parse(readFileSync(join(__dirname, `../../${app}/manifest.json`), "utf8")) as { name: string; intents: { intent: string; view?: string }[] };
      const way = SHOW_KINDS[kind as keyof typeof SHOW_KINDS];
      expect(m.name).toBe(way.app);
      expect(m.intents.filter((i) => i.intent === way.intent)).toEqual([expect.objectContaining({ view: "main" })]);
    }
  });
});

it("the installed page sends the shell's own request with the id, beside the app, and shows the answer", async () => {
  const shell = { postMessage: vi.fn() };
  const app = openInstalledPage(installPackage(draft(page(SHOW))), "http://127.0.0.1:7561/apps/x/ui/index.html", shell, async () => new Response(JSON.stringify({ entries: [] })));
  app.hear({ mini: 1, type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1" });
  const sent = () => shell.postMessage.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((m) => m.type === "intent.send");
  await vi.waitFor(() => { app.press("Groceries"); expect(sent()).toHaveLength(1); });
  expect(sent()[0]).toEqual({ mini: 1, type: "intent.send", id: expect.any(String), intent: "show.note", data: { id: "n1" }, arrive: "glow" });
  app.hear({ mini: 1, type: "intent.result", re: sent()[0]?.id, ok: true, status: "opened", handler: "dev.mini.notes/view:main" });
  await vi.waitFor(() => expect(app.text("says")).toBe("opened"));
  await app.close();
});

it("the preview and the smoke run open nothing: the app gets a plain sentence, and no error", async () => {
  for (const smoke of [undefined, "function(w,go){go}"]) {
    const doc = buildAppDoc(page(SHOW), { theme: "light", ...(smoke ? { smoke } : {}) });
    expect(doc).toContain(PREVIEW_SHOW_MESSAGE);
    expect(doc).not.toContain("intent.send");
  }
  new Function("window", appBootSource({ inbox: false, reminders: false, shows: true }))(win);
  let said: unknown;
  const { __mb } = win as unknown as Mb;
  await __mb.start(async (_l, _s, mini) => { said = await mini.show("note", "n1"); });
  expect(said).toBe(PREVIEW_SHOW_MESSAGE);
  expect(__mb.errors).toEqual([]);
});

describe("what the checks and the person are told", () => {
  it("passes a plain call, and refuses one Mini cannot read or that runs with no page", () => {
    expect(errors(SHOW)).toEqual([]);
    for (const call of [`mini?.show("note", "n1");`, `const open = mini.show; open("note", "n1");`]) expect(errors(call).map((p) => p.code), call).toEqual(["html.mini-call"]);
    const said = (type: string) => checkApp(page(SHOW).replace("<script>", `<script type="text/mini-${type}" id="a" data-title="A" data-daily="08:30">await mini.show("note", "n1"); return "ok";</script><script>`), { icon: "list" }).map((p) => p.message).join("\n");
    expect(said("job")).toMatch(/The job "a" uses any mini call but/);
    expect(said("tool")).toMatch(/The tool "a" uses any mini call but/);
  });

  it("tells the person before the app is added, and in About this app", () => {
    const line = "It can open a note, a task, an event or a file in its own app when you press it.";
    expect(surfaceNotes({ html: page(SHOW) })).toEqual([line]);
    expect(inMini({ html: page(SHOW) }).now).toEqual([line]);
  });
});

describe("the Labs switch", () => {
  const HEADER = `@@APP\n${JSON.stringify(header)}\n@@END`;
  const PLAIN = page("document.title = 'x';");
  const fake = (replies: string[]) => {
    const seen: PromptMessage[][] = [];
    const model: EngineModel = async function* (messages) {
      seen.push(messages);
      yield { type: "text", text: replies.shift() ?? "@@OK" } as ModelChunk;
      yield { type: "done" } as ModelChunk;
    };
    return { model, seen };
  };
  const turn = (model: EngineModel, more: Partial<TurnRequest> = {}): TurnRequest => ({ draft: draftOf("focus"), ask: "My notes on one page, and I can open one", model, signal: new AbortController().signal, emit: () => {}, ...more });
  const having = async (html: string) => withApp(draftOf("focus"), await commit(undefined, { html, header, ask: "My notes", status: "done", at: 1 }));

  it("is off unless the setting is on, and the fixed prompts never name mini.show", () => {
    const setting = (JSON.parse(readFileSync(join(__dirname, "../manifest.json"), "utf8")) as { settings: { key: string; default?: unknown }[] }).settings.find((s) => s.key === SHOWS_SETTING);
    expect(setting?.default).toBe(false);
    for (const s of [undefined, null, {}, { labsOpens: "true" }]) expect(showsOn(s as never)).toBe(false);
    expect(showsOn({ labsOpens: true })).toBe(true);
    for (const text of [systemPrompt(), briefSystemPrompt(), changeSystemPrompt(), platformPromptLines().join("\n")]) expect(text).not.toContain("mini.show(");
    expect(showsText(false)).toBe("");
    expect(showsText(true)).toBe(SHOWS_TEXT);
  });

  it("on: the planner and the builder are told once, also beside the other switch, inside the prompt budget", async () => {
    const { model, seen } = fake(["APP: My notes - shows them.\nVIEWS: One view.\nFEATURES: Press a note → opens it.\nMINI: mini.show\nDONE WHEN: It opens.", `${HEADER}\n${page(SHOW)}`]);
    const result = await runTurn(turn(model, { plan: true, shows: true, sends: true }));
    expect(result.status).toBe("done");
    expect(seen).toHaveLength(2);
    for (const messages of seen) {
      const all = messages.map((m) => m.content).join("\n");
      expect(all.split(SHOWS_TEXT)).toHaveLength(2);
      expect(all.split(SENDS_TEXT)).toHaveLength(2);
      expect(messages.reduce((n, m) => n + estimateTokens(m.content), 0)).toBeLessThanOrEqual(BUILD_PROMPT_TOKEN_BUDGET);
    }
    expect(result.draft.app?.html).toContain("mini.show(");
  });

  it("off: nobody is told, and a new app that calls it anyway is asked to take it out", async () => {
    const { model, seen } = fake([`${HEADER}\n${page(SHOW)}`, `${HEADER}\n${PLAIN}`]);
    const result = await runTurn(turn(model));
    expect(JSON.stringify(seen[0])).not.toContain("mini.show");
    expect(seen[1]?.at(-1)?.content).toContain("The app calls mini.show, which it cannot use.");
    expect(result.status).toBe("done");
    expect(result.draft.app?.html).not.toContain("mini.show");
  });

  it("off: an app that has it already keeps it through a change, and that change is told how it is called", async () => {
    const { model, seen } = fake([`<<<<<<< SEARCH\n>Groceries<\n=======\n>Shopping<\n>>>>>>> REPLACE`]);
    const result = await runTurn(turn(model, { draft: await having(page(SHOW)), ask: "Call the button Shopping" }));
    expect(result.status).toBe("done");
    expect(seen[0]?.at(-1)?.content).toContain(SHOWS_TEXT);
    expect(result.draft.app?.html).toContain("mini.show(");
    expect(showProblems(page(SHOW), false, page(SHOW))).toEqual([]);
    expect(showProblems(page(SHOW), false, PLAIN).map((p) => p.code)).toEqual(["show.off"]);
    expect(showProblems(page(SHOW), true, PLAIN)).toEqual([]);
  });
});
