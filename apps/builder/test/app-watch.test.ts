// @vitest-environment happy-dom
// `mini.watch`: what a made app reads from other apps stays up to date (docs/design/builder-cross-app-data.md, "Staying up to date").
import type { ModelChunk } from "@mini/sdk";
import { Window } from "happy-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkApp } from "../src/core/app/check";
import { addedUses, type CatalogAction, catalogText, invokeCapability, usedActions, useProblems, usesActions } from "../src/core/app/crossApp";
import { type EngineModel, runTurn, type TurnRequest } from "../src/core/app/engine";
import { commit, withApp } from "../src/core/app/history";
import type { PromptMessage } from "../src/core/app/prompt";
import { type AppHost, appBootSource } from "../src/core/app/runtime";
import { smokeDoc } from "../src/core/app/smoke";
import { surfacesOf } from "../src/core/app/surfaces";
import { WATCH_CALL, WATCH_LIMITS, watchText } from "../src/core/app/watch";
import { draftOf } from "../src/core/blueprints";
import { installPackage } from "../src/core/package";
import { buildAppDoc } from "../src/core/preview";
import type { Draft } from "../src/core/types";
import { openInstalledPage } from "./installedPage";

const page = (script: string, before = "") => `<!doctype html><html><head><style>:root{--page:#fff}</style></head><body><p id="list"></p><p id="says"></p>${before}<script>${script}</script></body></html>`;
const WATCH = `mini.watch("notes.list.v1", { limit: 5 }, function (answer, problem) {
  document.getElementById("list").textContent = answer ? answer.notes.map(function (n) { return n.title; }).join(",") : "Your notes show here.";
  document.getElementById("says").textContent = problem;
});`;
const header = { name: "My notes", description: "Notes.", icon: "list", permissions: [] };
const draft = (html: string): Draft => ({ ...draftOf("focus"), app: { html, header, turns: [], head: -1, snapshots: {} } });
const NOTES: CatalogAction = { id: "notes.list.v1", title: "List notes", app: "Notes", about: "Lists notes", fields: ["limit integer"], returns: "{notes: [{title}]}" };

type Fn = (answer: unknown, problem: string) => void;
type Watch = (action: unknown, input?: unknown, fn?: unknown) => () => void;
type Mini = { watch: Watch; send?: (...a: unknown[]) => Promise<unknown>; show?: (...a: unknown[]) => Promise<unknown> };
interface Mb { kv(h: unknown, o?: object): void; memory(seed?: object, sample?: (id: string) => string | undefined): AppHost; start(f: (l: unknown, s: unknown, mini: Mini) => unknown): Promise<void>; errors: { message: string }[] }

let win: Window, reads: Array<Record<string, unknown>>, answer: (args: Record<string, unknown>) => Promise<unknown>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  win = new Window({ url: "http://127.0.0.1:7561/apps/x/ui/index.html" });
  reads = [];
  answer = async () => ({ notes: ["Milk"] });
});
afterEach(async () => { vi.useRealTimers(); await win.happyDOM.close(); });

