// @vitest-environment happy-dom
// What a chat keeps of its summarized messages can be read, put right, taken out and added to in the inspector, and what
// the person wrote comes through the next summary.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compactConversation, keptLines, summaryMessage } from "../src/core/compact";
import type { Conversation, ModelMessage } from "../src/core/types";
import { Controller } from "../src/ui/controller";
import { KeptLines } from "../src/ui/KeptLines";
import { FakePlatform, done, text } from "./fake";

function mini() {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", name: "Fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap !== "storage.kv" || op !== "compareExchange") return { actions: [] };
      if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(arg.expected.present ? arg.expected.value : undefined)) return { swapped: false };
      if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
      return { swapped: true };
    },
    actions: { list: async () => [] }, activity: { list: async () => [] }, ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;
const head = (lines: string[]): ModelMessage => ({ role: "user", content: [{ type: "text", text: summaryMessage(lines.map((l) => `- ${l}`).join("\n")) }, { type: "text", text: "Go on" }] });
const chat = (lines: string[]): Conversation => ({ id: "c1", title: "Trip", createdAt: 1, updatedAt: 1, items: [], history: [head(lines), { role: "assistant", content: "Done." }] });

let root: HTMLElement, c: Controller;
beforeEach(async () => { root = document.createElement("div"); document.body.append(root); c = new Controller(mini() as never, init); await c.load(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); c.dispose(); });

const draw = async (locked = false) => { await act(() => render(<KeptLines c={c} conv={c.state.conv!} locked={locked} />, root)); };
const open = async (lines: string[]) => { await c.store.saveConversation(chat(lines)); c.set({ conv: (await c.store.getConversation("c1"))! }); await draw(); };
const press = async (label: string) => { await act(async () => { root.querySelector<HTMLElement>(`[aria-label="${label}"]`)!.click(); await new Promise((r) => setTimeout(r, 20)); }); await draw(); };
const submit = async (name: string, value: string) => {
  const input = root.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
  await act(() => { input.value = value; input.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { input.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 20)); });
  await draw();
};
const shown = () => [...root.querySelectorAll("li")].map((li) => li.textContent);
const stored = async () => (await c.store.getConversation("c1"))!;

describe("what a chat keeps from earlier messages", () => {
  it("is not there before anything was summarized", async () => {
    await c.store.saveConversation({ ...chat([]), history: [{ role: "user", content: "Hi" }] });
    c.set({ conv: (await c.store.getConversation("c1"))! });
    await draw();
    expect(root.textContent).toBe("");
  });
  it("can be put right, and the correction comes through the next summary", async () => {
    await open(["The flight is on May 3", "The hotel is booked"]);
    expect(shown()).toEqual(["The flight is on May 3", "The hotel is booked"]);
    await press("Change: The flight is on May 3");
    expect(document.activeElement).toBe(root.querySelector('[name="line"]'));
    const box = root.querySelector<HTMLTextAreaElement>('[name="line"]')!;
    box.value = "The flight is on May 5";
    await act(async () => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 20)); });
    await draw();
    expect(shown()).toEqual(["The flight is on May 5 · yours", "The hotel is booked"]);
    const conv = await stored();
    expect(keptLines(conv.history)?.[0]).toBe("The flight is on May 5 (written by the person)");
    conv.history.push({ role: "user", content: "And dinner?" }, { role: "assistant", content: "At eight." }, { role: "user", content: "Thanks" });
    await compactConversation(new FakePlatform({ script: [[text("- The hotel is booked"), done()]] }), conv, { now: 2, newId: (x) => x, ...(conv.tune?.own ? { own: conv.tune.own } : {}) });
    expect(keptLines(conv.history)).toEqual(["The hotel is booked", "The flight is on May 5 (written by the person)"]);
  });
  it("can lose a line, and get it back", async () => {
    await open(["One", "Two"]);
    await press("Remove: One");
    expect(shown()).toEqual(["Two"]);
    const undo = root.querySelector<HTMLElement>(".ag-kept-undo")!;
    expect(document.activeElement).toBe(undo);
    await act(async () => { undo.click(); await new Promise((r) => setTimeout(r, 20)); });
    await draw();
    expect(shown()).toEqual(["Two", "One · yours"]);
  });
  it("can be added to", async () => {
    await open(["One"]);
    await submit("new", "  Answer in   French ");
    expect(shown()).toEqual(["One", "Answer in French · yours"]);
    expect((await stored()).tune?.own).toEqual(["Answer in French"]);
  });
  it("is never changed by a press on lines that are gone", async () => {
    await open(["One", "Two"]);
    await c.store.saveConversation({ ...(await stored()), history: [head(["New one", "New two"])] });
    await press("Remove: One");
    expect(c.state.error).toBe("These notes have changed since. Look at them again.");
    expect(keptLines((await stored()).history)).toEqual(["New one", "New two"]);
  });
  it("shows a few lines first, and waits while the agent works", async () => {
    await open(Array.from({ length: 9 }, (_, i) => `Line ${i + 1}`));
    expect(shown()).toHaveLength(6);
    await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent === "Show all 9")!.click(); });
    expect(shown()).toHaveLength(9);
    await draw(true);
    expect([...root.querySelectorAll<HTMLButtonElement>("li button")].every((b) => b.disabled)).toBe(true);
  });
});
