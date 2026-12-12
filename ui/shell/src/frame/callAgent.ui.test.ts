// @vitest-environment happy-dom
// Copy as call reaches the Agent's run steps (frontier.html#copy-as-call; LABS-BUILT.md "Copy as call"): the switch is a core
// setting the Agent cannot read, so the shell tells Agent frames, and only them, `labs.copycall {on}` when it changes, and a
// new Agent document once it is ready while the lab is on. The real shell bridge and a real SDK frame; nothing else mocked.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMini } from "@mini/sdk";
import { labCopyCall } from "../state/labSignals";
import { markReady, post, registerFrame } from "./bridge";
import { COPYCALL_COMMAND, DASHBOARD, wireCallAgent } from "./callAgent";
import { callsToggled } from "./callView";

const HOST = "http://127.0.0.1:7410";
const AGENT = "dev.mini.agent";
const tick = () => new Promise((r) => setTimeout(r, 0));
const regs: { unregister(): void }[] = [];

function recorder(appId: string, itemId = `${appId}-1`) {
  const got: Record<string, unknown>[] = [];
  const win = { postMessage: (m: Record<string, unknown>) => { got.push(m); } } as unknown as Window;
  const r = registerFrame({ itemId, appId, win, hostOrigin: HOST, handler: () => {} });
  regs.push(r);
  markReady(r.ctx);
  /** The frame says something to the shell, as its SDK or its own bridge would. */
  const say = (data: Record<string, unknown>) => window.dispatchEvent(new MessageEvent("message", { data: { mini: 1, ...data }, source: win as unknown as MessageEventSource, origin: "null" }));
  return { ctx: r.ctx, say, calls: () => got.filter((m) => m.type === "command" && m.name === COPYCALL_COMMAND).map((m) => m.args) };
}

beforeEach(() => { labCopyCall.value = false; callsToggled.value = false; wireCallAgent(); });
afterEach(() => { regs.splice(0).forEach((r) => { r.unregister(); }); labCopyCall.value = false; callsToggled.value = false; });

describe("the shell tells the Agent", () => {
  it("on every change, and no other app", () => {
    const agent = recorder(AGENT);
    const other = recorder("dev.mini.notes");
    expect(agent.calls()).toEqual([]);
    labCopyCall.value = true;
    expect(agent.calls()).toEqual([{ on: true }]);
    labCopyCall.value = false;
    expect(agent.calls()).toEqual([{ on: true }, { on: false }]);
    expect(other.calls()).toEqual([]);
  });

  it("a new Agent document (or a reload) only while the lab is on", () => {
    const off = recorder(AGENT, "a-off");
    expect(off.calls()).toEqual([]);
    labCopyCall.value = true;
    const late = recorder(AGENT, "a-late");
    expect(late.calls()).toEqual([{ on: true }]);
    markReady(late.ctx); // a reload: the new document hears again
    expect(late.calls()).toEqual([{ on: true }, { on: true }]);
    expect(recorder("dev.mini.notes").calls()).toEqual([]);
  });

  it("reaches a real SDK frame as a command event", async () => {
    const appListeners = new Set<(d: unknown, fromParent: boolean) => void>();
    const win = { postMessage: (m: unknown) => { queueMicrotask(() => appListeners.forEach((cb) => { cb(m, true); })); } } as unknown as Window;
    const init = { hostUrl: HOST, token: "tok_0123456789abcdef", app: { id: AGENT, version: "1.0.0" }, view: { id: "main", instance: "i1", slot: "pane" }, context: { workspace: "local:ws" }, settings: {}, theme: "light" };
    const r = registerFrame({
      itemId: "sdk-agent", appId: AGENT, win, hostOrigin: HOST,
      handler: (msg) => { if (msg.type === "hello") { post(r.ctx, { type: "init", ...init }); markReady(r.ctx); } },
    });
    regs.push(r);
    const mini = createMini({
      bridge: {
        parent: { postMessage: (m) => { window.dispatchEvent(new MessageEvent("message", { data: m, source: win as unknown as MessageEventSource, origin: "null" })); } },
        isTop: false,
        listen: (cb) => { appListeners.add(cb); return () => { appListeners.delete(cb); }; },
      },
      fetch: async () => new Response("{}"),
      root: { classList: { toggle: () => {} }, style: { setProperty: () => {}, removeProperty: () => {} }, setAttribute: () => {}, removeAttribute: () => {} } as never,
    });
    await mini.ready();
    const heard: unknown[] = [];
    mini.on("command", (cmd: { name: string; args?: unknown }) => { if (cmd.name === COPYCALL_COMMAND) heard.push(cmd.args); });
    labCopyCall.value = true;
    await tick();
    expect(heard).toEqual([{ on: true }]);
  });
});

describe("the shell tells the Terminal, whose selected call lines open in the bar", () => {
  it("on every change, and a new Terminal document only while the lab is on", () => {
    const term = recorder("dev.mini.terminal");
    labCopyCall.value = true;
    expect(term.calls()).toEqual([{ on: true }]);
    labCopyCall.value = false;
    expect(term.calls()).toEqual([{ on: true }, { on: false }]);
    expect(recorder("dev.mini.terminal", "t-off").calls()).toEqual([]);
    labCopyCall.value = true;
    expect(recorder("dev.mini.terminal", "t-late").calls()).toEqual([{ on: true }]);
  });
});

describe("the shell tells the Dashboard, whose tiles are drawn in its own frame", () => {
  it("whether the lab is on and whether calls are shown, on every change", () => {
    const dash = recorder(DASHBOARD);
    const agent = recorder(AGENT, "a-dash");
    callsToggled.value = true; // the toggle with the lab off says nothing
    expect(dash.calls()).toEqual([]);
    labCopyCall.value = true;
    expect(dash.calls()).toEqual([{ on: true, shown: true }]);
    callsToggled.value = false;
    expect(dash.calls()).toEqual([{ on: true, shown: true }, { on: true, shown: false }]);
    labCopyCall.value = false;
    expect(dash.calls()).toEqual([{ on: true, shown: true }, { on: true, shown: false }, { on: false, shown: false }]);
    // The Agent keeps hearing only whether the lab is on.
    expect(agent.calls()).toEqual([{ on: true }, { on: false }]);
  });

  it("a new Dashboard document hears the toggle once it is ready, only while the lab is on", () => {
    callsToggled.value = true;
    expect(recorder(DASHBOARD, "d-off").calls()).toEqual([]);
    labCopyCall.value = true;
    expect(recorder(DASHBOARD, "d-late").calls()).toEqual([{ on: true, shown: true }]);
  });

  it("follows the chord or Escape pressed in the Dashboard's frame, and nobody else's", () => {
    const dash = recorder(DASHBOARD, "d-say");
    const notes = recorder("dev.mini.notes", "n-say");
    dash.say({ type: "calls.show", show: true });
    expect(callsToggled.value).toBe(false); // the lab is off: nothing turns
    labCopyCall.value = true;
    notes.say({ type: "calls.show", show: true });
    expect(callsToggled.value).toBe(false);
    dash.say({ type: "calls.show", show: "yes" });
    expect(callsToggled.value).toBe(false);
    dash.say({ type: "calls.show", show: true });
    expect(callsToggled.value).toBe(true);
    expect(dash.calls().at(-1)).toEqual({ on: true, shown: true });
    dash.say({ type: "calls.show", show: false });
    expect(callsToggled.value).toBe(false);
  });
});