const mbOf = (more: object = {}) => {
  new Function("window", appBootSource({ inbox: false, reminders: false, watches: true, ...more }))(win);
  return (win as unknown as { __mb: Mb }).__mb;
};
/** `mini` over a host that answers reads with `answer`. */
async function start(more: { host?: object; surfaces?: object } = {}) {
  const mb = mbOf(more.surfaces);
  let leave: (what: "leaving" | "back") => void = () => {};
  mb.kv({
    cap: async (capability: string, op: string, args: Record<string, unknown>) => {
      if (capability !== "actions.invoke") return { entries: [] };
      expect(op).toBe("invoke");
      reads.push(args);
      return { output: await answer(args) };
    },
    page: (fn: typeof leave) => { leave = fn; }, ...more.host,
  }, { use: true });
  let mini = {} as Mini;
  await mb.start((_l, _s, m) => { mini = m; });
  return { mini, mb, page: (what: "leaving" | "back") => leave(what) };
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const hide = (on: boolean) => win.document.documentElement.toggleAttribute("data-frame-hidden", on);
const front = () => { win.dispatchEvent(new win.Event("focus")); };
/** The observer of the shell's own "hidden" mark answers on a microtask of happy-dom's. */
const settle = async () => { await vi.advanceTimersByTimeAsync(0); await new Promise((r) => setImmediate(r)); };

describe("mini.watch in the page", () => {
  it("gives the first answer, and then only an answer that has really changed", async () => {
    const { mini } = await start();
    const heard = vi.fn<Fn>((a) => { (a as { notes: string[] }).notes.push("scribbled by the app"); });
    mini.watch("notes.list.v1", { limit: 5 }, heard);
    expect(heard).not.toHaveBeenCalled();
    await pass(0);
    expect(reads).toEqual([{ action: "notes.list.v1", input: { limit: 5 } }]);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard.mock.calls[0]?.[1]).toBe("");
    await pass(WATCH_LIMITS.everyMs);
    expect(reads).toHaveLength(2);
    expect(heard).toHaveBeenCalledTimes(1);
    const later = vi.fn<Fn>();
    answer = async () => ({ notes: ["Milk", "Eggs"] });
    mini.watch("notes.list.v1", {}, later);
    await pass(WATCH_LIMITS.everyMs * 2);
    expect(heard).toHaveBeenCalledTimes(2);
    expect(later.mock.calls).toEqual([[{ notes: ["Milk", "Eggs"] }, ""]]);
  });

  it("reads less and less often while nothing changes, down to every five minutes, and at the first pace after news", async () => {
    const { mini } = await start();
    mini.watch("notes.list.v1", {}, () => {});
    await pass(0);
    const paces = [60_000, 120_000, 240_000, 300_000, 300_000];
    for (const [i, ms] of paces.entries()) {
      await pass(ms - 1);
      expect(reads, `before read ${i + 2}`).toHaveLength(i + 1);
      if (i === paces.length - 1) answer = async () => ({ notes: [] });
      await pass(1);
      expect(reads).toHaveLength(i + 2);
    }
    await pass(60_000);
    expect(reads).toHaveLength(paces.length + 2);
  });

  it("never reads while it is hidden, and reads once when it comes back, whatever says so first", async () => {
    const { mini } = await start();
    mini.watch("notes.list.v1", {}, () => {});
    await pass(0);
    hide(true);
    await settle();
    await pass(3_600_000);
    front();
    await pass(10_000);
    expect(reads).toHaveLength(1);
    hide(false);
    await settle();
    front();
    win.dispatchEvent(new win.Event("pageshow"));
    win.document.dispatchEvent(new win.Event("visibilitychange"));
    await pass(WATCH_LIMITS.settleMs);
    expect(reads).toHaveLength(2);
    await pass(WATCH_LIMITS.everyMs - 1000);
    expect(reads).toHaveLength(2);
  });

  it("a press right after a read does not read again at once, but soon enough", async () => {
    const { mini, page: say } = await start();
    mini.watch("notes.list.v1", {}, () => {});
    await pass(1000);
    front();
    await pass(WATCH_LIMITS.gapMs - 1001);
    expect(reads).toHaveLength(1);
    await pass(1);
    expect(reads).toHaveLength(2);
    // One reason after another does not put it off.
    for (let i = 0; i < 100; i++) { front(); await pass(WATCH_LIMITS.settleMs / 2); }
    expect(reads).toHaveLength(3);
    await pass(WATCH_LIMITS.gapMs * 2);
    const before = reads.length;
    say("leaving");
    await pass(1000);
    expect(reads).toHaveLength(before);
    say("back"); // Mini can be reached again
    await pass(WATCH_LIMITS.settleMs);
    expect(reads).toHaveLength(before + 1);
  });

  it("has one read in flight, and one more after it when the app sent something meanwhile", async () => {
    let done: (v: unknown) => void = () => {};
    answer = () => new Promise((r) => { done = r; });
    const asked: string[] = [];
    const { mini } = await start({ surfaces: { sends: true, shows: true }, host: { send: async (i: string) => { asked.push(i); return { ok: true, status: "ok", handler: "dev.mini.teamboard/x" }; }, show: async (i: string) => { asked.push(i); return { ok: true, status: "opened" }; } } });
    const press = () => { const e = new win.MouseEvent("click", { bubbles: true }); Object.defineProperty(e, "isTrusted", { value: true }); win.document.body.dispatchEvent(e); };
    const heard = vi.fn<Fn>();
    mini.watch("teamboard.tasks.list.v1", {}, heard);
    await pass(0);
    front();
    await pass(WATCH_LIMITS.everyMs);
    expect(reads).toHaveLength(1);
    press();
    expect(await mini.send?.("task", { title: "Call Asha" })).toMatchObject({ sent: true, to: "Board" });
    expect(reads).toHaveLength(1);
    done({ tasks: [] });
    await pass(WATCH_LIMITS.settleMs);
    expect(reads).toHaveLength(2);
    done({ tasks: ["Call Asha"] });
    await pass(0);
    expect(heard.mock.calls.map((c) => c[0])).toEqual([{ tasks: [] }, { tasks: ["Call Asha"] }]);
    press();
    expect(await mini.show?.("task", "t1")).toBe("");
    await pass(WATCH_LIMITS.settleMs);
    expect(reads).toHaveLength(3);
    expect(asked).toEqual(["create.task", "show.task"]);
  });

  it("says what stopped a read once, with the last answer still there, and says so when it is over", async () => {
    answer = async () => { throw new Error("Notes is not installed here."); };
    const { mini } = await start();
    const heard = vi.fn<Fn>();
    mini.watch("notes.list.v1", {}, heard);
    await pass(WATCH_LIMITS.everyMs * 4);
    expect(heard.mock.calls).toEqual([[null, "Notes is not installed here."]]);
    answer = async () => ({ notes: ["Milk"] });
    await pass(WATCH_LIMITS.slowestMs);
    answer = async () => { throw new Error("Mini is starting."); };
    await pass(WATCH_LIMITS.slowestMs);
    answer = async () => ({ notes: ["Milk"] });
    await pass(WATCH_LIMITS.slowestMs);
    expect(heard.mock.calls.slice(1)).toEqual([[{ notes: ["Milk"] }, ""], [{ notes: ["Milk"] }, "Mini is starting."], [{ notes: ["Milk"] }, ""]]);
  });

  it("stops for good, also while a read is under way", async () => {
    let done: (v: unknown) => void = () => {};
    answer = () => new Promise((r) => { done = r; });
    const { mini } = await start();
    const heard = vi.fn<Fn>();
    const stop = mini.watch("notes.list.v1", {}, heard);
    await pass(0);
    stop();
    done({ notes: [] });
    stop();
    front();
    await pass(WATCH_LIMITS.slowestMs);
    expect(heard).not.toHaveBeenCalled();
    expect(reads).toHaveLength(1);
  });

  it("holds a few at a time, and tells the app's maker about one too many, no function, and a function that fails", async () => {
    const { mini, mb } = await start();
    const stops = Array.from({ length: WATCH_LIMITS.max }, () => mini.watch("notes.list.v1", {}, () => {}));
    const heard = vi.fn<Fn>();
    mini.watch("notes.list.v1", {}, heard);
    await pass(0);
    expect(heard.mock.calls).toEqual([[null, "This app already keeps as many lists up to date as it can."]]);
    expect(reads).toHaveLength(WATCH_LIMITS.max);
    stops[0]?.();
    mini.watch("notes.list.v1", heard);
    await pass(0);
    expect(reads.at(-1)).toEqual({ action: "notes.list.v1", input: {} });
    expect(heard).toHaveBeenCalledTimes(2);
    stops[1]?.();
    expect(mini.watch("notes.list.v1", {})).toEqual(expect.any(Function));
    mini.watch("notes.list.v1", {}, () => { throw new Error("no such list"); });
    await pass(0);
    expect(mb.errors.map((e) => e.message)).toEqual([expect.stringMatching(/^mini\.watch keeps at most 6 reads/), expect.stringMatching(/^mini\.watch needs a function/), "no such list"]);
  });

  it("calls back once in the preview, with the sample the app brings, else with the sentence mini.use gives", async () => {
    const mb = mbOf();
    mb.kv(mb.memory({}, (id) => (id === "notes.list.v1" ? '{"notes":["Sample"]}' : undefined)), { use: true });
    const heard = vi.fn<Fn>();
    await mb.start((_l, _s, mini) => { mini.watch("notes.list.v1", {}, heard); mini.watch("files.list.v1", {}, heard); });
    front();
    await pass(WATCH_LIMITS.slowestMs * 4);
    expect(heard.mock.calls).toEqual([[{ notes: ["Sample"] }, ""], [null, "Other apps' data shows once this app is installed in Mini."]]);
    expect(mb.errors).toEqual([]);
  });
});

