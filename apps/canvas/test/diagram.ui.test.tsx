// @vitest-environment happy-dom
// Describe a diagram (diagram.tsx, DiagramPanel.tsx, Labs): the person describes a diagram, the model answers in
// Mermaid, and nothing reaches the board until Insert or Apply. The model is a fake `mini.model.complete`: each test
// says what it streams, in the chunks the host sends (docs/HOST_API.md, `model/complete`), so these cover the Canvas's
// side of the ask and not the platform's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { capabilitiesFor, collabScopeKey, personalCollabScope, type CollabScope } from "@mini/types";

const mocks = vi.hoisted(() => ({ collab: undefined as unknown, params: {} as Record<string, unknown>, setTitle: (() => {}) as (...a: unknown[]) => void, toast: (() => {}) as (...a: unknown[]) => void,
  listeners: new Map<string, Set<(v: unknown) => void>>(), settings: {} as Record<string, unknown>, complete: (() => undefined) as (...a: unknown[]) => unknown, call: (() => undefined) as (...a: unknown[]) => unknown }));

const approval = vi.hoisted(() => ({
  receipt: undefined as (() => Promise<"not-started" | "unconfirmed" | "confirmed">) | undefined,
  retained: undefined as (() => void) | undefined,
}));
vi.mock("../src/edits", async (actual) => {
  const real = await actual<typeof import("../src/edits")>();
  return {
    ...real,
    boardEdits(...args: Parameters<typeof real.boardEdits>) {
      const edits = real.boardEdits(...args);
      return {
        ...edits,
        commitConfirmed: (...input: Parameters<typeof edits.commitConfirmed>) => approval.receipt?.() ?? edits.commitConfirmed(...input),
      };
    },
  };
});
vi.mock("../src/DiagramPanel", async (actual) => {
  const real = await actual<typeof import("../src/DiagramPanel")>();
  return {
    ...real,
    DiagramPanel(props: Parameters<typeof real.DiagramPanel>[0]) {
      if ((props.draft || (props.mode === "refine" && props.change?.words)) && !props.placement) approval.retained = props.onDone;
      return <real.DiagramPanel {...props} />;
    },
  };
});

const handlers = vi.hoisted(() => new Map<string, (input: unknown) => unknown>());
vi.mock("@mini/sdk", async (actual) => {
  const real = await actual<typeof import("@mini/sdk")>();
  const handle = (name: string, fn: (input: unknown) => unknown) => { handlers.set(name, fn); return () => { if (handlers.get(name) === fn) handlers.delete(name); }; };
  return {
    ...real,
    mini: {
      get collab() { return mocks.collab; }, get context() { return { workspace: "local:ws_1" }; }, get settings() { return mocks.settings; }, call: (...a: unknown[]) => mocks.call(...a), model: { complete: (...a: unknown[]) => mocks.complete(...a) },
      view: { get params() { return mocks.params; } }, on: (name: string, fn: (v: unknown) => void) => { const set = mocks.listeners.get(name) ?? new Set(); set.add(fn); mocks.listeners.set(name, set); return () => { set.delete(fn); }; }, handle, duplicate: real.makeDuplicate(handle),
      ui: { setTitle: (...a: unknown[]) => mocks.setTitle(...a), toast: (...a: unknown[]) => mocks.toast(...a) },
      activeInterval: () => () => {},
    },
  };
});
import { createCollabRoom, type CollabHost, type CollabRoomOptions, type MiniCollab } from "@mini/sdk";
import { App } from "../src/App";
import type { CanvasRoom } from "../src/collab";
import { isConnector, validShape, type BoxShape as Shape, type Shape as AnyShape } from "../src/model";
import { moreOffers, moreRow } from "./fixtures/boardMenus";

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
/** Who hears the host's scope changes (a sign-in settling, a role changing). */
/** While set, a room the app asks for is not handed over until it settles: the board is being opened again. */
let reopening: Promise<void> | null = null;
const scopeHeard = new Set<(s: CollabScope) => void>();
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

/** The fake `mini.model.complete`. */
let call: ReturnType<typeof vi.fn>;
/** `mini.call`, which this feature must never reach. */
let action: ReturnType<typeof vi.fn>;
/** The rooms the app opened, by name. */
const opened = new Map<string, Promise<CanvasRoom>>();

beforeEach(async () => {
  kv = fakeKv();
  host = { kv: kv as unknown as CollabHost["kv"], scope: () => scope, onScope: (fn) => { scopeHeard.add(fn); return () => { scopeHeard.delete(fn); }; }, workspace: () => scope.workspaceId, appId: () => "dev.mini.canvas" };
  const collab: MiniCollab = { scope: () => scope, onScope: host.onScope, room: ((name: string, opts: CollabRoomOptions<unknown> = {}) => { const r = createCollabRoom(host, name, opts); opened.set(name, r as unknown as Promise<CanvasRoom>); return reopening ? reopening.then(() => r) : r; }) as MiniCollab["room"], setMode: vi.fn() };
  mocks.collab = collab;
  mocks.params = {};
  mocks.toast = vi.fn();
  scope = OWN;
  opened.clear();
  mocks.listeners.clear();
  scopeHeard.clear();
  reopening = null;
  mocks.settings = { labsDiagram: true };
  approval.receipt = undefined;
  approval.retained = undefined;
  call = vi.fn();
  mocks.complete = (...a: unknown[]) => call(...a);
  action = vi.fn();
  mocks.call = (...a: unknown[]) => action(...a);
});
afterEach(() => { render(null, el); handlers.clear(); });


