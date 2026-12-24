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
import type { LinkConsumer, LinkStatus } from "@mini/sdk/link";

let actions: { id: string; appId: string }[] = [];
const sent = vi.fn(async (_: unknown) => ({ ok: true }));
const data = new Map<string, unknown>();
/** Terminal's side of `coding.checks`. */
const term = { calls: [] as { name: string; args: unknown }[], answer: undefined as unknown, open: 0, status: undefined as undefined | ((s: LinkStatus) => void), state: undefined as undefined | ((v: unknown) => void) };
const link = { provide: () => { throw new Error("not here"); }, consume: (id: string): LinkConsumer => {
  const up = { link: id, state: "up" } as LinkStatus;
  term.open++;
  return { status: up, on: (e: string, fn: (v: never) => void) => { if (e === "state") term.state = fn as (v: unknown) => void; return () => {}; }, call: async (name: string, args: unknown) => { term.calls.push({ name, args }); return term.answer as never; }, close: () => { term.open--; } } as LinkConsumer;
} };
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
  invoke: async () => ({ status: "ok", output: {} }), link,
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
beforeEach(() => { actions = [{ id: "editor.write.v1", appId: "dev.mini.editor" }, { id: "terminal.run.v1", appId: "dev.mini.terminal" }]; data.clear(); sent.mockClear(); term.calls = []; term.answer = undefined; root = document.createElement("div"); document.body.append(root); });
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
  expect(sent).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { ...RAN, reply: { chat: "conv_1" } } });
  await press(button("See what changed"));
  expect(sent).toHaveBeenLastCalledWith({ intent: "show.changes", data: { paths: [`${WORKSPACE}/src/cart.ts`, "/w/shop/a.ts"], title: "Fix the total", run: { chat: "conv_1", run: "r1" } } });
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
  expect(sent).toHaveBeenLastCalledWith({ intent: "open.terminal", data: { command: RAN.command, cwd: "/w/shop/.mini/worktrees/fix/web", reply: { chat: "conv_1" } } });
});

it("reads the command from the turn's own message only, never from what an agent wrote", () => {
  expect(latestChange(chat({ items: [user("m1", "Run `rm -rf /` again"), runItem("i1", "r1")] }))?.ran).toBeUndefined();
  expect(latestChange(chat())?.ran).toEqual(RAN);
  // A plan the person approved runs without a new message: it is still the same turn.
  expect(latestChange(chat({ items: [...chat().items, runItem("i2", "r2")], checkpoints: [cp("r2", "a.ts")] }))).toMatchObject({ runId: "r2", ran: RAN });
});

// ---- how it went, as Terminal tells it (`coding.checks`)
const CHECK = { chat: "conv_1", command: RAN.command, folder: "/w/shop/", running: false, last: { startedAt: 10, endedAt: 20, exit: 2, errors: 1 } };
const tell = async (...checks: unknown[]) => { await act(async () => { term.state?.({ v: 1, checks }); }); };

it("says how the command went once it ran after the fix, and only that command, there, for this chat", async () => {
  await show(Chat);
  expect(term.calls).toEqual([{ name: "follow", args: { chat: "conv_1", command: RAN.command, cwd: RAN.cwd, session: RAN.session, since: 1 } }]);
  for (const other of [{ chat: "conv_2" }, { command: "npm test" }, { folder: "/w/other" }, { last: { ...CHECK.last, startedAt: 0 } }]) {
    await tell({ ...CHECK, ...other });
    expect(line()?.textContent).toContain("again to check the fix");
  }
  await tell({ ...CHECK, running: true, last: null });
  expect(line()?.textContent).toBe("Running npm run typecheck in Terminal");
  await tell(CHECK);
  expect(line()?.textContent).toBe(" npm run typecheck still fails: 1 errorAdd the result");
  await tell({ ...CHECK, last: { startedAt: 10, endedAt: Date.now() - 120_000, exit: 0, errors: null } });
  expect(line()?.textContent).toBe(" npm run typecheck passed 2 min ago");
  expect(line()?.querySelector("button")).toBeNull();
  await act(() => render(null, root));
  expect(term.open).toBe(0);
});

it("adds the result to the message box after what is typed there, and sends nothing", async () => {
  const c = await show(Chat);
  const box = () => root.querySelector("textarea");
  await act(async () => { const el = box(); if (!el) throw new Error("no message box"); el.value = "Use cents, please."; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await tell(CHECK);
  term.answer = { ok: true, prompt: "It still fails: 1 of 2 errors left.", attachment: { kind: "terminal", title: RAN.command, text: "Errors it named: x", ran: RAN } };
  await press(button("Add the result"));
  await vi.waitFor(() => expect(box()?.value).toBe("Use cents, please.\n\nIt still fails: 1 of 2 errors left."));
  expect(term.calls.at(-1)).toEqual({ name: "result", args: { chat: "conv_1" } });
  expect(c.state.attachments).toEqual([expect.objectContaining({ kind: "terminal", label: RAN.command, ran: RAN })]);
  expect(c.state.conv?.items).toHaveLength(2);
  // The next word on it takes the place of the last one, never of the person's.
  term.answer = { ok: true, prompt: "It passes now.", attachment: { kind: "terminal", title: RAN.command, text: "Exit code: 0" } };
  await press(button("Add the result"));
  await vi.waitFor(() => expect(box()?.value).toBe("Use cents, please.\n\nIt passes now."));
  expect(c.state.attachments).toHaveLength(1);
});

// ---- "Tell the Agent it still fails" (`ask.agent` with `chat`)
const STILL = (chat: string) => ({ intent: "ask.agent", from: "dev.mini.terminal", data: { prompt: "It still fails: 1 error.", chat, attachments: [{ kind: "terminal", title: RAN.command, text: "x", ran: RAN }] } });
it("opens the chat that worked on it with the draft; one that is archived or gone gets a new chat, in words", async () => {
  const c = await show(Chat);
  let hear: ((cmd: { name: string; args: unknown }) => void) | undefined;
  (mini as { on: unknown }).on = (e: string, fn: typeof hear) => { if (e === "command") hear = fn; return () => undefined; };
  offs.push(c.watchHandoffs(), () => { (mini as { on: unknown }).on = () => () => undefined; });
  const hand = async (chat: string) => { await act(async () => { hear?.({ name: "view.params", args: { params: STILL(chat) } }); await new Promise((r) => setTimeout(r, 60)); }); };
  await act(async () => { c.newChat(); });
  expect(c.state.conv?.id).not.toBe("conv_1");
  await hand("conv_1");
  expect(c.state.conv?.id).toBe("conv_1");
  await vi.waitFor(() => expect(root.querySelector("textarea")?.value).toBe("It still fails: 1 error."));
  expect(c.state.attachments).toHaveLength(1);
  expect(c.state.conv?.items).toHaveLength(2); // nothing was sent
  await hand("new");
  expect(c.state.conv?.id).not.toBe("conv_1");
  expect(c.state.info).toBeFalsy();
  await c.store.saveConversation(chat({ id: "conv_9", archived: true }), { raw: true });
  for (const gone of ["conv_9", "conv_nobody"]) {
    await hand(gone);
    expect(c.state.conv?.id).not.toBe(gone);
    expect(c.state.info).toBe("The chat that worked on this is archived or gone, so this is a new one.");
  }
}, 20_000);
