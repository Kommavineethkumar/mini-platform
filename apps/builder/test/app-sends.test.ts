// @vitest-environment happy-dom
// `mini.send`: a generated app asks Mini to hand a task, a note or an event to another app (docs/design/builder-app-sends.md).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelChunk } from "@mini/sdk";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { inMini } from "../src/core/appDetails";
import { checkApp } from "../src/core/app/check";
import { type EngineModel, runTurn, type TurnRequest } from "../src/core/app/engine";
import { commit, withApp } from "../src/core/app/history";
import { deriveCaps } from "../src/core/app/permissions";
import { changeSystemPrompt } from "../src/core/app/plan";
import { platformPromptLines } from "../src/core/app/platform";
import { BUILD_PROMPT_TOKEN_BUDGET, briefSystemPrompt, estimateTokens, type PromptMessage, systemPrompt } from "../src/core/app/prompt";
import { appBootSource } from "../src/core/app/runtime";
import {
  PREVIEW_SEND_MESSAGE, RECEIVERS, SEND_BACK_VIEW, SEND_PRESS_MS, type SendAnswer, sendProblems, type SendResult, SENDS_SETTING, SENDS_TEXT, sendsOn, sendsText,
} from "../src/core/app/sends";
import { surfaceNotes, surfacesOf } from "../src/core/app/surfaces";
import { draftOf } from "../src/core/blueprints";
import { draftToManifest } from "../src/core/generate";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { Draft } from "../src/core/types";
import { unzipStored } from "../src/core/zip";

const page = (script: string) => `<!doctype html><html><head><style>:root{--page:#fff}</style></head><body><button id="go">Add to my tasks</button><script>${script}</script></body></html>`;
const SEND = `document.getElementById("go").addEventListener("click", async () => {
  if (typeof mini !== "undefined" && mini.send) { const out = await mini.send("task", { title: "Call Asha" }); document.title = out.sent ? "Added to " + out.to : "not: " + out.text; }
});`;
const header = { name: "Follow ups", description: "Follow ups.", icon: "list", permissions: [] };
const draft = (html: string): Draft => ({ ...draftOf("focus"), app: { html, header, turns: [], head: -1, snapshots: {} } });
const errors = (script: string) => checkApp(page(script), { icon: "list" }).filter((p) => p.severity === "error");
const scripts = (doc: string) => [...doc.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1] ?? "");

