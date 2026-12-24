// @vitest-environment happy-dom
// The whole chat as a screen reader meets it: a title to land on, each message headed by who wrote it, one live region for
// the run (the thread itself is silent), and a message box that names the suggestion Enter takes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";

function stub() {
  const data = new Map<string, unknown>();
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
const wasWidth = window.innerWidth;
const setWidth = (w: number) => Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  setWidth(wasWidth);
  vi.restoreAllMocks();
});

async function setup() {
  const c = new Controller(stub().mini as never, init);
  controllers.push(c);
  await c.load();
  await act(() => render(<Chat c={c} />, root));
  return c;
}
const headings = () => [...root.querySelectorAll("main h1, main h2")].map((h) => `${h.tagName} ${h.textContent}`);

it("heads the chat and each message, and says the run once outside the thread", async () => {
  const c = await setup();
  expect(headings()[0]).toBe("H1 New chat");
  await act(async () => { await c.send("What next?"); });
  await vi.waitFor(async () => { await act(async () => {}); expect(root.querySelector("[data-run-said]")?.textContent).toBe("The agent answered: On it."); });
  expect(headings().slice(1)).toEqual(["H2 You said", "H2 The agent answered"]);
  const thread = root.querySelector(".ag-thread")!;
  expect(thread.closest("[aria-live]")).toBeNull();
  expect(thread.querySelector(".msg-agent")!.closest('[aria-live],[role="status"],[role="alert"]')).toBeNull();
});

it("points the message box at the suggestion Enter takes, and at none while the list is closed", async () => {
  await setup();
  const box = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
  expect(box.hasAttribute("aria-expanded")).toBe(false);
  expect(box.getAttribute("aria-autocomplete")).toBe("list");
  expect(box.hasAttribute("aria-activedescendant")).toBe(false);
  await act(() => { box.value = "/"; box.setSelectionRange(1, 1); box.dispatchEvent(new Event("input", { bubbles: true })); });
  const list = document.getElementById(box.getAttribute("aria-controls")!)!;
  expect(list.getAttribute("role")).toBe("listbox");
  // A list of choices holds choices only: the filter above it is not one.
  expect(list.querySelector("fieldset")).toBeNull();
  const at = () => document.getElementById(box.getAttribute("aria-activedescendant")!);
  const first = at();
  expect(first?.getAttribute("aria-selected")).toBe("true");
  await act(() => { box.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true })); });
  expect(at()).not.toBe(first);
  expect(at()?.getAttribute("aria-selected")).toBe("true");
});

it("names the model button by the words on it", async () => {
  const c = await setup();
  await act(() => c.set({ models: [], model: "" } as never));
  const b = [...root.querySelectorAll('button[aria-haspopup="dialog"]')].find((x) => x.getAttribute("aria-label")?.startsWith("Model:"));
  expect(b?.getAttribute("aria-label")).toContain(b!.querySelector(".pick-label")!.textContent!);
});
