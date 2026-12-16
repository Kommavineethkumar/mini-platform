// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { parseLaunch } from "../src/core/launch";
import { Controller } from "../src/ui/controller";
import { templateChoices } from "../src/ui/bots/draft";

it("creates and chats with a bot through the rendered interface", async () => {
  const data = new Map<string, unknown>();
  const views: unknown[] = [];
  const mini = {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
    cap: async (cap: string, op: string, arg: any) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      return { actions: [] };
    },
    capStream: async function* () { yield { type: "text", text: "Hello from fake model" }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView(v: unknown) { views.push(v); } }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never);
  await c.load();
  await act(async () => { await c.createBot("Scout"); });
  const root = document.createElement("div"); document.body.append(root);
  await act(() => render(<Chat c={c} />, root));
  await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "New bot")!.click(); });
  // Making a bot is a guided flow in a modal kit sheet, starting from a template, not a cramped form in the chat list.
  const sheet = root.querySelector<HTMLElement>(".mini-sheet")!;
  expect(sheet.getAttribute("role")).toBe("dialog");
  expect(sheet.querySelectorAll('[role="radiogroup"] [role="radio"]')).toHaveLength(templateChoices().length);
  expect(root.querySelector(".ag-list .bot-create, .ag-list form")).toBeNull();
  await act(() => { [...sheet.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Steps"] [role="tab"]')].find((b) => b.textContent?.trim() === "Identity")!.click(); });
  const name = root.querySelector<HTMLInputElement>('[aria-label="Bot name"]')!;
  await act(() => { name.value = "Orion"; name.dispatchEvent(new Event("input", { bubbles: true })); });
  // the bot as its chat will show it, before it exists
  expect(root.querySelector('[aria-label="Preview"]')?.textContent).toContain("Orion");
  expect(root.querySelector('[aria-label="Preview"] .mini-bot')?.getAttribute("data-state")).toBe("idle");
  expect(root.querySelector(".bot-presence")?.textContent).toContain("No runs yet");
  // Cancel is on the first step; later steps offer Back
  await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Back")!.click(); });
  await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Cancel")!.click(); });
  expect(root.querySelector(".mini-sheet")).toBeNull();
  // A healthy bot: everything behind one menu button, no recovery banner, no raw details.
  expect(root.querySelector('.bot-presence button[aria-label="More for Scout"]')).not.toBeNull();
  expect(root.querySelector(".bot-recovery")).toBeNull();
  expect(root.querySelector("details")).toBeNull();
  await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Tasks"]')!.click(); });
  await act(async () => { await c.loadTasks(); });
  expect(root.textContent).toContain("Last 7 days");
  await act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Tasks"]')!.click(); });
  expect(root.querySelector("textarea")).not.toBeNull();
  expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Add responsibility")).toBe(true);
  expect([...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === "New bot")).toBe(true);
  c.applyLaunch(parseLaunch({ attachments: [{ kind: "terminal", label: "output", text: "private" }] }));
  const originalCap = mini.cap;
  mini.cap = async (cap: string, op: string, arg: any) => {
    if (cap === "storage.kv" && op === "compareExchange" && arg.key.startsWith("send-outbox:")) throw new Error("injected");
    return originalCap(cap, op, arg);
  };
  const input = root.querySelector<HTMLTextAreaElement>("#ag-input")!;
  // The box takes typing only once the chat's saved draft has been read.
  await vi.waitFor(() => expect(input.readOnly).toBe(false));
  await act(async () => {
    input.value = "keep composer";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    root.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  expect(input.value).toBe("keep composer");
  expect(c.state.attachments[0].text).toBe("private");
  expect(root.textContent).toContain("Could not safely save");
  mini.cap = originalCap;
  await act(async () => { await c.send("Hello"); await c.session.idle(); });
  expect(root.textContent).toContain("Hello from fake model");
  expect(root.querySelector(".bot-presence-state")?.textContent).toBe("Ready");
  await act(() => { [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Add responsibility")?.click(); });
  expect(views).toContainEqual(expect.objectContaining({ app: "dev.mini.recipes", params: expect.objectContaining({ conversationId: c.state.conv?.id, bot: true }) }));
  await act(() => render(null, root)); root.remove(); c.dispose();
});