type Send = (kind: unknown, item?: unknown) => Promise<SendResult>;
type Mb = { __mb: { kv(h: unknown): void; start(f: (l: unknown, s: unknown, mini: { send: Send }) => unknown): Promise<void> } };
let win: Window;
beforeEach(() => { win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" }); });
afterEach(async () => { vi.useRealTimers(); await win.happyDOM.close(); });

/** A press as the browser reports one: only the browser can make an event trusted. */
function press(trusted = true) {
  const e = new win.MouseEvent("click", { bubbles: true });
  Object.defineProperty(e, "isTrusted", { value: trusted });
  (win.document.getElementById("go") ?? win.document.body).dispatchEvent(e);
}
const BOARD: SendAnswer = { ok: true, status: "ok", handler: "dev.mini.teamboard/teamboard.task.create.v1" };

/** The app's `mini.send` over a host whose shell answers `answer`. */
async function sender(answer: () => Promise<SendAnswer> = async () => BOARD) {
  new Function("window", appBootSource({ inbox: false, reminders: false, sends: true }))(win);
  const asked: Array<[string, Record<string, unknown>]> = [];
  const { __mb } = win as unknown as Mb;
  __mb.kv({ cap: async () => ({ entries: [] }), send: (intent: string, data: Record<string, unknown>) => { asked.push([intent, data]); return answer(); } });
  let send: Send = async () => { throw new Error("never started"); };
  await __mb.start((_l, _s, mini) => { send = mini.send; });
  /** What went to Mini for one press, without the way back. */
  const sent = async (kind: string, item: unknown) => { press(); const said = await send(kind, item); const last = asked.pop(); return last ? { intent: last[0], ...last[1], back: undefined } : said.text; };
  return { send, asked, sent };
}
const back = { view: "main", params: {} };

describe("mini.send in the page", () => {
  it("is there only for a script that uses it, and asks for no capability", () => {
    expect(surfacesOf(page(SEND)).sends).toBe(true);
    for (const other of ["document.title = 'x';", "sendMail(); gemini.send(); x.mini.send(); mini.sender();"]) expect(surfacesOf(page(other))).not.toHaveProperty("sends");
    expect(deriveCaps(page(SEND), [], []).caps).toEqual([]);
    expect(appBootSource({ inbox: false, reminders: false })).not.toContain(PREVIEW_SEND_MESSAGE);
    expect(Object.keys(unzipStored(installPackage(draft(page(SEND))))).sort()).toEqual(["builder-source.json", "icon.svg", "manifest.json", "ui/index.html", "ui/tour.js"]);
  });

  it("sends after a press, one thing for each press, with the way back to the app", async () => {
    const { send, asked } = await sender();
    expect(await send("task", { title: "Call Asha" })).toEqual({ sent: false, to: "", mark: "", text: expect.stringMatching(/only when you press/) });
    press();
    expect(await send("task", { title: "  Call\n Asha ", notes: " about the lease ", due: "2026-12-28" })).toEqual({ sent: true, to: "Board", mark: "Added to Board", text: "" });
    expect((await send("task", { title: "Another" })).text).toMatch(/only when you press/);
    expect(asked).toEqual([["create.task", { title: "Call Asha", notes: "about the lease", due: "2026-12-28", back }]]);
  });

  it("does not take a press the script made, an old press, or one the browser says is over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const first = await sender();
    press(false);
    expect((await first.send("task", { title: "A" })).text).toMatch(/only when you press/);
    press();
    vi.setSystemTime(Date.now() + SEND_PRESS_MS + 1);
    expect((await first.send("task", { title: "A" })).text).toMatch(/only when you press/);
    expect(first.asked).toEqual([]);
    win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" });
    Object.defineProperty(win.navigator, "userActivation", { value: { isActive: false }, configurable: true });
    const second = await sender();
    press();
    expect((await second.send("task", { title: "A" })).text).toMatch(/only when you press/);
    expect(second.asked).toEqual([]);
  });

  it("reads a due day in local time from a day, a Date or a time, and refuses one it cannot read", async () => {
    const { sent } = await sender();
    const late = new Date(2026, 11, 28, 23, 30);
    for (const due of ["2026-12-28", late, late.getTime(), "2026-12-28T23:30"]) expect(await sent("task", { title: "A", due })).toMatchObject({ due: "2026-12-28" });
    for (const due of [undefined, null, ""]) expect(await sent("task", { title: "A", due })).not.toHaveProperty("due");
    for (const due of ["2026-02-30", "next week", {}, Number.NaN]) expect(await sent("task", { title: "A", due })).toMatch(/due date could not be read/);
  });

  it("sends an event's times as moments, a whole day as that day, and refuses one that ends before it starts", async () => {
    const { sent } = await sender();
    const start = new Date(2026, 11, 28, 10), end = new Date(2026, 11, 28, 11);
    expect(await sent("event", { title: "Review", start: "2026-12-28T10:00", end, notes: "Bring figures" }))
      .toEqual({ intent: "create.event", title: "Review", notes: "Bring figures", start: start.getTime(), end: end.getTime(), back: undefined });
    expect(await sent("event", { title: "Trip", start: "2026-12-28", end: "2026-12-30" })).toMatchObject({ start: "2026-12-28", end: "2026-12-30" });
    expect(await sent("event", { title: "Review", start: end, end: start })).toMatch(/ends before it starts/);
    expect(await sent("event", { title: "Review", start: "soon" })).toMatch(/time could not be read/);
  });

  it("keeps each part to what Mini takes, and refuses what has nothing in it or is too long", async () => {
    const { sent } = await sender();
    for (const word of ["a", "क", "😀"]) {
      const { title } = await sent("task", { title: word.repeat(900) }) as unknown as { title: string };
      expect(title.length).toBeLessThanOrEqual(200);
      expect(new TextEncoder().encode(title).length).toBeLessThanOrEqual(500);
      expect(title.replace(/…$/, "").replaceAll(word, "")).toBe("");
    }
    expect(await sent("note", { title: "Visit", text: "- milk\n- eggs" })).toMatchObject({ intent: "create.note", title: "Visit", text: "- milk\n- eggs" });
    expect(await sent("note", { title: "Only a title" })).toEqual({ intent: "create.note", text: "Only a title", back: undefined });
    expect(await sent("note", { text: " " })).toMatch(/nothing in the note/);
    expect(await sent("note", { text: "a".repeat(1024 * 1024 + 1) })).toMatch(/too long/);
    expect(await sent("task", { notes: "x" })).toMatch(/no name yet/);
    expect(await sent("task", { title: "A", notes: "क".repeat(7000) })).toMatch(/too long/);
    for (const item of [undefined, null, "Buy milk", { get title() { throw new Error("no"); } }]) expect(await sent("task", item)).toEqual(expect.any(String));
    for (const kind of ["mail", "constructor", "open.url", ""]) expect(await sent(kind, { title: "A", text: "A" })).toMatch(/Only a task, a note or an event/);
  });

  it("says nothing on Cancel, says what went wrong otherwise, and asks about one thing at a time", async () => {
    let settle: (a: SendAnswer) => void = () => {};
    const { send, asked } = await sender(() => new Promise((r) => { settle = r; }));
    const ask = async (a: SendAnswer) => { press(); const said = send("event", { title: "A" }); settle(a); return said; };
    expect(await ask({ ok: false, status: "cancelled", message: "Nothing was chosen." })).toEqual({ sent: false, to: "", mark: "", text: "" });
    expect((await ask({ ok: false, status: "none" })).text).toBe("No app in Mini takes events yet. Get one in the Library.");
    expect(await ask({ ok: false, status: "pending", handler: BOARD.handler })).toEqual({ sent: false, to: "Board", mark: "", text: "Board is waiting for your approval in Requests." });
    expect((await ask({ ok: false, status: "error", message: "Board is full." })).text).toBe("Board is full.");
    expect((await ask({ ok: false, status: "denied" })).text).toMatch(/could not be sent/);
    // An app that opens it in a view has not kept it yet, and an app Mini does not know by name stays unnamed.
    expect(await ask({ ok: true, status: "opened", handler: "dev.mini.schedule/view:main" })).toEqual({ sent: true, to: "Schedule", mark: "Opened in Schedule", text: "It is open in Schedule. Save it there to keep it." });
    expect(await ask({ ok: true, status: "ok", handler: "com.other.tasks/x.add.v1" })).toEqual({ sent: true, to: "", mark: "Added", text: "" });
    asked.length = 0;
    press();
    const first = send("event", { title: "A" });
    press();
    expect((await send("event", { title: "B" })).text).toMatch(/already asking/);
    settle(BOARD);
    expect((await first).sent).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("never rejects, also when Mini cannot be reached", async () => {
    const { send } = await sender(async () => { throw new Error("Open this app inside Mini to send things to other apps."); });
    press();
    expect(await send("task", { title: "A" })).toEqual({ sent: false, to: "", mark: "", text: "Open this app inside Mini to send things to other apps." });
  });

  it("knows Mini's own apps by the names they have, and leads back to the view a made app has", () => {
    const names = Object.fromEntries(["teamboard", "notes", "schedule"].map((app) => {
      const m = JSON.parse(readFileSync(join(__dirname, `../../${app}/manifest.json`), "utf8")) as { id: string; name: string };
      return [m.id, m.name];
    }));
    expect(RECEIVERS).toEqual(names);
    expect((draftToManifest(draft(page(SEND))).views as { id: string }[]).map((v) => v.id)).toEqual([SEND_BACK_VIEW]);
  });
});

describe("the installed page", () => {
  it("sends the shell's own request, always asking, and hands the answer back", async () => {
    const shell = { postMessage: vi.fn() };
    const html = unzipStored(installPackage(draft(page(SEND))))["ui/index.html"] ?? "";
    win.document.write(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ""));
    const [boot, app] = scripts(html);
    const env = { window: win, document: win.document, parent: shell, addEventListener: win.addEventListener.bind(win), fetch: async () => ({ ok: true, json: async () => ({ entries: [] }) }) };
    new Function(...Object.keys(env), boot ?? "")(...Object.values(env));
    new Function("window", "document", "__mb", app ?? "")(win, win.document, (win as unknown as Mb).__mb);
    const tell = (data: Record<string, unknown>, source: unknown = shell) => win.dispatchEvent(new win.MessageEvent("message", { source: source as never, data: { mini: 1, ...data } }));
    tell({ type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1" });
    const sent = () => shell.postMessage.mock.calls.map((c) => c[0] as Record<string, unknown>).filter((m) => m.type === "intent.send");
    await vi.waitFor(() => { press(); expect(sent()).toHaveLength(1); });
    expect(sent()[0]).toEqual({ mini: 1, type: "intent.send", id: expect.any(String), intent: "create.task", data: { title: "Call Asha", back }, choose: true });
    tell({ type: "intent.result", re: sent()[0]?.id, ...BOARD }, win);
    await new Promise((r) => setTimeout(r, 5));
    expect(win.document.title).not.toContain("Added");
    tell({ type: "intent.result", re: sent()[0]?.id, ...BOARD });
    await vi.waitFor(() => expect(win.document.title).toBe("Added to Board"));
  });
});

describe("the preview and the smoke run", () => {
  it("send nothing: the app gets a plain sentence, and no error", async () => {
    for (const smoke of [undefined, "function(w,go){go}"]) {
      const doc = buildAppDoc(page(SEND), { theme: "light", ...(smoke ? { smoke } : {}) });
      expect(doc).toContain(PREVIEW_SEND_MESSAGE);
      expect(doc).not.toContain("intent.send");
    }
    new Function("window", appBootSource({ inbox: false, reminders: false, sends: true }))(win);
    let said: unknown;
    const { __mb } = win as unknown as Mb & { __mb: { errors: unknown[] } };
    await __mb.start(async (_l, _s, mini) => { said = await mini.send("task", { title: "Call Asha" }); });
    expect(said).toEqual({ sent: false, to: "", mark: "", text: PREVIEW_SEND_MESSAGE });
    expect(__mb.errors).toEqual([]);
  });
});

describe("what the checks and the person are told", () => {
  it("passes a plain call, and refuses one Mini cannot read or that runs with no page", () => {
    expect(errors(SEND)).toEqual([]);
    expect(errors(`mini?.send("task", { title: "A" });`).map((p) => p.code)).toEqual(["html.mini-call"]);
    const code = `await mini.send("task", { title: "A" }); return "ok";`;
    const said = (type: string) => checkApp(page(SEND).replace("<script>", `<script type="text/mini-${type}" id="a" data-title="A" data-daily="08:30">${code}</script><script>`), { icon: "list" }).map((p) => p.message).join("\n");
    expect(said("job")).toMatch(/The job "a" uses any mini call but/);
    expect(said("tool")).toMatch(/The tool "a" uses any mini call but/);
  });

  it("tells the person before the app is added, and in About this app", () => {
    const line = "It can hand a task, a note or an event to another app. Mini asks you each time.";
    expect(surfaceNotes({ html: page(SEND) })).toEqual([line]);
    expect(inMini({ html: page(SEND) }).now).toEqual([line]);
  });
});

describe("the Labs switch", () => {
  const HEADER = `@@APP\n${JSON.stringify(header)}\n@@END`;
  const PLAIN = page("document.title = 'x';");
  /** A model that answers `replies` in order and keeps what it was sent. */
  const fake = (replies: string[]) => {
    const seen: PromptMessage[][] = [];
    const model: EngineModel = async function* (messages) {
      seen.push(messages);
      yield { type: "text", text: replies.shift() ?? "@@OK" } as ModelChunk;
      yield { type: "done" } as ModelChunk;
    };
    return { model, seen };
  };
  const turn = (model: EngineModel, more: Partial<TurnRequest> = {}): TurnRequest => ({ draft: draftOf("focus"), ask: "Follow ups, with a button that adds one to my tasks", model, signal: new AbortController().signal, emit: () => {}, ...more });
  const having = async (html: string) => withApp(draftOf("focus"), await commit(undefined, { html, header, ask: "Follow ups", status: "done", at: 1 }));
  const edit = (from: string, to: string) => `<<<<<<< SEARCH\n${from}\n=======\n${to}\n>>>>>>> REPLACE`;

  it("is off unless the setting is on, and the fixed prompts never name mini.send", () => {
    const setting = (JSON.parse(readFileSync(join(__dirname, "../manifest.json"), "utf8")) as { settings: { key: string; default?: unknown }[] }).settings.find((s) => s.key === SENDS_SETTING);
    expect(setting?.default).toBe(false);
    for (const s of [undefined, null, {}, { labsSends: "true" }]) expect(sendsOn(s as never)).toBe(false);
    expect(sendsOn({ labsSends: true })).toBe(true);
    for (const text of [systemPrompt(), briefSystemPrompt(), changeSystemPrompt(), platformPromptLines().join("\n")]) expect(text).not.toContain("mini.send");
    expect(sendsText(false)).toBe("");
    expect(sendsText(true)).toBe(SENDS_TEXT);
  });

  it("on: the planner and the builder are told, inside the prompt budget, and the app is kept", async () => {
    const { model, seen } = fake(["APP: Follow ups - keeps them.\nVIEWS: One view.\nFEATURES: Add to my tasks → hands it to Board.\nMINI: mini.send\nDONE WHEN: It is listed after adding.", `${HEADER}\n${page(SEND)}`]);
    const result = await runTurn(turn(model, { plan: true, sends: true }));
    expect(result.status).toBe("done");
    expect(seen).toHaveLength(2);
    for (const messages of seen) {
      expect(messages.map((m) => m.content).join("\n").split(SENDS_TEXT)).toHaveLength(2);
      expect(messages.reduce((n, m) => n + estimateTokens(m.content), 0)).toBeLessThanOrEqual(BUILD_PROMPT_TOKEN_BUDGET);
    }
    expect(result.draft.app?.html).toContain("mini.send(");
  });

  it("off: nobody is told, and a new app that calls it anyway is asked to take it out", async () => {
    const { model, seen } = fake([`${HEADER}\n${page(SEND)}`, `${HEADER}\n${PLAIN}`]);
    const result = await runTurn(turn(model));
    expect(JSON.stringify(seen[0])).not.toContain("mini.send");
    expect(seen[1]?.at(-1)?.content).toContain("The app calls mini.send, which it cannot use.");
    expect(result.status).toBe("done");
    expect(result.draft.app?.html).not.toContain("mini.send");
  });

  it("off: an app that has it already keeps it through a change, and that change is told how it is called", async () => {
    const { model, seen } = fake([edit(">Add to my tasks<", ">Add to Board<")]);
    const result = await runTurn(turn(model, { draft: await having(page(SEND)), ask: "Call the button Add to Board" }));
    expect(result.status).toBe("done");
    expect(seen).toHaveLength(1);
    expect(seen[0]?.at(-1)?.content).toContain(SENDS_TEXT);
    expect(result.draft.app?.html).toContain("mini.send(");
    expect(sendProblems(page(SEND), false, page(SEND))).toEqual([]);
    expect(sendProblems(page(SEND), false, PLAIN).map((p) => p.code)).toEqual(["send.off"]);
    expect(sendProblems(page(SEND), true, PLAIN)).toEqual([]);
  });

  it("on: a change to an app without it is told too", async () => {
    const { model, seen } = fake([edit("document.title = 'x';", `document.title = 'x'; ${SEND}`)]);
    const result = await runTurn(turn(model, { draft: await having(PLAIN), ask: "Add a button that adds it to my tasks", sends: true }));
    expect(seen[0]?.at(-1)?.content).toContain(SENDS_TEXT);
    expect(result.status).toBe("done");
    expect(surfacesOf(result.draft.app?.html ?? "").sends).toBe(true);
  });
});
