// @vitest-environment happy-dom
// One note of this device open in two places at once: another window, or the Agent adding a line while the person types. The view
// runs against the real worker on a storage in memory, and the other writer is a second caller of the same worker.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import worker from "../src/worker";
import { fakeCtx } from "./fake-ctx";

const at = vi.hoisted(() => ({ ctx: undefined as unknown, noteId: "", mode: undefined as string | undefined, saves: 0, gate: undefined as Promise<void> | undefined, fail: undefined as number | undefined, lose: false, listeners: new Map<string, Set<(v: unknown) => void>>() }));
const lost = () => Object.assign(new Error("Can't reach Mini"), { code: "network_error" });
const ctx = () => at.ctx as ReturnType<typeof fakeCtx>["ctx"];
vi.mock("@mini/sdk", async (actual) => ({
  ...(await actual<object>()),
  mini: {
    context: { workspace: "local:ws_1" }, settings: {}, view: { get params() { return { noteId: at.noteId, ...(at.mode ? { mode: at.mode } : {}) }; }, slot: "full-page" },
    on: (name: string, cb: (v: unknown) => void) => { const all = at.listeners.get(name) ?? new Set(); at.listeners.set(name, all); all.add(cb); return () => { all.delete(cb); }; },
    handle: () => () => {}, sidebar: { on: () => () => {} },
    ui: { setTitle: vi.fn(), toast: vi.fn(), openView: vi.fn() },
    typed: () => ({ call: async (action: keyof typeof worker, input: unknown) => {
      if (action === "notes.update.v1") {
        at.saves++; await at.gate;
        if (at.fail !== undefined && at.fail-- <= 0) throw lost();
      }
      const out = structuredClone(await (worker[action] as (i: unknown, c: unknown) => unknown)(input, ctx()));
      if (action === "notes.update.v1" && at.lose) throw lost();
      return out;
    } }),
    kv: { get: async () => null, set: async () => {} },
  },
}));
if (!globalThis.ResizeObserver) globalThis.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof ResizeObserver;
import { mini } from "@mini/sdk";
import { App } from "../src/App";
import { applyEdit } from "../src/insert/textEdit";

let root: HTMLElement;
const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const editor = () => root.querySelector("textarea") as HTMLTextAreaElement;
const type = (text: string) => act(async () => { const ta = editor(); ta.value = text; ta.dispatchEvent(new Event("input", { bubbles: true })); });
const stored = async () => (await worker["notes.get.v1"]({ id: at.noteId }, ctx())).note;
/** The other window saves: the same action, on what it read. */
const otherWindow = async (change: (text: string) => string) => { await vi.advanceTimersByTimeAsync(5); await worker["notes.update.v1"]({ id: at.noteId, text: change((await stored()).text) }, ctx()); };

beforeEach(async () => {
  vi.useFakeTimers();
  at.ctx = fakeCtx().ctx; at.saves = 0; at.mode = undefined; at.gate = undefined; at.fail = undefined; at.lose = false; at.listeners.clear();
  at.noteId = (await worker["notes.create.v1"]({ text: "Trip\n- tickets\n- hotel\n" }, ctx())).id;
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, root); });
  await pass(50);
  expect(editor().value).toBe("Trip\n- tickets\n- hotel\n");
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.clearAllMocks(); vi.useRealTimers(); });

it("keeps what another window saved while words here were waiting to be saved", async () => {
  await type("Trip to Rome\n- tickets\n- hotel\n");
  await otherWindow((t) => `${t}- insurance\n`);
  await pass(2_000);
  expect((await stored()).text).toBe("Trip to Rome\n- tickets\n- hotel\n- insurance\n");
  expect(editor().value).toBe("Trip to Rome\n- tickets\n- hotel\n- insurance\n");
  expect(root.textContent).toContain("Saved");
});

it("keeps what is typed while a save is on its way, too", async () => {
  await type("Trip to Rome\n- tickets\n- hotel\n");
  let open = () => {};
  at.gate = new Promise((r) => { open = r; });
  await pass(800);
  await otherWindow((t) => `${t}- insurance\n`);
  await type("Trip to Rome\n- tickets booked\n- hotel\n");
  await act(async () => { open(); await vi.advanceTimersByTimeAsync(2_000); });
  expect((await stored()).text).toBe("Trip to Rome\n- tickets booked\n- hotel\n- insurance\n");
  expect(editor().value).toBe("Trip to Rome\n- tickets booked\n- hotel\n- insurance\n");
});

