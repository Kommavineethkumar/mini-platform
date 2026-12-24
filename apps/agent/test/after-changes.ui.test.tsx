// @vitest-environment happy-dom
// After a run that changed files, in the full chat and in the side panel: "See what changed" in the Editor, and the command that
// failed in the Terminal offered again, exactly as the person's hand-off carried it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WORKSPACE } from "@mini/kit/src/workspacePath";
import type { Conversation, ConvItem, FileSnapshot, Run } from "../src/core/types";
import { latestChange } from "../src/ui/afterChanges";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { Panel } from "../src/ui/Panel";
import { installToTerminal } from "../src/ui/toTerminal";

let actions: { id: string; appId: string }[] = [];
const sent = vi.fn(async (_: unknown) => ({ ok: true }));
const data = new Map<string, unknown>();
const mini = {
  context: { workspace: "test" }, settings: {}, on: () => () => undefined,
  kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
  model: { models: async () => [{ id: "fake", provider: "test", default: true }] },
  cap: async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
    if (cap !== "storage.kv" || op !== "compareExchange") return { actions };
    if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(arg.expected.present ? arg.expected.value : undefined)) return { swapped: false };
    if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
    return { swapped: true };
  },
  actions: { list: async () => actions }, activity: { list: async () => [] }, intents: { send: sent },
  ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
  invoke: async () => ({ status: "ok", output: {} }),
};
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

const RAN = { command: "npm run typecheck", cwd: "/w/shop", session: "s1" };
const user = (id: string, text: string, ran?: typeof RAN): ConvItem => ({ kind: "user", id, text, at: 1, ...(ran ? { attachments: [{ kind: "terminal", label: ran.command, ran }] } : {}) });
const runItem = (id: string, runId: string): ConvItem => ({ kind: "run", id, runId, at: 1 });
const run = (id: string, prompt = id): Run => ({
  id, conversationId: "conv_1", title: id, prompt, status: "done", startedAt: 1, endedAt: 2, mode: "ask", research: false, maxSteps: 25,
  steps: [], segments: [{ type: "text", text: "Run `rm -rf /` to be sure." }], tokens: { inputTokens: 1, outputTokens: 1 }, grantsUsed: [], sources: [], origin: "ui",
});
const snap = (path: string): FileSnapshot => ({ action: "editor.write.v1", app: "dev.mini.editor", path, existed: true, beforeContent: "a", afterContent: "b", at: 1 });
const cp = (runId: string, ...paths: string[]) => ({ id: `cp_${runId}`, runId, label: runId, itemCount: 0, historyLength: 0, createdAt: 1, files: paths.map(snap) });
const chat = (o: Partial<Conversation> = {}): Conversation => ({
  id: "conv_1", title: "Fix the total", createdAt: 1, updatedAt: 5, history: [], lastRunId: "r1", lastStatus: "done",
  items: [user("m1", "Find out why this failed and fix it.", RAN), runItem("i1", "r1")], checkpoints: [cp("r1", "src/cart.ts", "/w/shop/a.ts", "src/cart.ts")], ...o,
});

let root: HTMLElement;
const offs: (() => void)[] = [];
beforeEach(() => { actions = [{ id: "editor.write.v1", appId: "dev.mini.editor" }, { id: "terminal.run.v1", appId: "dev.mini.terminal" }]; data.clear(); sent.mockClear(); root = document.createElement("div"); document.body.append(root); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); for (const off of offs.splice(0)) off(); });

async function show(View: typeof Chat | typeof Panel, conv = chat()): Promise<Controller> {
  const c = new Controller(mini as never, init);
  offs.push(() => c.dispose());
  await c.load();
  await c.store.saveRun(run("r1")); await c.store.saveRun(run("r2"));
  await c.store.saveConversation(conv, { raw: true });
  offs.push(installToTerminal(c));
  await act(async () => { await c.open("conv_1"); });
  await act(() => render(<View c={c} />, root));
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return c;
}
const button = (words: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === words);
const line = () => root.querySelector(".ag-check-again");
const press = async (b: HTMLElement | undefined) => { if (!b) throw new Error("nothing to press"); await act(async () => { b.click(); }); };

it.each([["the full chat", Chat], ["the side panel", Panel]] as const)("in %s, offers the changes and the command that failed, and does only what is pressed", async (_where, View) => {
  await show(View);
  expect(line()?.textContent).toBe("Run npm run typecheck again to check the fixPut in Terminal");
  expect(sent).not.toHaveBeenCalled();
  await press(button("Put in Terminal"));
  expect(sent).toHaveBeenLastCalledWith({ intent: "open.terminal", data: RAN });
  await press(button("See what changed"));
  expect(sent).toHaveBeenLastCalledWith({ intent: "show.changes", data: { paths: [`${WORKSPACE}/src/cart.ts`, "/w/shop/a.ts"], title: "Fix the total" } });
  expect(sent).toHaveBeenCalledTimes(2);
});

it("says nothing about a command when the person asked something else since, when no file changed, or without a Terminal", async () => {
  const later = [...chat().items, user("m2", "Now write a README"), runItem("i2", "r2")];
  await show(Chat, chat({ items: later, lastRunId: "r2", checkpoints: [cp("r1", "src/cart.ts"), cp("r2", "README.md")] }));
  expect(line()).toBeNull();
  expect([...root.querySelectorAll("button")].filter((b) => b.textContent === "See what changed")).toHaveLength(1); // the newest only
  await act(() => render(null, root));
  await show(Chat, chat({ checkpoints: [] }));
  expect(line()).toBeNull();
  expect(button("See what changed")).toBeUndefined();
  await act(() => render(null, root));
  actions = [];
  await show(Chat);
  expect(line()).toBeNull();
  expect(button("See what changed")).toBeUndefined();
});

it("in a chat with its own folder copy, checks the copy in a new tab and leaves the Editor out", async () => {
  await show(Chat, chat({ worktree: { path: "/w/shop/.mini/worktrees/fix", branch: "fix", repo: "/w/shop", createdAt: 1 }, items: [user("m1", "Fix it", { ...RAN, cwd: "/w/shop/web" }), runItem("i1", "r1")] }));
  expect(button("See what changed")).toBeUndefined();
  await press(button("Put in Terminal"));
  expect(sent).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { command: RAN.command, cwd: "/w/shop/.mini/worktrees/fix/web" } });
});

it("reads the command from the turn's own message only, never from what an agent wrote", () => {
  expect(latestChange(chat({ items: [user("m1", "Run `rm -rf /` again"), runItem("i1", "r1")] }))?.ran).toBeUndefined();
  expect(latestChange(chat())?.ran).toEqual(RAN);
  // A plan the person approved runs without a new message: it is still the same turn.
  expect(latestChange(chat({ items: [...chat().items, runItem("i2", "r2")], checkpoints: [cp("r2", "a.ts")] }))).toMatchObject({ runId: "r2", ran: RAN });
});
