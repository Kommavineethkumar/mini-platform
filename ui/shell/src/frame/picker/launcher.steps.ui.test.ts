// @vitest-environment happy-dom
// A command that does several things (CONTRACT § 3.17): what is asked before the first one, the order, and where it stops.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { agentApp, apps, layout, paletteOpen, paletteSeed, pendingRequests, reviewRequestId, toasts } from "../../state/store";
import { launcherSettings, loadLauncherSettings } from "../../state/launcherSettings";
import { paletteSession } from "../../state/desktopBridge";
import { protection } from "../../state/lock";
import { NO_LAUNCHER_SETTINGS } from "@mini/types/launcherSettings";
import { handlePaletteDispatch } from "../commands";
import { Palette } from "../Palette";
import "./StepsPlace";
import "./stepsRun"; // loaded on demand in the app; here before the first press

const opened = vi.hoisted(() => [] as string[]);
const signals = vi.hoisted(() => [] as AbortSignal[]);
const asks = vi.hoisted(() => new Map<string, string>());
const handed = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("../../state/openUrl", async (orig) => ({ ...(await orig<object>()), openUrl: (u: string) => { opened.push(u); return true; } }));
vi.mock("../../state/desktopBridge", async (orig) => ({ ...(await orig<object>()), dispatchPalettePayload: (p: Record<string, unknown>) => { handed.push(p); }, closeFloatingPalette: () => {} }));

const view = { id: "main", title: "Main", slots: ["pane"] };
const M = {
  id: "dev.t.books", name: "Books", version: "1.0.0", views: [view], capabilities: [],
  actions: [
    { id: "books.add.v1", title: "Add to books", sideEffect: "local", handler: "worker" },
    { id: "books.lend.v1", title: "Lend a book", sideEffect: "external", handler: "worker" },
    { id: "books.burn.v1", title: "Burn a book", sideEffect: "destructive", handler: "worker" },
  ],
};
const AGENT_APP = { id: "dev.mini.agent", name: "Agent", version: "1.0.0", views: [view], capabilities: [], actions: [], provides: ["agent"] };
let ACTIONS: any[] = [];
const calls: { action: string; input: any }[] = [];
let stored: Record<string, unknown> = {};
let reply: (action: string) => unknown;
vi.mock("../../api/client", async (orig) => {
  const m = await orig<typeof import("../../api/client")>();
  return { ...m, api: {
    ...m.api, actions: async () => ACTIONS, iconUrl: () => "",
    coreSettings: async () => stored, saveCoreSettings: async (s: Record<string, unknown>) => { stored = { ...stored, ...s }; },
    request: async (id: string) => ({ id, status: asks.get(id) ?? "pending" }), requests: async () => [],
    invoke: async (r: { action: string; input: unknown }, init?: { signal: AbortSignal }) => { if (init) signals.push(init.signal); calls.push({ action: r.action, input: r.input }); return (await reply(r.action)) ?? { status: "ok", invocation: "i", output: {} }; },
  } };
});