const FLOW = "flowchart TD\n  a[Start] --> b{Ready?}\n  b -->|yes| c[Ship]";
type Req = { messages: { role: string; content: string }[]; maxTokens: number };
type Opts = { signal: AbortSignal };
/** A finished stream: the text in two pieces, then why the model stopped. */
const answer = (text: string, stopReason = "end_turn") => (async function* () {
  const cut = Math.ceil(text.length / 2);
  yield { type: "text", text: text.slice(0, cut) };
  if (cut < text.length) yield { type: "text", text: text.slice(cut) };
  yield { type: "done", stopReason };
})();
/** A stream the host ended with an error chunk. */
const failing = (message: string) => (async function* () { yield { type: "error", error: { code: "upstream_error", message } }; })();
const fenced = (text: string) => `Here is the diagram you asked for:\n\n\`\`\`mermaid\n${text}\n\`\`\`\n\nLet me know if you want changes.`;
/**
 * A stream that sends `first` and then waits: for the test to send the rest, or for the request to be aborted, which
 * ends it the way the SDK's fetch does (an AbortError).
 */
function held(first = "") {
  let settle: (text: string) => void = () => {};
  const rest = new Promise<string>((r) => { settle = r; });
  let signal: AbortSignal | undefined;
  const stream = (_req: Req, opts: Opts) => (async function* () {
    signal = opts.signal;
    if (first) yield { type: "text", text: first };
    const gone = new Promise<never>((_, no) => opts.signal.addEventListener("abort", () => no(new DOMException("Aborted", "AbortError")), { once: true }));
    yield { type: "text", text: await Promise.race([rest, gone]) };
    yield { type: "done", stopReason: "end_turn" };
  })();
  return { stream, settle, signal: () => signal };
}
const panel = () => document.querySelector<HTMLElement>(".canvas-diagram");
const field = (label: string) => need(document.querySelector<HTMLTextAreaElement>(`textarea[aria-label="${label}"]`), `the "${label}" field`);
/** The More menu's Describe a diagram row (the menu is left open); null when it is not offered. */
const wand = () => moreRow("Describe a diagram", el);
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
  await click(need(await wand(), "the toolbar's diagram button"));
  await typeInto(field("Describe the diagram"), text);
  await click(button("Generate", need(panel(), "the panel")));
};
/** The diagram a refine prompt shows the agent. */
const shown = (prompt: string) => need(/The diagram now:\n([\s\S]*?)\n\nThe instruction/.exec(prompt)?.[1], "the diagram in the prompt");
const prompts = () => call.mock.calls.map((c) => String((c[0] as Req).messages[0]?.content));
/** A diagram made and inserted, left selected. */
const seeded = async () => {
  call.mockReturnValueOnce(answer(FLOW));
  await mount();
  await describe_("How we ship");
  await click(button("Insert", need(panel(), "the panel")));
  call.mockClear();
};

describe("the Labs switch", () => {
  it("offers nothing while the setting is off", async () => {
    mocks.settings = {};
    await mount();
    expect(await moreOffers("Describe a diagram", el)).toBe(false);
    expect(await command("Describe a diagram")).toBe(false);
    expect(panel()).toBeNull();
  });
});

