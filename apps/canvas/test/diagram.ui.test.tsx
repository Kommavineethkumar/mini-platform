// @vitest-environment happy-dom
// Describe a diagram (diagram.tsx, DiagramPanel.tsx, Labs): the person describes a diagram, Mini's agent answers in
// Mermaid, and nothing reaches the board until Insert or Apply. The agent is a fake `mini.call`: each test says what
// it answers, so these cover the Canvas's side of the ask and not the platform's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void, toast: (() => {}) as (...a: unknown[]) => void,
  settings: {} as Record<string, unknown>, call: (async () => ({})) as (...a: unknown[]) => Promise<unknown> }));
const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, get settings() { return mocks.settings; }, call: (...a: unknown[]) => mocks.call(...a),
      view: { get params() { return mocks.params; } }, on: () => () => {}, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: (...a: unknown[]) => mocks.toast(...a) },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { isConnector, validShape, type BoxShape as Shape, type Shape as AnyShape } from "../src/model";

const copy = <V,>(v: V): V => JSON.parse(JSON.stringify(v));
function fakeKv() {
  const store = new Map<string, unknown>();
  return {
    store,
    async get(key: string) { const v = store.get(key); return v === undefined ? undefined : copy(v); },
    async set(key: string, value: unknown) { store.set(key, copy(value)); },
    async delete(key: string) { store.delete(key); },
    async compareExchange(key: string, expected: unknown, replacement: unknown) {
      if (JSON.stringify(store.get(key)) !== JSON.stringify(expected)) return false;
      if (replacement === undefined) store.delete(key); else store.set(key, copy(replacement));
      return true;
    },
    async list(prefix = "") { return [...store.keys()].filter((k) => k.startsWith(prefix)); },
  };
}
const rect = (o: Partial<Shape> = {}): Shape => ({ kind: "rect", parent: { id: "root", pos: "V" }, x: 0, y: 0, w: 100, h: 100, rot: 0, fill: "accent", stroke: "accent", ...o });

for (const [prop, size] of [["clientWidth", 800], ["clientHeight", 600]] as const) {
  Object.defineProperty(HTMLElement.prototype, prop, { configurable: true, get() { return (this as HTMLElement).classList.contains("stage") ? size : 0; } });
}
HTMLCanvasElement.prototype.getContext = (() => new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 7 }) : () => {}), set: () => true })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;

const OWN: CollabScope = personalCollabScope("local:ws_1", { workspace: "My space" });
const TEAM = { account: "acc_1", orgId: "org_1", workspaceId: "ws_1" };
/** A shared board this person may only look at. */
const VIEWER: CollabScope = { kind: "workspace", key: collabScopeKey("workspace", TEAM), ...TEAM, label: { workspace: "Design", org: "Acme" }, role: "viewer", capabilities: capabilitiesFor("viewer", "workspace"), self: { id: "usr_me", name: "Me" } };
let scope: CollabScope = OWN;
let kv: ReturnType<typeof fakeKv>;
let host: CollabHost;
const room = (name: string) => createCollabRoom<Shape, never>(host, name, { validate: validShape, scope: "personal" }) as unknown as Promise<CanvasRoom>;
const el = document.createElement("div");
document.body.append(el);
const tick = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

const need = <T,>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`Expected ${what}.`); return v; };
const mount = async () => { await act(async () => { render(<App />, el); }); await tick(40); };
const shapes = async (): Promise<AnyShape[]> => { const r = await room("canvas"); const out = r.entries().map((e) => e.value as unknown as AnyShape); r.close(); return out; };
const boxes = async () => (await shapes()).filter((s): s is Shape => !isConnector(s));
const lines = async () => (await shapes()).filter(isConnector);
const key = async (k: string, o: KeyboardEventInit = {}, on: EventTarget = document.body) => {
  await act(async () => { on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o })); });
  await tick(10);
};
const typeInto = async (input: HTMLInputElement | HTMLTextAreaElement, text: string) => {
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await tick(10);
};
const button = (label: string, within: ParentNode = document) => need([...within.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.textContent ?? "").trim() === label), `button "${label}"`);
const click = async (b: HTMLElement) => { await act(async () => { b.click(); }); await tick(40); };