let root: HTMLElement;
const flush = async (ms = 0) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const active = () => document.activeElement as HTMLInputElement;
const shown = () => [...root.querySelectorAll<HTMLElement>("[data-place]")].find((e) => !e.hidden) ?? null;
const asked = () => shown()?.querySelector(".lp-ask")?.textContent;
async function type(text: string, el = active()) { el.value = text; await act(async () => { el.dispatchEvent(new Event("input", { bubbles: true })); }); }
async function key(k: string, o: KeyboardEventInit = {}) { await act(async () => { active().dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); }); await flush(); }
const yes = async () => { await act(async () => { shown()!.querySelector<HTMLElement>(".lp-yes")!.click(); }); await flush(); await flush(20); };
const back = async () => { await act(async () => { shown()!.querySelector<HTMLElement>(".lp-back")!.click(); }); await flush(); };
const own = async (steps: unknown[], more: object = {}) => { stored = { launcher: { ...NO_LAUNCHER_SETTINGS, commands: [{ id: "start", title: "Start my day", do: "steps", steps, ...more }] } }; await act(async () => { await loadLauncherSettings(); }); };
const press = async () => { await type("start my day"); await key("Enter"); await flush(20); };
/** How it ended, on the screen that shows the steps (under the command's name) or in the notice when that is not open. */
const line = () => shown()?.querySelector(".stp-line")?.textContent;
const said = () => { const l = line(); return l ? `“Start my day”${/^(Both|All)/.test(l) ? ":" : ""} ${l[0].toLowerCase()}${l.slice(1)}` : toasts.value.at(-1)?.text; };
const button = (word: string) => [...(shown()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent === word);
const click = async (word: string) => { await act(async () => { button(word)!.click(); }); await flush(20); };
const views = () => layout.value.items.map((i) => i.appId);

const add = (title: string) => ({ do: "run", action: "books.add.v1", input: { title } });
const OPEN = { do: "open", app: "dev.t.books" }, LINK = { do: "link", url: "https://a.example/?q={input}" }, ASK = { do: "ask", prompt: "Plan {input}" };

const start = async (standalone = false) => {
  paletteSession.value = { shown: standalone, locked: false, seq: 1 };
  paletteOpen.value = !standalone;
  act(() => render(h(Palette, standalone ? { standalone: true } : {}), root)); await flush(20);
};
beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  localStorage.clear(); calls.length = 0; opened.length = 0; handed.length = 0; stored = {}; toasts.value = []; reply = () => undefined;
  ACTIONS = M.actions.map((a) => ({ ...a, appId: M.id, appName: M.name, input: { type: "object", properties: { title: { type: "string" } }, required: a.id === "books.add.v1" ? ["title"] : [] } }));
  launcherSettings.value = NO_LAUNCHER_SETTINGS; protection.value = null; layout.value = { mode: 1, items: [] } as never;
  apps.value = [M, AGENT_APP].map((manifest) => ({ id: manifest.id, scope: { kind: "user", id: "u" }, version: "1.0.0", enabled: true, manifest: { ...manifest, entry: { ui: "index.html" } } })) as never;
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { act(() => render(null, root)); root.remove(); paletteOpen.value = false; paletteSeed.value = ""; apps.value = []; protection.value = null; vi.unstubAllGlobals(); });