it("the preview's document and the smoke run's have it, only for an app that uses it", () => {
  for (const doc of [buildAppDoc(page(WATCH), { theme: "light" }), smokeDoc(page(WATCH), {}, "c")]) {
    expect(doc).toContain('"use":true');
    expect(doc).toContain("bootWatch");
  }
  expect(buildAppDoc(page("document.title = 'x';"), { theme: "light" })).not.toContain("bootWatch");
  expect(surfacesOf(page("x.mini.watch(); gemini.watch(); mini.watcher();"))).not.toHaveProperty("watches");
});

it("installed: reads over Mini's actions route, shows a new note on coming back to the front, and never asks for an action it does not name", async () => {
  vi.useRealTimers();
  let notes = [{ title: "Milk" }];
  const calls: Record<string, unknown>[] = [];
  const get = async (url: string, init?: RequestInit) => {
    if (!url.endsWith("/api/v1/actions/invoke")) return new Response(JSON.stringify({ entries: [] }));
    calls.push(JSON.parse(String(init?.body)));
    return new Response(JSON.stringify({ status: "ok", output: { notes } }));
  };
  const shell = { postMessage: () => {} };
  const app = openInstalledPage(installPackage(draft(page(WATCH))), "http://127.0.0.1:7561/apps/x/ui/index.html", shell, get);
  app.hear({ mini: 1, type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1", context: { workspace: "w1" } });
  await vi.waitFor(() => expect(app.text("list")).toBe("Milk"));
  app.hear({ mini: 1, type: "visibility", visible: false });
  notes = [{ title: "Eggs" }, ...notes];
  app.hear({ mini: 1, type: "visibility", visible: true });
  await vi.waitFor(() => expect(app.text("list")).toBe("Eggs,Milk"), { timeout: WATCH_LIMITS.gapMs + 2000 });
  expect(calls).toHaveLength(2);
  expect(calls[1]).toEqual({ action: "notes.list.v1", input: { limit: 5 }, context: { workspace: "w1" }, waitMs: 15000 });
  await app.close();

  const sneaky = `const w = mini["watch"]; w(["notes", "delete", "v1"].join("."), {}, function (a, problem) { document.getElementById("says").textContent = problem; }); if (false) mini.watch("notes.list.v1", {}, w);`;
  const other = openInstalledPage(installPackage(draft(page(sneaky))), "http://127.0.0.1:7561/apps/x/ui/index.html", shell, get);
  other.hear({ mini: 1, type: "init", hostUrl: "http://127.0.0.1:7561", token: "app-token-1" });
  await vi.waitFor(() => expect(other.text("says")).toBe("This app may not use that."));
  expect(calls).toHaveLength(2);
  await other.close();
}, 15_000);

describe("what it reads is found, refused and asked as for mini.use", () => {
  it("comes from plain quoted ids in the script, and goes in the manifest and the question", () => {
    const html = page(`${WATCH} mini.use("files.list.v1"); mini.watch('notes.list.v1', {}, f);`);
    expect(usedActions(html)).toEqual({ ids: ["notes.list.v1", "files.list.v1"], dynamic: false });
    expect(usesActions(page(WATCH))).toBe(true);
    expect(invokeCapability(page(WATCH))).toEqual([{ id: "actions.invoke", actions: ["notes.list.v1"], reason: expect.any(String) }]);
    expect(addedUses(page("x()"), page(WATCH), [NOTES])).toEqual([{ id: "notes.list.v1", title: "List notes", app: "Notes" }]);
    expect(addedUses(page('mini.use("notes.list.v1", {});'), page(WATCH), [NOTES])).toEqual([]);
  });

  it("is refused when it is built from variables, not on this Mini, or called where there is no page", () => {
    expect(useProblems(page(WATCH), [NOTES])).toEqual([]);
    expect(useProblems(page("mini.watch(id, {}, f);"), [NOTES]).map((p) => p.code)).toEqual(["use.dynamic"]);
    expect(useProblems(page('mini.watch("notes.delete.v1", {}, f);'), [NOTES])).toEqual([{ code: "use.unknown", message: expect.stringContaining('mini.watch("notes.delete.v1") is not something this app may read') }]);
    const errors = (html: string) => checkApp(html, { icon: "list" }).filter((p) => p.severity === "error");
    expect(errors(page(WATCH))).toEqual([]);
    for (const call of ['mini?.watch("notes.list.v1", {}, f);', "const w = mini.watch; w();"]) expect(errors(page(call)).map((p) => p.code), call).toEqual(["html.mini-call"]);
    for (const type of ["job", "tool"]) {
      const block = `<script type="text/mini-${type}" id="a" data-title="A" data-daily="08:30">mini.watch("notes.list.v1", {}, f); return "ok";</script>`;
      expect(errors(page("x();", block)).map((p) => p.message).join("\n")).toMatch(new RegExp(`The ${type} "a" uses any mini call but`));
    }
  });
});

describe("what the models are told", () => {
  it("the list of actions says to prefer it for what the page shows, with mini.use for one read", () => {
    const text = catalogText([NOTES], "my notes");
    expect(text).toContain(WATCH_CALL);
    expect(text).toContain('To read once (a press, a job): const out = await mini.use("<id>", { ...input })');
  });

  it("the builder is told how it is called when the brief names it, a change when the app has it, and nobody else", async () => {
    const seen: PromptMessage[][] = [];
    const run = (replies: string[], more: Partial<TurnRequest>) => {
      const model: EngineModel = async function* (messages) {
        seen.push(messages);
        yield { type: "text", text: replies.shift() ?? "@@OK" } as ModelChunk;
        yield { type: "done" } as ModelChunk;
      };
      return runTurn({ draft: draftOf("focus"), ask: "My notes", model, signal: new AbortController().signal, emit: () => {}, actions: [NOTES], approveUses: async () => true, ...more });
    };
    const made = await run(["APP: My notes - shows them.\nVIEWS: One view.\nFEATURES: Notes show.\nMINI: mini.watch notes.list.v1 {limit}, reads title\nDONE WHEN: They show.", `@@APP\n${JSON.stringify(header)}\n@@END\n${page(WATCH)}`], { plan: true });
    expect(made.status).toBe("done");
    const told = seen.map((m) => m.map((x) => x.content).join("\n"));
    expect(told[0]?.split(WATCH_CALL)).toHaveLength(2);
    expect(told[1]).toContain(watchText("mini.watch"));
    const change = `<<<<<<< SEARCH\n<p id="says"></p>\n=======\n<p id="says" class="hint"></p>\n>>>>>>> REPLACE`;
    const having = withApp(draftOf("focus"), await commit(undefined, { html: page(WATCH), header, ask: "My notes", status: "done", at: 1 }));
    expect((await run([change], { draft: having, ask: "Make it green" })).status).toBe("done");
    expect(seen[2]?.at(-1)?.content.split(WATCH_CALL)).toHaveLength(2);
    const plain = withApp(draftOf("focus"), await commit(undefined, { html: page("x = 1;"), header, ask: "A page", status: "done", at: 1 }));
    await run([change], { draft: plain, ask: "Make it green" });
    expect(JSON.stringify(seen[3])).not.toContain("mini.watch");
  });
});