describe("describing a diagram", () => {

  it("consumes approval even if a retained Insert callback runs after a no-write receipt", async () => {
    call.mockReturnValueOnce(answer(FLOW));
    await mount();
    await describe_("How we ship");
    const commit = vi.fn(async () => "not-started" as const);
    approval.receipt = commit;
    const insert = need(approval.retained, "the original Insert handler");
    await act(async () => {
      insert();
      await Promise.resolve();
      insert();
    });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(panel()?.textContent).toContain("The diagram was not added.");

    await click(button("Close", need(panel(), "the receipt")));
    call.mockReturnValueOnce(answer(FLOW));
    await describe_("How we ship, revised");
    const fresh = need(approval.retained, "the new Insert handler");
    expect(fresh).not.toBe(insert);
    await act(() => insert());
    expect(commit).toHaveBeenCalledTimes(1);
    await act(async () => { fresh(); await Promise.resolve(); });
    expect(commit).toHaveBeenCalledTimes(2);
    expect(await shapes()).toHaveLength(0);
  });


  it("previews the exact labeled drawing before Insert and Back writes nothing", async () => {
    call.mockReturnValueOnce(answer(FLOW));
    await mount();
    await describe_("How we ship");
    const preview = need(panel()?.querySelector('figure[aria-label="Diagram preview"]'), "the visual preview");
    expect(preview.querySelector("canvas")).not.toBeNull();
    const details = need(preview.querySelector("details"), "the diagram description");
    expect(details.textContent).toContain("Start → Ready?");
    expect(details.textContent).toContain("Ready? → Ship (yes)");
    expect(await shapes()).toHaveLength(0);

    const insert = button("Insert", need(panel(), "the panel"));
    await click(button("Back", need(panel(), "the preview")));
    await click(insert);
    expect(await shapes()).toHaveLength(0);
  });


  it("retires the exact drawing when a board edit arrives before approval", async () => {
    call.mockReturnValueOnce(answer(FLOW));
    await mount();
    await describe_("How we ship");
    const insert = button("Insert", need(panel(), "the preview"));
    const board = need(await opened.get("canvas"), "the board's room");
    await act(async () => { await board.update("teammate:1", rect({ text: "Keep this edit" })); });
    await click(insert);
    expect(alertText()).toBe("The board changed. Go back to make a new preview.");
    expect(panel()?.querySelector('figure[aria-label="Diagram preview"]')).toBeNull();
    expect(board.entries().map(e => e.id)).toEqual(["teammate:1"]);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("waits for confirmations, reports a partial write without replay, and keeps the confirmed shape", async () => {
    call.mockReturnValueOnce(answer(FLOW));
    await mount();
    await describe_("How we ship");
    const board = need(await opened.get("canvas"), "the board's room");
    const original = board.batch.bind(board);
    let fail = () => {};
    const pending = new Promise<void>(resolve => { fail = resolve; });
    const sent = vi.spyOn(board, "batch").mockImplementationOnce(async (ops, opts) => {
      await original(ops.slice(0, 1), opts);
      await pending;
      throw new Error("Receipt lost");
    });
    const insert = button("Insert", need(panel(), "the preview"));
    // The same user press cannot start more work, even when the original control is still mounted.
    await act(() => { insert.click(); insert.click(); });
    expect(panel()?.textContent).toContain("Saving the diagram…");
    expect(sent).toHaveBeenCalledTimes(1);
    await act(() => fail());
    await vi.waitFor(() => expect(panel()?.textContent).toContain("Some or all shapes may be on the board."));
    expect(sent).toHaveBeenCalledTimes(1);
    expect(board.entries().filter(e => !e.pending)).toHaveLength(1);
    expect(panel()?.querySelector('figure[aria-label="Diagram preview"]')).toBeNull();
    expect([...need(panel(), "the receipt").querySelectorAll("button")].some(b => b.textContent === "Insert")).toBe(false);
  });

  it("asks the model once, with a bounded answer and no agent run, previews the answer, and writes nothing until Insert", async () => {
    call.mockReturnValueOnce(answer(fenced(FLOW)));
    await mount();
    await describe_("How we ship a release");
    expect(call).toHaveBeenCalledTimes(1);
    const [req, opts] = need(call.mock.calls[0], "the request") as [Req, Opts];
    expect(req).toMatchObject({ messages: [{ role: "user" }], maxTokens: 4000 });
    expect(req.messages).toHaveLength(1);
    expect(opts.signal.aborted).toBe(false);
    expect(action).not.toHaveBeenCalled();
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
    call.mockReturnValueOnce(answer("mindmap\n  Launch\n    Plan\n    Build"));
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

  it("shows how much has been written while the answer streams, and Cancel aborts the request", async () => {
    const wait = held("flowchart TD\n  a[Start] --> b");
    call.mockImplementationOnce(wait.stream);
    await mount();
    await describe_("Something slow");
    expect(status()).toContain("Asking the model");
    expect(need(panel(), "the panel").textContent).toContain("2 lines written so far");
    expect(wait.signal()?.aborted).toBe(false);
    await click(button("Cancel", need(panel(), "the panel")));
    expect(wait.signal()?.aborted).toBe(true);
    expect(status()).toBe("");
    expect(need(panel(), "the panel").textContent).not.toContain("written so far");
    expect(field("Describe the diagram").value).toBe("Something slow");
    await act(async () => { wait.settle("{Ready?}"); });
    await tick(40);
    expect(status()).toBe("");
    expect(() => button("Insert", need(panel(), "the panel"))).toThrow();
    expect(await shapes()).toHaveLength(0);
  });

  it("dispatches one model call on a rapid double Generate", async () => {
    const wait = held("flowchart TD\n  a[Start] --> b");
    call.mockImplementation(wait.stream);
    await mount();
    await click(need(await wand(), "the diagram button"));
    await typeInto(field("Describe the diagram"), "A synthetic diagram");
    const generate = button("Generate", need(panel(), "the dialog"));
    try {
      await act(() => { generate.click(); generate.click(); });
      expect(call).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => { wait.settle("{Ready?}"); });
      await tick(40);
    }
  });

  it("keeps unfinished diagram instructions private and sends the latest completed prompt", async () => {
    call.mockReturnValue(answer(FLOW));
    await mount();
    await click(need(await wand(), "the diagram button"));
    const input = field("Describe the diagram");
    await typeInto(input, "Older diagram request");
    const generate = button("Generate", need(panel(), "the dialog"));
    await act(() => {
      input.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      input.value = "Unfinished private prompt";
      input.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
      generate.click();
    });
    await tick(40);
    expect(call).not.toHaveBeenCalled();
    await act(() => {
      input.value = "Completed diagram request";
      input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    });
    const deliberate = button("Generate", need(panel(), "the dialog"));
    await act(() => {
      input.value = "Latest completed diagram request";
      input.dispatchEvent(new InputEvent("input", { bubbles: true }));
      deliberate.click();
    });
    expect(call).toHaveBeenCalledTimes(1);
    expect(prompts()).toEqual([expect.stringContaining(JSON.stringify("Latest completed diagram request"))]);
    expect(await shapes()).toHaveLength(0);
  });

  it("Back retires the generated preview's Insert button before repaint", async () => {
    call.mockReturnValueOnce(answer(FLOW));
    await mount();
    await describe_("How we ship");
    const d = need(panel(), "the preview");
    await act(() => { button("Back", d).click(); button("Insert", d).click(); });
    await tick(40);
    expect(await shapes()).toHaveLength(0);
    expect(field("Describe the diagram").value).toBe("How we ship");
  });

  it("asks once more with the parser's words when the answer cannot be read, and says so", async () => {
    call.mockReturnValueOnce(answer("I would draw three boxes in a row.")).mockReturnValueOnce(answer(FLOW));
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
    call.mockReturnValueOnce(answer("no diagram here")).mockReturnValueOnce(answer("Sorry, still no diagram."));
    await mount();
    await describe_("How we ship");
    expect(call).toHaveBeenCalledTimes(2);
    expect(alertText()).not.toBe("");
    expect(need(panel()?.querySelector<HTMLTextAreaElement>(".canvas-diagram-raw textarea"), "what came back").value).toContain("still no diagram");
    expect(() => button("Insert", need(panel(), "the panel"))).toThrow();
    expect(await shapes()).toHaveLength(0);

    call.mockReturnValueOnce(answer(FLOW));
    await click(button("Try again", need(panel(), "the panel")));
    expect(call).toHaveBeenCalledTimes(3);
    expect(prompts()[2]).toBe(prompts()[0]);
    expect(status()).toContain("Flowchart: adds 3 shapes");
  });

  it("disables retry after clearing the failed description, then retries the replacement", async () => {
    call.mockReturnValueOnce(answer("not a diagram")).mockReturnValueOnce(answer("still not a diagram"));
    await mount();
    await describe_("Original description");
    const retry = button("Try again", need(panel(), "the panel"));
    expect(retry.disabled).toBe(false);
    await typeInto(field("Describe the diagram"), "   ");
    expect(retry.disabled).toBe(true);
    await click(retry);
    expect(call).toHaveBeenCalledTimes(2);

    await typeInto(field("Describe the diagram"), "Replacement description");
    expect(retry.disabled).toBe(false);
    call.mockReturnValueOnce(answer(FLOW));
    await click(retry);
    expect(call).toHaveBeenCalledTimes(3);
    expect(prompts()[2]).toContain("Replacement description");
    expect(status()).toContain("Flowchart: adds 3 shapes");
  });

  it("says an answer was cut off instead of previewing half a diagram, and does not ask again", async () => {
    call.mockReturnValueOnce(answer(FLOW, "max_tokens"));
    await mount();
    await describe_("Everything we do");
    expect(call).toHaveBeenCalledTimes(1);
    expect(alertText()).toContain("cut off");
    expect(() => button("Insert", need(panel(), "the panel"))).toThrow();
    expect(await shapes()).toHaveLength(0);
  });

  it("aborts the request when the dialog is closed while waiting", async () => {
    const wait = held();
    call.mockImplementationOnce(wait.stream);
    await mount();
    await describe_("Something slow");
    expect(wait.signal()?.aborted).toBe(false);
    await key("Escape");
    expect(wait.signal()?.aborted).toBe(true);
    expect(panel()).toBeNull();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("shows a host refusal thrown before any chunk as a problem", async () => {
    call.mockImplementationOnce(() => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("model is not declared")) }) }));
    await mount();
    await describe_("How we ship");
    expect(alertText()).toContain("model is not declared");
    expect(await shapes()).toHaveLength(0);
  });

  it("turns a refused or failed call into a problem it can retry", async () => {
    call.mockReturnValueOnce(failing("denied"));
    await mount();
    await describe_("How we ship");
    expect(alertText()).toContain("denied");
    expect(button("Try again", need(panel(), "the panel"))).toBeTruthy();
    expect(await shapes()).toHaveLength(0);
  });
});