describe("a command of several steps", () => {
  it("does them in order, with the launcher closed and one text for all of them", async () => {
    await start(); await own([add("Dune"), OPEN, LINK, ASK]);
    await press();
    expect(shown()!.dataset.place).toBe("form");
    expect(calls).toEqual([]);
    await type("rain & sun"); await key("Enter"); await flush(20);
    expect(paletteOpen.value).toBe(false);
    expect(calls).toEqual([{ action: "books.add.v1", input: { title: "Dune" } }]);
    expect(opened).toEqual(["https://a.example/?q=rain%20%26%20sun"]);
    expect(views()).toEqual(expect.arrayContaining(["dev.t.books", agentApp.value!.id]));
    expect(JSON.stringify(layout.value.items)).toContain("Plan rain & sun");
    expect(said()).toBe("“Start my day”: all 4 steps are done.");
  });

  it("asks for each action that sends or deletes before anything is done, and a no leaves nothing half done", async () => {
    await start(); await own([add("Dune"), { do: "run", action: "books.lend.v1" }, { do: "run", action: "books.burn.v1" }]);
    await press();
    expect(asked()).toContain("Step 2 of 3: Lend a book sends data out of Mini through Books.");
    await yes();
    expect(asked()).toContain("Step 3 of 3: Burn a book deletes or overwrites something in Books");
    expect(active().textContent).toBe("Back");
    expect(calls).toEqual([]);
    await back();
    expect([calls, paletteOpen.value]).toEqual([[], true]);
    await key("Enter"); await flush(20); await yes(); await yes();
    expect(calls.map((c) => c.action)).toEqual(["books.add.v1", "books.lend.v1", "books.burn.v1"]);
  });

  it("asks for what an action still needs, in its form", async () => {
    await start(); await own([OPEN, { do: "run", action: "books.add.v1" }]);
    await press();
    expect([shown()!.dataset.place, views()]).toEqual(["form", []]);
    await type("Dune"); await key("Enter"); await flush(20);
    expect(calls).toEqual([{ action: "books.add.v1", input: { title: "Dune" } }]);
    expect(views()).toEqual(["dev.t.books"]);
  });

  it("stops at the first that fails and says what was done and what was not", async () => {
    await start(); await own([add("Dune"), add("Emma"), OPEN]);
    reply = () => (calls.length === 2 ? { status: "denied", error: { code: "denied_by_rule", message: "Your rules say no." } } : undefined);
    await press();
    expect(calls).toHaveLength(2);
    expect(views()).toEqual([]);
    expect(said()).toBe("“Start my day” stopped at step 2 of 3, “Add to books”: Your rules say no. Step 1 is done. Step 3 was not started.");
  });

  it("hands on what an earlier step gave, and takes all of it back, the last first", async () => {
    await start(); await own([{ do: "run", action: "books.add.v1", input: { title: "{what}" } }, add("Next to {step1.title}, {step1.id}")], { asks: [{ key: "what", title: "What" }] });
    reply = (action) => ({ status: "ok", output: { id: `b${calls.length}`, title: calls.at(-1)!.input.title, undo: { action: "books.burn.v1", input: { id: `b${calls.length}` } }, ...(action === "books.burn.v1" ? { undo: null } : {}) } });
    await type("start my day Dune"); await key("Enter"); await flush(20);
    expect(calls.map((c) => c.input)).toEqual([{ title: "Dune" }, { title: "Next to Dune, b1" }]);
    expect(said()).toBe("“Start my day”: both steps are done.");
    expect(toasts.value).toEqual([]);
    await click("Undo all");
    expect(calls.slice(2)).toEqual([{ action: "books.burn.v1", input: { id: "b2" } }, { action: "books.burn.v1", input: { id: "b1" } }]);
    expect([line(), toasts.value.at(-1)!.text]).toEqual(["Taken back.", "“Start my day” is taken back."]);
  });

  it("stops at a step that lacks what an earlier one was to give, and offers what was done back", async () => {
    await start(); await own([add("Dune"), add("{step1.id}")]);
    reply = () => ({ status: "ok", output: { undo: { action: "books.burn.v1", input: { id: "b1" } } } });
    await press();
    expect(calls).toHaveLength(1);
    expect([said(), button("Undo")?.textContent]).toEqual(["“Start my day” stopped at step 2 of 2, “Add to books”: step 1 did not give what it needs. Step 1 is done.", "Undo"]);
  });

  it("stops where one waits for approval, with a way to it", async () => {
    await start(); await own([add("Dune"), OPEN]);
    reply = () => ({ status: "pending", request: "req_1" });
    await press();
    expect(views()).toEqual([]);
    expect(said()).toBe("“Start my day” waits at step 1 of 2, “Add to books”: it needs your approval first. Step 2 was not started.");
    await click("Review");
    expect(reviewRequestId.value).toBe("req_1");
    reviewRequestId.value = null;
  });

  it("stops when Mini is locked while it runs", async () => {
    await start(); await own([add("Dune"), OPEN]);
    reply = () => { protection.value = { state: "locked" } as never; };
    await press();
    expect(views()).toEqual([]);
    expect(said()).toContain("Mini was locked. Step 1 is done.");
  });

  it("does not run an action that began to ask after the person said go", async () => {
    await start(); await own([OPEN, add("Dune")]);
    await type("start my day");
    ACTIONS = ACTIONS.map((a) => ({ ...a, sideEffect: "destructive" }));
    await key("Enter"); await flush(20);
    expect(calls).toEqual([]);
    expect(said()).toContain("stopped at step 2 of 2, “Add to books”: it sends or deletes something, and you were not asked about that. Run the command again. Step 1 is done.");
  });

  it("does nothing at all when a step names what is not in Mini", async () => {
    await start(); await own([add("Dune"), { do: "open", app: "dev.t.gone" }]);
    await press();
    expect(asked()).toBe("Step 2 of 2 cannot be done. That app is not in Mini any more. Nothing was done.");
    await yes();
    expect([shown(), calls, paletteOpen.value]).toEqual([null, [], true]);
  });
});

