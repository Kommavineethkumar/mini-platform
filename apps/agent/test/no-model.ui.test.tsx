// @vitest-environment happy-dom
// A new chat with no model: the ways to one, and a message sent before there is one goes by itself once there is.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, assert, beforeEach, expect, it, vi } from "vitest";
import { Composer, NoModels } from "../src/ui/parts";

const root = document.createElement("div");
document.body.append(root);
afterEach(() => render(null, root));
const openView = vi.fn();
const send = vi.fn(async () => true);
const drafts = new Map<string, string>();
beforeEach(() => { openView.mockClear(); send.mockClear(); drafts.clear(); });

const c = () => ({
  mini: { ui: { openView } }, followUpDefault: () => "queue", todoItems: () => [], attachSources: () => [], contextMeter: () => null, loadSkills: async () => {},
  draftOf: async () => drafts.get("new") ?? "", saveDraft: (_: unknown, t: string) => { drafts.set("new", t); }, draftRevision: () => 0, consumePrefill: () => {}, setInteractionMode: () => {}, send,
});
const state = (over: Record<string, unknown> = {}) => ({ conv: undefined, session: { running: false, queue: [] }, skills: [], models: [] as unknown[], modelsLoaded: true, attachments: [], mode: "ask", thinking: "off", ...over });
const button = (label: string) => [...root.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = async (label: string) => { const b = button(label); assert(b, `Missing ${label}`); await act(async () => { b.click(); await Promise.resolve(); }); };
const box = () => { const t = root.querySelector("textarea"); assert(t); return t; };
const type = (text: string) => act(() => { box().value = text; box().dispatchEvent(new Event("input", { bubbles: true })); });

it("offers what is on this computer, a key and the free app, each one press away", async () => {
  await act(() => render(<NoModels c={c() as never} />, root));
  expect(root.querySelector('[data-way="key"]')?.textContent).toContain("A code you copy from an AI service you have an account with.");
  await press("Look now");
  await press("Add a key");
  await press("Get Ollama");
  expect(openView.mock.calls.map(([v]) => [v.app, v.view, v.params.connect ?? v.params.url])).toEqual([
    ["core", "settings", "found"], ["core", "settings", "key"], ["dev.mini.browser", "main", "https://ollama.com/download"]]);
});

it("holds a message sent without a model, and sends it once when one is connected", async () => {
  const ctl = c();
  const show = (s: unknown) => act(async () => { render(<Composer c={ctl as never} s={s as never} />, root); });
  await show(state());
  await type("Plan my week");
  await press("Send");
  expect(send).not.toHaveBeenCalled();
  expect(openView).toHaveBeenCalledWith(expect.objectContaining({ app: "core", params: expect.objectContaining({ connect: "found" }) }));
  expect(root.textContent).toContain("Waiting for a model");
  expect(box().value).toBe("Plan my week");
  await show(state({ models: [{ id: "m1", name: "M1" }], model: "m1" }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(send.mock.calls[0]).toEqual(["Plan my week", expect.objectContaining({ fromDraft: true })]);
  await show(state({ models: [{ id: "m1", name: "M1" }, { id: "m2" }], model: "m1" }));
  expect(send).toHaveBeenCalledTimes(1);
});

it("does not send words that were changed, or taken back, while it waited", async () => {
  const ctl = c();
  const show = (s: unknown) => act(async () => { render(<Composer c={ctl as never} s={s as never} />, root); });
  await show(state());
  await type("Plan my week");
  await press("Send");
  await type("Plan my week, but");
  expect(root.textContent).not.toContain("Waiting for a model");
  await press("Send");
  await press("Don't send");
  await show(state({ models: [{ id: "m1", name: "M1" }], model: "m1" }));
  expect(send).not.toHaveBeenCalled();
  expect(box().value).toBe("Plan my week, but");
});

it("holds a question another app handed over to be sent", async () => {
  const ctl = c();
  const show = (s: unknown) => act(async () => { render(<Composer c={ctl as never} s={s as never} />, root); });
  await show(state({ prefill: { text: "What can you do?", n: 1, send: true } }));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(root.textContent).toContain("Waiting for a model");
  await show(state({ models: [{ id: "m1", name: "M1" }], model: "m1" }));
  expect(send).toHaveBeenCalledTimes(1);
});

it("holds a question that arrives before the Agent knows whether there is a model", async () => {
  const ctl = c();
  const show = (s: unknown) => act(async () => { render(<Composer c={ctl as never} s={s as never} />, root); });
  await show(state({ modelsLoaded: false, prefill: { text: "Plan my week", n: 1, send: true } }));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  expect(root.textContent).not.toContain("Waiting for a model");
  await show(state());
  expect(root.textContent).toContain("Waiting for a model");
  expect(send).not.toHaveBeenCalled();
  await show(state({ models: [{ id: "m1", name: "M1" }], model: "m1" }));
  expect(send).toHaveBeenCalledTimes(1);
});