let call: ReturnType<typeof vi.fn>;
/** The rooms the app opened, by name. */
const opened = new Map<string, Promise<CanvasRoom>>();

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: () => () => {}, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => { const r = createCollabRoom(host, name, opts); opened.set(name, r as unknown as Promise<CanvasRoom>); return r; }) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.params = {};
  mocks.toast = vi.fn();
  scope = OWN;
  opened.clear();
  mocks.settings = { labsDiagram: true };
  call = vi.fn();
  mocks.call = (...a: unknown[]) => call(...a) as Promise<unknown>;
});
afterEach(() => { render(null, el); handlers.clear(); });


const FLOW = "flowchart TD\n  a[Start] --> b{Ready?}\n  b -->|yes| c[Ship]";
const answer = (text: string, status = "completed") => ({ text, status });
const fenced = (text: string) => `Here is the diagram you asked for:\n\n\`\`\`mermaid\n${text}\n\`\`\`\n\nLet me know if you want changes.`;
/** A call the test answers when it chooses. */
function held() {
  let settle: (v: unknown) => void = () => {};
  const promise = new Promise<unknown>((r) => { settle = r; });
  return { promise, settle };
}
const panel = () => document.querySelector<HTMLElement>(".canvas-diagram");
const field = (label: string) => need(document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`), `the "${label}" field`);
const wand = () => el.querySelector<HTMLButtonElement>('button[aria-label="Describe a diagram"]');
const status = () => panel()?.querySelector('[role="status"]')?.textContent ?? "";
const alertText = () => panel()?.querySelector('[role="alert"]')?.textContent ?? "";
const command = async (label: string) => {
  await key("j", { ctrlKey: true });
  const input = () => need(el.querySelector<HTMLInputElement>('input[role="combobox"]'), "the menu's field");
  await typeInto(input(), label);
  const found = [...el.querySelectorAll('[role="option"]')].some((o) => (o.textContent ?? "").includes(label));
  if (found) await key("Enter", {}, input()); else await key("Escape", {}, input());
  await tick(20);
  return found;
};
const describe_ = async (text: string) => {
  await click(need(wand(), "the toolbar's diagram button"));
  await typeInto(field("Describe the diagram"), text);
  await click(button("Generate", need(panel(), "the panel")));
};
/** The diagram a refine prompt shows the agent. */
const shown = (prompt: string) => need(/The diagram now:\n([\s\S]*?)\n\nThe instruction/.exec(prompt)?.[1], "the diagram in the prompt");
const prompts = () => call.mock.calls.map((c) => String((c[1] as { prompt: string }).prompt));
/** A diagram made and inserted, left selected. */
const seeded = async () => {
  call.mockResolvedValueOnce(answer(FLOW));
  await mount();
  await describe_("How we ship");
  await click(button("Insert", need(panel(), "the panel")));
  call.mockClear();
};

describe("the Labs switch", () => {
  it("offers nothing while the setting is off", async () => {
    mocks.settings = {};
    await mount();
    expect(wand()).toBeNull();
    expect(await command("Describe a diagram")).toBe(false);
    expect(panel()).toBeNull();
  });
});

describe("describing a diagram", () => {
  it("asks Mini's agent in read mode, previews the answer, and writes nothing until Insert", async () => {
    call.mockResolvedValueOnce(answer(fenced(FLOW)));
    await mount();
    await describe_("How we ship a release");
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0]?.[0]).toBe("agent.ask.v1");
    expect(call.mock.calls[0]?.[1]).toMatchObject({ mode: "read", interactionMode: "plan", maxSteps: 1 });
    expect(prompts()[0]).toContain(JSON.stringify("How we ship a release"));
    expect(status()).toContain("Flowchart: adds 3 shapes");
    expect(await shapes()).toHaveLength(0);

    await click(button("Insert", need(panel(), "the panel")));
    expect(panel()).toBeNull();
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Ready?", "Ship", "Start"]);
    expect(await lines()).toHaveLength(2);
    for (const s of await shapes()) expect(validShape("usr:1", s)).toBeNull();
    // One undo step takes the whole diagram back.
    await key("z", { ctrlKey: true });
    await tick(40);
    expect(await shapes()).toHaveLength(0);
  });

  it("opens from the command menu, and Back returns to the description without inserting", async () => {
    call.mockResolvedValueOnce(answer("mindmap\n  Launch\n    Plan\n    Build"));
    await mount();
    expect(await command("Describe a diagram")).toBe(true);
    await typeInto(field("Describe the diagram"), "Launch topics");
    await click(button("Generate", need(panel(), "the panel")));
    expect(status()).toContain("Mind map: adds");
    await click(button("Back", need(panel(), "the panel")));
    expect(field("Describe the diagram").value).toBe("Launch topics");
    expect(field("Describe the diagram").disabled).toBe(false);
    expect(await shapes()).toHaveLength(0);
  });

  it("drops the answer of an ask that was cancelled", async () => {
    const wait = held();
    call.mockReturnValueOnce(wait.promise);
    await mount();
    await describe_("Something slow");
    expect(status()).toContain("Asking Mini's agent");
    await click(button("Cancel", need(panel(), "the panel")));
    expect(status()).toBe("");
    expect(field("Describe the diagram").value).toBe("Something slow");
    await act(async () => { wait.settle(answer(FLOW)); });
    await tick(40);
    expect(status()).toBe("");
    expect(() => button("Insert", need(panel(), "the panel"))).toThrow();
    expect(await shapes()).toHaveLength(0);
  });

  it("asks once more with the parser's words when the answer cannot be read, and says so", async () => {
    call.mockResolvedValueOnce(answer("I would draw three boxes in a row.")).mockResolvedValueOnce(answer(FLOW));
    await mount();
    await describe_("How we ship");
    expect(call).toHaveBeenCalledTimes(2);
    expect(prompts()[1]).toContain(prompts()[0]);
    expect(prompts()[1]).toContain("could not be read");
    expect(status()).toContain("Read on the second try.");
    await click(button("Insert", need(panel(), "the panel")));
    expect(await boxes()).toHaveLength(3);
  });

  it("stops after the second failure, shows what came back, and Try again starts over", async () => {
    call.mockResolvedValueOnce(answer("no diagram here")).mockResolvedValueOnce(answer("Sorry, still no diagram."));
    await mount();
    await describe_("How we ship");
    expect(call).toHaveBeenCalledTimes(2);
    expect(alertText()).not.toBe("");
    expect(need(panel()?.querySelector<HTMLTextAreaElement>(".canvas-diagram-raw textarea"), "what came back").value).toContain("still no diagram");
    expect(() => button("Insert", need(panel(), "the panel"))).toThrow();
    expect(await shapes()).toHaveLength(0);

    call.mockResolvedValueOnce(answer(FLOW));
    await click(button("Try again", need(panel(), "the panel")));
    expect(call).toHaveBeenCalledTimes(3);
    expect(prompts()[2]).toBe(prompts()[0]);
    expect(status()).toContain("Flowchart: adds 3 shapes");
  });

  it("turns a refused or failed call into a problem it can retry", async () => {
    call.mockRejectedValueOnce(new Error("denied"));
    await mount();
    await describe_("How we ship");
    expect(alertText()).toContain("denied");
    expect(button("Try again", need(panel(), "the panel"))).toBeTruthy();
    expect(await shapes()).toHaveLength(0);
  });
});

describe("refining a diagram on the board", () => {
  it("changes the selected diagram in place: kept shapes keep their place, one undo step", async () => {
    await seeded();
    const before = await boxes();
    expect(await command("Refine diagram")).toBe(true);
    expect(field("What to change")).toBeTruthy();
    await typeInto(field("What to change"), "Call the last step Release and add a retro after it");
    let sent = "";
    call.mockImplementationOnce(async (_action: string, input: { prompt: string }) => {
      sent = input.prompt;
      const text = shown(input.prompt);
      const ship = need(/(\w+)\[\s*"?Ship/.exec(text), "the Ship node")[1];
      return answer(`${text.replace("Ship", "Release")}\n  ${ship} --> retro[Retro]`);
    });
    await click(button("Refine", need(panel(), "the panel")));
    expect(sent).toContain(JSON.stringify("Call the last step Release and add a retro after it"));
    expect(status()).toContain("Applying:");
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Ready?", "Ship", "Start"]);

    await click(button("Apply", need(panel(), "the panel")));
    expect(panel()).toBeNull();
    const now = await boxes();
    expect(now.map((s) => s.text).sort()).toEqual(["Ready?", "Release", "Retro", "Start"]);
    for (const was of before) {
      const same = need(now.find((s) => s.x === was.x && s.y === was.y), `the shape that was "${was.text}"`);
      expect(same.text).toBe(was.text === "Ship" ? "Release" : was.text);
    }
    expect(await lines()).toHaveLength(3);
    await key("z", { ctrlKey: true });
    await tick(40);
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Ready?", "Ship", "Start"]);
  });

  it("writes nothing and says why when the diagram changed while the request was out", async () => {
    await seeded();
    await command("Refine diagram");
    await typeInto(field("What to change"), "Rename Start to Begin");
    call.mockImplementationOnce(async (_action: string, input: { prompt: string }) =>
      answer(shown(input.prompt).replace("Start", "Begin")));
    await click(button("Refine", need(panel(), "the panel")));
    expect(status()).toContain("Applying:");
    // One of its shapes changes under the open panel, as a teammate's edit arriving would change it. (A personal
    // room in this harness hears no second handle, so the change is written through the room the app holds.)
    const live = need(await opened.get("canvas"), "the board's room");
    const entry = need(live.entries().find((e) => (e.value as unknown as Shape).text === "Ship"), "the Ship shape");
    await act(async () => { await live.batch([{ op: "set", id: entry.id, value: { ...(entry.value as unknown as Shape), text: "Ship it" } }]); });
    await tick(60);

    // The panel says so before Apply is pressed, and Apply is off.
    expect(alertText()).toMatch(/changed on the board/);
    expect(button("Apply", need(panel(), "the panel")).disabled).toBe(true);
    await click(button("Apply", need(panel(), "the panel")));
    expect(need(panel(), "the panel, still open")).toBeTruthy();
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Ready?", "Ship it", "Start"]);
  });

  it("suggests children for one selected shape and adds them under it", async () => {
    const r = await room("canvas");
    await r.batch([{ op: "set", id: "me1:1", value: rect({ text: "Launch", x: 300, y: 200, w: 120, h: 60 }) }]);
    await tick(20);
    r.close();
    await mount();
    await key("a", { ctrlKey: true });
    call.mockResolvedValueOnce(answer("mindmap\n  Launch\n    Pricing\n    Press\n    Docs"));
    expect(await command("Suggest children")).toBe(true);
    await tick(40);
    expect(prompts()[0]).toContain(JSON.stringify("Launch"));
    expect(status()).toContain("Applying:");
    await click(button("Apply", need(panel(), "the panel")));
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Docs", "Launch", "Press", "Pricing"]);
    expect(await lines()).toHaveLength(3);
    expect(need((await boxes()).find((s) => s.text === "Launch"), "the node")).toMatchObject({ x: 300, y: 200 });
  });
});

describe("on a board the person can only view", () => {
  it("offers no way to ask, and never calls the agent", async () => {
    scope = VIEWER;
    await mount();
    expect(wand()).toBeNull();
    expect(await command("Describe a diagram")).toBe(false);
    expect(await command("Refine diagram")).toBe(false);
    expect(panel()).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
});