describe("while its steps are done", () => {
  const ask = (id: string) => ({ id, kind: "action", action: "books.add.v1", appId: M.id, actor: { kind: "user" }, status: "pending", createdAt: 1, expiresAt: 2 }) as never;
  let answer: (v: unknown) => void, refuse: (e: unknown) => void, held: AbortSignal | undefined;
  const holds = () => new Promise((ok, no) => { answer = ok; refuse = no; held = signals.at(-1); held?.addEventListener("abort", () => no(new DOMException("gone", "AbortError"))); });
  const labels = () => [...shown()!.querySelectorAll(".stp-steps li")].map((l) => (l as HTMLElement).dataset.state ?? "");
  beforeEach(() => { signals.length = 0; asks.clear(); pendingRequests.value = []; });

  it("waits where the person is asked, and goes on with the answer of that one call", async () => {
    await start(); await own([add("Dune"), add("Next to {step1.id}")]);
    reply = () => (calls.length === 1 ? holds() : undefined);
    await press();
    expect([labels(), line()]).toEqual([["going", ""], "Step 1 of 2"]);
    await act(async () => { pendingRequests.value = [ask("r1")]; }); await flush();
    expect([labels(), line()]).toEqual([["waits", ""], "Step 1 of 2 waits for your OK."]);
    await click("Look and answer");
    expect([reviewRequestId.value, paletteOpen.value]).toEqual(["r1", false]);
    reviewRequestId.value = null;
    act(() => render(null, root)); // as the shell does with a launcher that closed
    await act(async () => { pendingRequests.value = []; answer({ status: "ok", output: { id: "b7" } }); }); await flush(20);
    // The step that was allowed ran in the call that was held: it is not sent again.
    expect(calls.map((c) => c.input.title)).toEqual(["Dune", "Next to b7"]);
    expect(toasts.value.at(-1)!.text).toBe("“Start my day”: both steps are done.");
  });

  it("stops with the reason when the person says no", async () => {
    await start(); await own([add("Dune"), add("Emma")]);
    reply = () => holds();
    await press();
    await act(async () => { pendingRequests.value = [ask("r1")]; }); await flush();
    await act(async () => { pendingRequests.value = []; answer({ status: "denied", error: { code: "request_denied", message: "The request was denied." } }); }); await flush(20);
    expect([calls.length, line()]).toEqual([1, "Stopped at step 1 of 2, “Add to books”: The request was denied. Step 2 was not started."]);
  });

  it.each([
    ["expired", "Stopped at step 1 of 2, “Add to books”: you stopped it. Step 2 was not started."],
    ["allowed", "Stopped at step 1 of 2, “Add to books”: you stopped it. It may have happened all the same. Step 2 was not started."],
  ])("lets the question go when it is stopped, and says what is certain (%s)", async (status, words) => {
    await start(); await own([add("Dune"), add("Emma")]);
    reply = () => holds(); asks.set("r1", status);
    await press();
    await act(async () => { pendingRequests.value = [ask("r1")]; }); await flush();
    await click("Stop");
    expect([held?.aborted, calls.length, line()]).toEqual([true, 1, words]);
  });

  it("lets the question go when Mini is locked or another workspace comes to the front", async () => {
    await start(); await own([add("Dune"), add("Emma")]);
    reply = () => holds(); asks.set("r1", "expired");
    await press();
    await act(async () => { pendingRequests.value = [ask("r1")]; }); await flush();
    await act(async () => { protection.value = { state: "locked" } as never; }); await flush(20);
    expect([held?.aborted, calls.length]).toEqual([true, 1]);
    expect(toasts.value.at(-1)!.text).toContain("Mini was locked. Step 2 was not started.");
  });

  it("ends the step that is going before it stops", async () => {
    await start(); await own([add("Dune"), add("Emma")]);
    reply = () => holds();
    await press(); await click("Stop");
    expect([held?.aborted, line()]).toEqual([false, "Stopping after this step…"]);
    await act(async () => { answer({ status: "ok", output: {} }); }); await flush(20);
    expect([calls.length, labels()]).toEqual([1, ["ok", "bad"]]);
  });

  it("tries again from the step that failed, with what the ones before it gave", async () => {
    await start(); await own([add("Dune"), add("Next to {step1.id}")]);
    reply = () => (calls.length === 2 ? { status: "denied", error: { code: "denied_by_rule", message: "Your rules say no." } } : { status: "ok", output: { id: `b${calls.length}` } });
    await press();
    expect(labels()).toEqual(["ok", "bad"]);
    await click("Try again from step 2");
    expect(calls.map((c) => c.input.title)).toEqual(["Dune", "Next to b1", "Next to b1"]);
    expect(line()).toBe("Both steps are done.");
  });

  it("asks before it repeats a step that may have happened", async () => {
    await start(); await own([add("Dune"), add("Emma")]);
    reply = () => (calls.length === 2 ? Promise.reject(new Error("lost")) : undefined);
    await press();
    expect(line()).toContain("It may have happened all the same.");
    await click("Try again from step 2");
    expect([calls.length, line()]).toEqual([2, "Step 2 may have happened already. Do it again?"]);
    await click("Yes, do it again");
    expect([calls.length, line()]).toEqual([3, "Both steps are done."]);
  });
});

