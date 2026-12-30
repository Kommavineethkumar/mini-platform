// @vitest-environment happy-dom
// The open note is moved to Trash or deleted for good somewhere else (another window, the Agent) while words here are not saved
// yet. Those words must have somewhere to go: the view runs against the real worker on a storage in memory.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { asHost, fakeCtx } from "./fake-ctx";

const at = vi.hoisted(() => ({ ctx: undefined as unknown, noteId: "", saves: 0, gate: undefined as Promise<void> | undefined, fail: undefined as number | undefined, lose: false, listeners: new Map<string, Set<(v: unknown) => void>>() }));
const lost = () => Object.assign(new Error("Can't reach Mini"), { code: "network_error" });
const ctx = () => at.ctx as ReturnType<typeof fakeCtx>["ctx"];
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<object>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return { noteId: at.noteId }; }, slot: "full-page" },
    on: (name: string, cb: (v: unknown) => void) => { const all = at.listeners.get(name) ?? new Set(); at.listeners.set(name, all); all.add(cb); return () => { all.delete(cb); }; },
    handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    typed: () => ({ call: async (action: keyof typeof worker, input: unknown) => {
      if (action === "notes.update.v1") {
        at.saves++; await at.gate;
        if (at.fail !== undefined && at.fail-- <= 0) throw lost();
      }
      const out = structuredClone(await asHost(() => (worker[action] as (i: unknown, c: unknown) => unknown)(input, ctx())));
      if (action === "notes.update.v1" && at.lose) throw lost();
      return out;
    } }),
    kv: { get: async () => null, set: async () => {} },
  },
}));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { mini } from "@mini/sdk";
import { App } from "../src/App";

let root: HTMLElement;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const editor = () => root.querySelector("textarea") as HTMLTextAreaElement;
const type = (text: string) => act(async () => { const ta = editor(); ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); });
const stored = async () => (await worker["notes.get.v1"]({ id: at.noteId }, ctx())).note;
/** The other window saves: the same action, on what it read. */
const otherWindow = async (change: (text: string) => string) => { await vi.advanceTimersByTimeAsync(5); await worker["notes.update.v1"]({ id: at.noteId, text: change((await stored()).text) }, ctx()); };

beforeEach(async () => {
  vi.useFakeTimers();
  at.ctx = fakeCtx().ctx; at.saves = 0; at.gate = undefined; at.fail = undefined; at.lose = false; at.listeners.clear();
  at.noteId = (await worker["notes.create.v1"]({ text: "Trip\n- tickets\n- hotel\n" }, ctx())).id;
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, root); });
  await pass(50);
  expect(editor().value).toBe("Trip\n- tickets\n- hotel\n");
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); vi.useRealTimers(); });

const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name) as HTMLButtonElement;
const press = (name: string) => act(async () => { expect(button(name), name).toBeTruthy(); button(name).click(); await vi.advanceTimersByTimeAsync(100); });
const texts = async () => (await worker["notes.list.v1"]({}, ctx())).notes.map((n) => n.text);

for (const [how, permanent] of [["moved to Trash", false], ["deleted for good", true]] as const) {
  it(`the note was ${how}: the words not saved yet can be kept as a new note`, async () => {
    await type("Trip to Rome\n- tickets\n- hotel\n");
    await worker["notes.delete.v1"]({ id: at.noteId, permanent }, ctx());
    await pass(2_000);
    expect(root.querySelector(".conflict")?.textContent).toContain(how);
    expect(editor().value).toBe("Trip to Rome\n- tickets\n- hotel\n");
    await press("Keep mine");
    await pass(2_000);
    expect(await texts()).toEqual(["Trip to Rome\n- tickets\n- hotel\n"]);
    expect(root.querySelector(".conflict")).toBeNull();
    // Writing goes on in it.
    await type("Trip to Rome\n- tickets\n- hotel\n- maps\n");
    await pass(2_000);
    expect(await texts()).toEqual(["Trip to Rome\n- tickets\n- hotel\n- maps\n"]);
  });

  it(`the note was ${how}: letting the words go leaves nothing behind that stops the next note`, async () => {
    await type("Trip to Rome\n- tickets\n- hotel\n");
    await worker["notes.delete.v1"]({ id: at.noteId, permanent }, ctx());
    await pass(2_000);
    await press("Accept deletion");
    expect(await texts()).toEqual([]);
    expect(root.querySelector("textarea")).toBeNull();
    const other = (await worker["notes.create.v1"]({ text: "Next trip" }, ctx())).id;
    await act(async () => { for (const tell of [...(at.listeners.get("command") ?? [])]) tell({ name: "view.params", args: { noteId: other } }); await vi.advanceTimersByTimeAsync(500); });
    expect(editor().value).toBe("Next trip");
  });
}