it("keeps the other version in History when both changed the same words", async () => {
  await type("Trip to Rome\n- tickets\n- hotel\n");
  await otherWindow((t) => t.replace("Trip", "Trip to Lisbon"));
  await pass(2_000);
  expect((await stored()).text).toBe("Trip to Rome\n- tickets\n- hotel\n");
  const { revisions } = await worker["notes.revisions.list.v1"]({ id: at.noteId }, ctx());
  expect(revisions.map((r) => r.text)).toContain("Trip to Lisbon\n- tickets\n- hotel\n");
  expect(vi.mocked(mini.ui.toast).mock.calls.flat().join(" ")).toContain("History");
});

it("saves as before when only a pin changed elsewhere, and asks nothing extra of a note nobody else touched", async () => {
  await type("Trip\n- tickets\n- hotel\n- food\n");
  await pass(2_000);
  expect(at.saves).toBe(1);
  await worker["notes.update.v1"]({ id: at.noteId, pinned: true }, ctx());
  await type("Trip\n- tickets\n- hotel\n- food\n- maps\n");
  await pass(2_000);
  expect(await stored()).toMatchObject({ text: "Trip\n- tickets\n- hotel\n- food\n- maps\n", pinned: true });
  expect(root.textContent).toContain("Saved");
});

it("keeps the newest words when the save after laying both together fails", async () => {
  await type("Trip to Rome\n- tickets\n- hotel\n");
  let open = () => {};
  at.gate = new Promise((r) => { open = r; });
  await pass(800);
  await otherWindow((t) => `${t}- insurance\n`);
  await type("Trip to Rome\n- tickets booked\n- hotel\n");
  at.fail = 1; // the first save is refused as changed since; the one after it does not arrive
  await act(async () => { open(); await vi.advanceTimersByTimeAsync(2_000); });
  expect(root.textContent).toContain("Not saved");
  expect(editor().value).toBe("Trip to Rome\n- tickets booked\n- hotel\n- insurance\n");
  at.fail = undefined;
  await act(async () => { window.dispatchEvent(new Event("pagehide")); await vi.advanceTimersByTimeAsync(100); });
  expect((await stored()).text).toBe("Trip to Rome\n- tickets booked\n- hotel\n- insurance\n");
});

it("does not say a word twice when the answer to a save was lost and typing went on", async () => {
  await type("Trip\n- tickets\n- hotel booked\n");
  at.lose = true;
  await pass(800);
  expect(root.textContent).toContain("Not saved");
  at.lose = false;
  await type("Trip\n- tickets\n- hotel booked in May\n");
  await pass(2_000);
  expect((await stored()).text).toBe("Trip\n- tickets\n- hotel booked in May\n");
});

it("keeps a line the Agent added while a line was being typed, with nothing left unsaved", async () => {
  await type("Trip\n- tickets\n- hotel\n- sun cream\n");
  await vi.advanceTimersByTimeAsync(5);
  await worker["notes.append.v1"]({ id: at.noteId, text: "Flight is at 9:40" } as never, { ...ctx(), actor: { kind: "agent" } } as never);
  await pass(2_000);
  expect((await stored()).text).toContain("- sun cream");
  expect((await stored()).text).toContain("Flight is at 9:40");
  expect(editor().value).toBe((await stored()).text);
});

const press = (key: string, more: object = {}) => act(async () => { editor().dispatchEvent(Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), { key, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, ...more })); });

it("takes back what was typed, and only that, after the Agent wrote in the note", async () => {
  await type("Trip\n- tickets\n- hotel\n- sun cream\n");
  await pass(2_000);
  await vi.advanceTimersByTimeAsync(5);
  await worker["notes.append.v1"]({ id: at.noteId, text: "Flight is at 9:40" } as never, { ...ctx(), actor: { kind: "agent" } } as never);
  await type("Trip\n- tickets\n- hotel\n- sun cream\n- hats\n");
  await pass(2_000);
  expect((await stored()).text).toContain("- hats\n\nFlight is at 9:40");
  await press("z");
  expect(editor().value).toBe("Trip\n- tickets\n- hotel\n- sun cream\n\nFlight is at 9:40");
  await press("z");
  expect(editor().value).toBe("Trip\n- tickets\n- hotel\n\nFlight is at 9:40");
  await press("Z", { shiftKey: true });
  await pass(2_000);
  expect((await stored()).text).toBe("Trip\n- tickets\n- hotel\n- sun cream\n\nFlight is at 9:40");
});