describe("one an agent made", () => {
  it("shows every step in full on the first press, asks once, and still asks where an action does", async () => {
    await start(); await own([add("Dune"), { do: "run", action: "books.burn.v1", input: { title: "Emma" } }], { madeBy: { kind: "agent", name: "Agent" } });
    await press();
    expect(asked()).toBe('An agent named “Agent” made this command. It does 2 things, one after another:\n1. It runs “Add to books” in Books with {"title":"Dune"}.\n2. It runs “Burn a book” in Books with {"title":"Emma"}.\nMini asks this once.');
    await yes();
    expect(calls).toEqual([]);
    expect(asked()).toContain("Step 2 of 2: Burn a book deletes");
    expect((stored.launcher as any).commands[0]).not.toHaveProperty("madeBy");
    await yes();
    expect(calls.map((c) => c.action)).toEqual(["books.add.v1", "books.burn.v1"]);
  });
});

describe("from the floating launcher", () => {
  it("asks there, and the main window does the steps", async () => {
    await start(true); await own([add("Dune"), { do: "run", action: "books.burn.v1" }, OPEN]);
    await press();
    expect(asked()).toContain("Step 2 of 3");
    expect(handed).toEqual([]);
    await yes();
    expect(calls).toEqual([]);
    expect(handed).toHaveLength(1);
    await act(async () => { handlePaletteDispatch(JSON.parse(JSON.stringify(handed[0]))); }); await flush(30);
    expect(calls.map((c) => c.action)).toEqual(["books.add.v1", "books.burn.v1"]);
    expect(views()).toEqual(["dev.t.books"]);
  });
  it("says so when they are too much to hand over", async () => {
    await start(true); await own([add("x".repeat(3900)), add("y".repeat(3900))]);
    await press();
    expect(asked()).toBe("That is too much to send from here. Open Mini and run it from the command bar there.");
    expect(handed).toEqual([]);
  });
});