describe("refining a diagram on the board", () => {
  const propose = async () => {
    await command("Refine diagram");
    await typeInto(field("What to change"), "Make the last step more specific");
    call.mockImplementationOnce((req: Req) => answer(shown(req.messages[0]?.content ?? "").replace("Ship", "Release to QA")));
    await click(button("Refine", need(panel(), "the panel")));
  };
  const expectNoSuccess = () => expect(mocks.toast).not.toHaveBeenCalledWith(expect.stringMatching(/^Diagram updated/));

  it("keeps the exact change private until Apply, then waits for the board to confirm it", async () => {
    await seeded();
    const board = need(await opened.get("canvas"), "the board");
    await propose();
    expect(panel()?.textContent).toContain("“Ship” → “Release to QA”");
    expect(board.entries().some(e => e.value.text === "Release to QA")).toBe(false);
    const old = need(approval.retained, "original Apply");
    await click(button("Back", need(panel(), "review")));
    await act(() => old());
    expect(board.entries().some(e => e.value.text === "Release to QA")).toBe(false);
    call.mockImplementationOnce((req: Req) => answer(shown(req.messages[0]?.content ?? "").replace("Ship", "Release to QA")));
    await click(button("Refine", need(panel(), "the panel")));
    const original = board.batch.bind(board);
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    const sent = vi.spyOn(board, "batch").mockImplementationOnce(async (ops, opts) => { await held; return original(ops, opts); });
    const apply = button("Apply", need(panel(), "review"));
    await act(() => { old(); apply.click(); apply.click(); });
    expect(sent).toHaveBeenCalledTimes(1);
    expect(status()).toContain("Saving changes");
    expectNoSuccess();
    await act(() => release());
    await vi.waitFor(() => expect(panel()).toBeNull());
    expect(mocks.toast).toHaveBeenCalledWith("Diagram updated: 1 shape relabelled.");
    expect(board.entries().some(e => e.value.text === "Release to QA" && !e.pending)).toBe(true);
    expect(call).toHaveBeenCalledTimes(2);
  });

  it.each(["not-started", "unconfirmed", "lost"] as const)("never announces or replays a %s Apply, even through a retained callback", async result => {
    await seeded();
    await propose();
    const commit = vi.fn(async () => {
      if (result === "lost") throw new Error("Receipt lost");
      return result;
    });
    approval.receipt = commit;
    const apply = need(approval.retained, "Apply");
    await act(async () => { apply(); await Promise.resolve(); apply(); });
    expect(commit).toHaveBeenCalledTimes(1);
    expect(alertText()).toContain(result === "not-started" ? "not applied" : "Check the board");
    expect(panel()?.querySelector("ul")).toBeNull();
    expectNoSuccess();
    expect(call).toHaveBeenCalledTimes(1);
    expect((await boxes()).some(s => s.text === "Ship")).toBe(true);
  });

  it("names a removed step and its attached connector, and leaves both alone on Back", async () => {
    await seeded();
    await command("Refine diagram");
    await typeInto(field("What to change"), "Remove the last step");
    call.mockImplementationOnce((req: Req) => {
      const text = shown(req.messages[0]?.content ?? "");
      const last = need(/(\w+)\[\s*"?Ship/.exec(text), "the Ship node")[1];
      return answer(text.split("\n").filter(line => !line.includes(last)).join("\n"));
    });
    await click(button("Refine", need(panel(), "the panel")));
    expect(status()).toContain("1 shape removed and 1 connector removed");
    expect(panel()?.textContent).toContain("Remove “Ship”");
    expect(panel()?.textContent).toContain("Remove connector “yes”");
    await click(button("Back", need(panel(), "review")));
    expect(await shapes()).toHaveLength(5);
  });

  it("withholds success if the receipt no longer matches the labels on the board", async () => {
    await seeded();
    await propose();
    approval.receipt = async () => "confirmed";
    await click(button("Apply", need(panel(), "review")));
    expect(alertText()).toContain("Check the board");
    expectNoSuccess();
  });

  it("retires a same-name room when its identity changes while approval is pending", async () => {
    await seeded();
    await propose();
    let finish = () => {};
    approval.receipt = () => new Promise(resolve => { finish = () => resolve("confirmed"); });
    await click(button("Apply", need(panel(), "review")));
    expect(status()).toContain("Saving changes");
    scope = { ...OWN, self: { id: "usr_other", name: "Other" } };
    await act(() => { for (const fn of [...scopeHeard]) fn(scope); });
    await tick(60);
    await act(() => finish());
    expect(panel()).toBeNull();
    expectNoSuccess();
  });

  it("changes the selected diagram in place: kept shapes keep their place, one undo step", async () => {
    await seeded();
    const before = await boxes();
    expect(await command("Refine diagram")).toBe(true);
    expect(field("What to change")).toBeTruthy();
    await typeInto(field("What to change"), "Call the last step Release and add a retro after it");
    let sent = "";
    call.mockImplementationOnce((req: Req) => {
      sent = req.messages[0]?.content ?? "";
      const text = shown(sent);
      const ship = need(/(\w+)\[\s*"?Ship/.exec(text), "the Ship node")[1];
      return answer(`${text.replace("Ship", "Release")}\n  ${ship} --> retro[Retro]`);
    });
    await click(button("Refine", need(panel(), "the panel")));
    expect(sent).toContain(JSON.stringify("Call the last step Release and add a retro after it"));
    expect(panel()?.textContent).toContain("“Ship” → “Release”");
    expect(panel()?.textContent).toContain("Add “Retro”");
    expect(status()).toContain("Private preview:");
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
    call.mockImplementationOnce((req: Req) => answer(shown(req.messages[0]?.content ?? "").replace("Start", "Begin")));
    await click(button("Refine", need(panel(), "the panel")));
    expect(status()).toContain("Private preview:");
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


  it("does not apply node removal over a teammate connector added while the flowchart response was held", async () => {
    await seeded();
    await command("Refine diagram");
    await typeInto(field("What to change"), "Remove Ship");
    const run = held();
    let suggestion = "";
    call.mockImplementationOnce((req: Req, opts: Opts) => {
      const text = shown(req.messages[0]?.content ?? "");
      const ship = need(/(\w+)\[\s*"?Ship/.exec(text), "the Ship node")[1];
      suggestion = text.split("\n").filter(line => !line.includes(ship)).join("\n");
      return run.stream(req, opts);
    });
    await click(button("Refine", need(panel(), "the panel")));
    await vi.waitFor(() => expect(run.signal()).toBeTruthy());
    const live = need(await opened.get("canvas"), "the board's room");
    const ship = need(live.entries().find(e => (e.value as AnyShape).text === "Ship"), "Ship");
    const start = need(live.entries().find(e => (e.value as AnyShape).text === "Start"), "Start");
    const line = need((await lines())[0], "diagram connector");
    const peerLink = "teammate:1";
    // Simulate a teammate's change through the exact rendered room; no model or Portal is called.
    await act(async () => { await live.update(peerLink, { ...line, text: "New peer connector",
      from: { shape: start.id, side: "auto" }, to: { shape: ship.id, side: "auto" },
    } as AnyShape); });
    const ids = live.entries().map(e => e.id).sort();
    await act(() => run.settle(suggestion));
    await vi.waitFor(() => expect(button("Apply", need(panel(), "the panel"))).toBeTruthy());
    const apply = button("Apply", need(panel(), "the panel"));
    await click(apply);
    expect(live.entries().map(e => e.id).sort(), "Refine must not erase any of the teammate's work").toEqual(ids);
    expect(live.get(peerLink)?.value).toMatchObject({ text: "New peer connector" });
    expect(apply.disabled).toBe(true);
    expect(alertText()).toMatch(/connector.*changed on the board/i);
    expect(call).toHaveBeenCalledTimes(1);
    expect(action).not.toHaveBeenCalled();
  });
  it("suggests children for one selected shape and adds them under it", async () => {
    const r = await room("canvas");
    await r.batch([{ op: "set", id: "me1:1", value: rect({ text: "Launch", x: 300, y: 200, w: 120, h: 60 }) }]);
    await tick(20);
    r.close();
    await mount();
    await key("a", { ctrlKey: true });
    call.mockReturnValueOnce(answer("mindmap\n  Launch\n    Pricing\n    Press\n    Docs"));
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

describe("refining a mind map on the board", () => {
  const MAP = "mindmap\n  Launch\n    Pricing\n    Press";
  /** A mind map made and inserted, left selected. */
  const seededMap = async () => {
    call.mockReturnValueOnce(answer(MAP));
    await mount();
    await describe_("Our launch");
    await click(button("Insert", need(panel(), "the panel")));
    call.mockClear();
  };

  it("sends it as a mind map and puts the answer back as one: marked boxes, connected, the root where it was, one undo step", async () => {
    await seededMap();
    const before = await boxes();
    expect(before.every((s) => s.mind)).toBe(true);
    const root = need(before.find((s) => s.text === "Launch"), "the root");
    expect(await command("Refine diagram")).toBe(true);
    await typeInto(field("What to change"), "Add a Docs branch and ideas under Press");
    let sent = "";
    call.mockImplementationOnce((req: Req) => {
      sent = req.messages[0]?.content ?? "";
      return answer("mindmap\n  Launch\n    Pricing\n    Press\n      Embargo\n    Docs");
    });
    await click(button("Refine", need(panel(), "the panel")));
    expect(shown(sent).startsWith("mindmap\n")).toBe(true);
    expect(sent).toContain("Mind map syntax");
    expect(sent).not.toContain("Flowchart syntax");
    expect(status()).toContain("Private preview:");
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Launch", "Press", "Pricing"]);

    await click(button("Apply", need(panel(), "the panel")));
    expect(panel()).toBeNull();
    const now = await boxes(), all = await lines();
    expect(now.map((s) => s.text).sort()).toEqual(["Docs", "Embargo", "Launch", "Press", "Pricing"]);
    expect(now.every((s) => s.mind)).toBe(true);
    expect(all).toHaveLength(4);
    expect(need(now.find((s) => s.text === "Launch"), "the root")).toMatchObject({ x: root.x, y: root.y });
    await key("z", { ctrlKey: true });
    await tick(40);
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Launch", "Press", "Pricing"]);
    expect(await lines()).toHaveLength(2);
  });

  it("refuses a flowchart for an answer after asking once more, and changes nothing", async () => {
    await seededMap();
    await command("Refine diagram");
    await typeInto(field("What to change"), "Add a step");
    call.mockReturnValueOnce(answer(FLOW)).mockReturnValueOnce(answer(FLOW));
    await click(button("Refine", need(panel(), "the panel")));
    expect(call).toHaveBeenCalledTimes(2);
    expect(prompts()[1]).toMatch(/This is a flowchart, and a mind map/);
    expect(alertText()).toMatch(/mind map \(first line "mindmap"\) was asked for/);
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Launch", "Press", "Pricing"]);
  });

  it("suggests children for a mind-map node as marked, connected children", async () => {
    const r = await room("canvas");
    await r.batch([{ op: "set", id: "me1:1", value: rect({ text: "Launch", x: 300, y: 200, w: 120, h: 60, mind: {} }) }]);
    await tick(20);
    r.close();
    await mount();
    await key("a", { ctrlKey: true });
    call.mockReturnValueOnce(answer("mindmap\n  Launch\n    Pricing\n    Press\n    Docs"));
    expect(await command("Suggest children")).toBe(true);
    await tick(40);
    await click(button("Apply", need(panel(), "the panel")));
    const now = await boxes(), root = need(now.find((s) => s.text === "Launch"), "the node");
    expect(now.map((s) => s.text).sort()).toEqual(["Docs", "Launch", "Press", "Pricing"]);
    expect(now.every((s) => s.mind)).toBe(true);
    expect(root).toMatchObject({ x: 300, y: 200 });
    const entries = (await room("canvas")).entries();
    const rootId = need(entries.find((e) => (e.value as unknown as Shape).text === "Launch"), "the node").id;
    const ls = await lines();
    expect(ls).toHaveLength(3);
    for (const l of ls) expect(l.from).toMatchObject({ shape: rootId });
  });
});

describe("refining one branch of a mind map", () => {
  const MAP = "mindmap\n  Launch\n    Pricing\n      Tiers\n    Press\n    Docs";
  const NOTE = {
    map: /^Sent as a mind map: the whole map is refined/,
    branch: /^Sent as a mind map: only this branch is sent and refined/,
    flowchart: /^Sent as a flowchart: new shapes are ordinary boxes/,
    severalMap: /^Sent as a mind map: you picked several branches, and their nearest common parent is the map's centre “Launch”, so the whole map is sent and refined, including branches you did not pick\.$/,
    severalBranch: /^Sent as a mind map: you picked several branches, so everything under their nearest common parent “Pricing” is sent and refined, including branches you did not pick\. The rest of the map stays as it is\.$/,
  };
  const seededMap = async (map = MAP) => {
    call.mockReturnValueOnce(answer(map));
    await mount();
    await describe_("Our launch");
    await click(button("Insert", need(panel(), "the panel")));
    call.mockClear();
  };
  const canvas = () => need(el.querySelector("canvas"), "the canvas");
  /** Selects one node by clicking it: the view starts at world (-40, -40) at zoom 1, so a client point is the world point + 40. */
  const pick = async (text: string) => {
    const s = need((await boxes()).find((b) => b.text === text), `the "${text}" node`);
    await key("Escape");
    for (const type of ["pointerdown", "pointerup"]) {
      await act(async () => { canvas().dispatchEvent(new PointerEvent(type, { clientX: s.x + s.w / 2 + 40, clientY: s.y + s.h / 2 + 40, bubbles: true, button: 0, pointerId: 1 })); });
    }
    await tick(20);
  };
  /** Adds one more node to the selection, as a shift-click does. */
  const pickAlso = async (text: string) => {
    const s = need((await boxes()).find((b) => b.text === text), `the "${text}" node`);
    await act(async () => { for (const type of ["pointerdown", "pointerup"]) canvas().dispatchEvent(new PointerEvent(type, { clientX: s.x + s.w / 2 + 40, clientY: s.y + s.h / 2 + 40, bubbles: true, button: 0, pointerId: 1, shiftKey: true })); });
    await tick(20);
  };
  const note = () => panel()?.querySelector(".canvas-diagram-path")?.textContent ?? "";
  const cancel = async () => { await click(button("Cancel", need(panel(), "the panel"))); expect(panel()).toBeNull(); };

  it("says before sending that the whole mind map goes as a mind map", async () => {
    await seededMap();
    expect(await command("Refine diagram")).toBe(true);
    expect(note()).toMatch(NOTE.map);
    // The root with only some of the map is the whole map too.
    await cancel();
    await pick("Launch");
    await command("Refine diagram");
    expect(note()).toMatch(NOTE.map);
  });

  it("says that one branch goes as a mind map, and that the rest of the map stays", async () => {
    await seededMap();
    await pick("Pricing");
    expect(await command("Refine diagram")).toBe(true);
    expect(note()).toMatch(NOTE.branch);
    expect(panel()?.textContent).toContain("Changes 2 shapes in place");
  });

  it("says that a selection that is not one mind map, or one branch, goes as a flowchart", async () => {
    await seededMap();
    await pick("Pricing");
    await pickAlso("Press");
    expect(await command("Refine diagram")).toBe(true);
    expect(note()).toMatch(NOTE.severalMap);
    await cancel();

    // A node with a shape that is not part of the map.
    call.mockReturnValueOnce(answer(FLOW));
    await describe_("How we ship");
    await click(button("Insert", need(panel(), "the panel")));
    await key("a", { ctrlKey: true });
    expect(await command("Refine diagram")).toBe(true);
    expect(note()).toMatch(NOTE.flowchart);
  });

  const WIDE = "mindmap\n  Launch\n    Pricing\n      Tiers\n      Discounts\n    Press\n    Docs";

  it("says that several branches go as the branch above them, naming it, and that unpicked branches under it are sent too", async () => {
    await seededMap(WIDE);
    await pick("Tiers");
    await pickAlso("Discounts");
    expect(await command("Refine diagram")).toBe(true);
    expect(note()).toMatch(NOTE.severalBranch);
    await cancel();
    // A node and one in another branch have the map's centre above them: the whole map.
    await pick("Tiers");
    await pickAlso("Docs");
    expect(await command("Refine diagram")).toBe(true);
    expect(note()).toMatch(NOTE.severalMap);
  });

  it("sends the branch above several picked ones as a mind map and writes the answer as one undo step, the rest of the map as it was", async () => {
    await seededMap(WIDE);
    const before = await boxes(), lineCount = (await lines()).length;
    await pick("Tiers");
    await pickAlso("Discounts");
    expect(await command("Refine diagram")).toBe(true);
    await typeInto(field("What to change"), "Add a Gold tier");
    let sent = "";
    call.mockImplementationOnce((req: Req) => {
      sent = req.messages[0]?.content ?? "";
      return answer("mindmap\n  Pricing\n    Tiers\n      Gold\n    Discounts");
    });
    await click(button("Refine", need(panel(), "the panel")));
    expect(shown(sent)).toBe("mindmap\n  Pricing\n    Tiers\n    Discounts");
    for (const other of ["Launch", "Press", "Docs"]) expect(sent).not.toContain(other);
    await click(button("Apply", need(panel(), "the panel")));
    const now = await boxes();
    expect(now.map((s) => s.text).sort()).toEqual(["Discounts", "Docs", "Gold", "Launch", "Press", "Pricing", "Tiers"]);
    expect(now.every((s) => s.mind)).toBe(true);
    expect(await lines()).toHaveLength(lineCount + 1);
    for (const text of ["Launch", "Press", "Docs"]) {
      const was = need(before.find((s) => s.text === text), text), is = need(now.find((s) => s.text === text), text);
      expect({ ...is, x: 0, y: 0 }).toEqual({ ...was, x: 0, y: 0 });
    }
    await key("z", { ctrlKey: true });
    await tick(40);
    expect(await boxes()).toEqual(before);
    expect(await lines()).toHaveLength(lineCount);
  });

  it("sends only the branch as a mind map, shows what applying does, and writes it as one undo step", async () => {
    await seededMap();
    const before = await boxes(), lineCount = (await lines()).length;
    await pick("Pricing");
    expect(await command("Refine diagram")).toBe(true);
    await typeInto(field("What to change"), "Add a Gold tier and a Trials idea");
    let sent = "";
    call.mockImplementationOnce((req: Req) => {
      sent = req.messages[0]?.content ?? "";
      return answer("mindmap\n  Pricing\n    Tiers\n      Gold\n    Trials");
    });
    await click(button("Refine", need(panel(), "the panel")));
    expect(shown(sent)).toBe("mindmap\n  Pricing\n    Tiers");
    expect(sent).toContain("Mind map syntax");
    for (const other of ["Launch", "Press", "Docs"]) expect(sent).not.toContain(other);
    expect(status()).toContain("Private preview:");
    expect((await boxes()).map((s) => s.text).sort()).toEqual(["Docs", "Launch", "Press", "Pricing", "Tiers"]);

    await click(button("Apply", need(panel(), "the panel")));
    expect(panel()).toBeNull();
    const now = await boxes();
    expect(now.map((s) => s.text).sort()).toEqual(["Docs", "Gold", "Launch", "Press", "Pricing", "Tiers", "Trials"]);
    expect(now.every((s) => s.mind)).toBe(true);
    expect(await lines()).toHaveLength(lineCount + 2);
    // What was not asked about is as it was.
    for (const text of ["Launch", "Press", "Docs"]) {
      const was = need(before.find((s) => s.text === text), text), is = need(now.find((s) => s.text === text), text);
      expect({ ...is, x: 0, y: 0 }).toEqual({ ...was, x: 0, y: 0 });
    }
    await key("z", { ctrlKey: true });
    await tick(40);
    expect(await boxes()).toEqual(before);
    expect(await lines()).toHaveLength(lineCount);
  });

  it("refuses a flowchart answer for a branch after asking once more, and changes nothing", async () => {
    await seededMap();
    const before = await boxes();
    await pick("Pricing");
    await command("Refine diagram");
    await typeInto(field("What to change"), "Add a step");
    call.mockReturnValueOnce(answer(FLOW)).mockReturnValueOnce(answer(FLOW));
    await click(button("Refine", need(panel(), "the panel")));
    expect(call).toHaveBeenCalledTimes(2);
    expect(alertText()).toMatch(/mind map \(first line "mindmap"\) was asked for/);
    expect(await boxes()).toEqual(before);
  });
});

describe("on a board the person can only view", () => {
  it("offers no way to ask, and never calls the agent", async () => {
    scope = VIEWER;
    await mount();
    expect(await moreOffers("Describe a diagram", el)).toBe(false);
    expect(await command("Describe a diagram")).toBe(false);
    expect(await command("Refine diagram")).toBe(false);
    expect(panel()).toBeNull();
    expect(call).not.toHaveBeenCalled();
  });
});

describe("the first press after the switch is turned on", () => {
  /** The host's `settings` event: the person changed a setting in Settings. */
  const setting = async (value: Record<string, unknown>) => {
    mocks.settings = value;
    await act(async () => { for (const fn of mocks.listeners.get("settings") ?? []) fn(value); });
  };
  /** Presses the button in the very render that shows it, as a person (or a probe) acting at once would. */
  const pressAtOnce = async () => {
    let b: HTMLButtonElement | null = null;
    for (let i = 0; i < 200 && !b; i++) { await act(async () => { await Promise.resolve(); }); b = await wand(); }
    await act(async () => { need(b, "the toolbar's diagram button").click(); });
  };

  it("opens the dialog when the button appears", async () => {
    mocks.settings = {};
    await mount();
    expect(await moreOffers("Describe a diagram", el)).toBe(false);
    await setting({ labsDiagram: true });
    await pressAtOnce();
    await tick(40);
    expect(panel()).not.toBeNull();
  });

  /** The host settling who the person is: the board is opened again, as it is shortly after the app starts. */
  const settles = async () => {
    scope = { ...OWN, self: { id: "usr_me", name: "Me" } };
    await act(async () => { for (const fn of [...scopeHeard]) fn(scope); });
  };

  it("keeps a generated diagram off a different board when the workspace changes", async () => {
    call.mockReturnValueOnce(answer(FLOW));
    await mount();
    await describe_("How we ship");
    expect(call).toHaveBeenCalledTimes(1);
    expect(button("Insert", need(panel(), "the preview")).disabled).toBe(false);
    scope = personalCollabScope("local:ws_other", { workspace: "Other space" });
    await act(() => { for (const fn of [...scopeHeard]) fn(scope); });
    await tick(60);
    const d = need(panel(), "the preview");
    expect(d.textContent).toContain("This diagram belongs to another board.");
    expect(button("Insert", d).disabled).toBe(true);
    await click(button("Insert", d));
    expect(await shapes()).toHaveLength(0);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("stays open when the board is opened again as the host settles who the person is", async () => {
    await mount();
    await pressAtOnce();
    expect(panel()).not.toBeNull();
    await settles();
    await tick(60);
    expect(panel()).not.toBeNull();
  });

  it("waits, visibly, while the board is opened again, and goes on when it is open", async () => {
    call.mockReturnValueOnce(answer(FLOW));
    await mount();
    await pressAtOnce();
    await typeInto(field("Describe the diagram"), "How we ship");
    let open: () => void = () => {};
    reopening = new Promise<void>((r) => { open = r; });
    await settles();
    await tick(40);
    const generate = button("Generate", need(panel(), "the dialog"));
    expect(generate.disabled).toBe(true);
    expect(generate.title).toMatch(/opening again/);
    expect(need(panel(), "the dialog").querySelector(`#${generate.getAttribute("aria-describedby")}`)?.textContent).toMatch(/opening again/);
    expect(call).not.toHaveBeenCalled();
    open();
    await tick(60);
    expect(button("Generate", need(panel(), "the dialog")).disabled).toBe(false);
    await click(button("Generate", need(panel(), "the dialog")));
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("closes when the person turns out not to be allowed to edit the board", async () => {
    await mount();
    await pressAtOnce();
    scope = VIEWER;
    await act(async () => { for (const fn of [...scopeHeard]) fn(scope); });
    await tick(60);
    expect(panel()).toBeNull();
    expect(await moreOffers("Describe a diagram", el)).toBe(false);
  });

  it("does not offer the commands while the board is opening, instead of choosing them and doing nothing", async () => {
    await mount();
    reopening = new Promise<void>(() => {});
    await settles();
    await tick(40);
    expect(await command("Describe a diagram")).toBe(false);
    expect(panel()).toBeNull();
  });
});

describe("the model capability", () => {
  const ask = async () => { await mount(); await describe_("How we ship"); };

  it("granted: the answer is read and offered for Insert", async () => {
    call.mockReturnValueOnce(answer(FLOW));
    await ask();
    expect(button("Insert", need(panel(), "the dialog")).disabled).toBe(false);
  });

  it("declined: says the Canvas has not been allowed to use the model, and the dialog can be tried again or closed", async () => {
    call.mockImplementation(() => ({ [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(new Error("The Canvas has not been allowed to use the model.")) }) }));
    await ask();
    expect(alertText()).toBe("The model could not be asked: The Canvas has not been allowed to use the model.");
    expect(button("Try again", need(panel(), "the dialog")).disabled).toBe(false);
    await click(button("Back", need(panel(), "the dialog")));
    expect(field("Describe the diagram").value).toBe("How we ship");
  });

  it("pending review: the host answers without a completion, so the dialog says the model gave no answer and offers Try again", async () => {
    call.mockImplementation(() => (async function* () { yield { status: "pending" }; })());
    await ask();
    expect(alertText()).toMatch(/The model gave no answer/);
    call.mockReturnValueOnce(answer(FLOW));
    await click(button("Try again", need(panel(), "the dialog")));
    expect(button("Insert", need(panel(), "the dialog")).disabled).toBe(false);
  });
});