it("keeps a line the Agent added a moment before a to-do was ticked in the preview, and Undo takes the tick back alone", async () => {
  await act(async () => { render(null, root); });
  at.noteId = (await worker["notes.create.v1"]({ text: "Trip\n- [ ] tickets\n- hotel" }, ctx())).id;
  at.mode = "split";
  await act(async () => { render(<App />, root); });
  await pass(50);
  await worker["notes.append.v1"]({ id: at.noteId, text: "Flight is at 9:40" } as never, { ...ctx(), actor: { kind: "agent" } } as never);
  await act(async () => { root.querySelector<HTMLInputElement>(".preview input[type=checkbox]")?.click(); });
  await pass(2_000);
  expect((await stored()).text).toBe("Trip\n- [x] tickets\n- hotel\n\nFlight is at 9:40");
  await press("z");
  expect(editor().value).toBe("Trip\n- [ ] tickets\n- hotel\n\nFlight is at 9:40");
});

it("puts a long text in at once, not line by line through the browser, and Undo takes it out", async () => {
  const seen: number[] = [], own = Object.getOwnPropertyDescriptor(document, "execCommand");
  Object.defineProperty(document, "execCommand", { configurable: true, value: (_: string, __: boolean, text: string) => { seen.push(text.length); return false; } });
  try {
    const put = (insert: string) => act(async () => { applyEdit(editor(), { from: 5, to: 5, insert, selFrom: 5, selTo: 5 }); });
    await put("short\n");
    expect(seen).toEqual([6]);
    await put("a line\n".repeat(3_000));
    expect(seen).toEqual([6]);
    expect(editor().value).toHaveLength("Trip\n- tickets\n- hotel\n".length + 6 + 21_000);
    await press("z");
    expect(editor().value).toBe("Trip\nshort\n- tickets\n- hotel\n");
  } finally { if (own) Object.defineProperty(document, "execCommand", own); else Reflect.deleteProperty(document, "execCommand"); }
});

it("leaves the text box its own undo while nothing but typing went into it", async () => {
  await type("Trip\n- tickets\n- hotel\n- food\n");
  await pass(2_000);
  let taken = false;
  const seen = (e: Event) => { taken = e.defaultPrevented; };
  document.addEventListener("keydown", seen);
  await press("z");
  document.removeEventListener("keydown", seen);
  expect([taken, editor().value]).toEqual([false, "Trip\n- tickets\n- hotel\n- food\n"]);
});

it("keeps both when the note came with Windows line ends, which the text box does not have", async () => {
  await act(async () => { render(null, root); });
  at.noteId = (await worker["notes.create.v1"]({ text: "Trip\r\n- tickets\r\n- hotel\r\n" }, ctx())).id;
  await act(async () => { render(<App />, root); });
  await pass(50);
  await type("Trip to Rome\n- tickets\n- hotel\n");
  await vi.advanceTimersByTimeAsync(5);
  await worker["notes.append.v1"]({ id: at.noteId, text: "Flight is at 9:40" } as never, { ...ctx(), actor: { kind: "agent" } } as never);
  await pass(2_000);
  const now = (await stored()).text;
  expect(now).toBe("Trip to Rome\n- tickets\n- hotel\n\nFlight is at 9:40");
  expect(editor().value).toBe(now);
  expect(mini.ui.toast).not.toHaveBeenCalled();
});

it("saves what was typed last when Mini quits or a new version of Notes comes in, without waiting for a pause in the typing", async () => {
  await type("Trip\n- tickets\n- hotel\n- the last words\n");
  await act(async () => { for (const tell of [...(at.listeners.get("lifecycle") ?? [])]) tell({ state: "discarding" }); await vi.advanceTimersByTimeAsync(20); });
  expect((await stored()).text).toBe("Trip\n- tickets\n- hotel\n- the last words\n");
});

it("saves a word that is still being put together, and all before it, when Mini quits or the page goes", async () => {
  for (const go of [() => { for (const tell of [...(at.listeners.get("lifecycle") ?? [])]) tell({ state: "discarding" }); }, () => { window.dispatchEvent(new Event("pagehide")); }]) {
    const before = (await stored()).text;
    await act(async () => { editor().dispatchEvent(new Event("compositionstart", { bubbles: true })); });
    await type(`${before}- \u65c5\u884c \u307b\u3066\u308b\n`);
    await pass(3_000);
    expect((await stored()).text).toBe(before); // not under the person's hands
    await act(async () => { go(); await vi.advanceTimersByTimeAsync(20); });
    expect((await stored()).text).toBe(`${before}- \u65c5\u884c \u307b\u3066\u308b\n`);
    await act(async () => { editor().dispatchEvent(new Event("compositionend", { bubbles: true })); });
    await pass(2_000);
  }
});
