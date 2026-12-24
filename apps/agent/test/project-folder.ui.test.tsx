// @vitest-environment happy-dom
// A chat's project folder (core/project-folder.ts): where the person picks it, what the model call says about it, and the
// chats and models that never carry one. The host and the coding agent are stand-ins.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCodingAgent, projectFor, projectFoldersFrom } from "../src/core/project-folder";
import type { Conversation } from "../src/core/types";
import { Composer } from "../src/ui/Composer";
import { Controller } from "../src/ui/controller";

const CLAUDE = "acp_claude::sonnet";
type Req = { provider?: string; project?: { folder: string; edit?: boolean } };

const listing = (names: string[]) => ({ entries: names.map((name) => ({ name, kind: "dir" })) });

function stub() {
  const data = new Map<string, unknown>();
  const sent: Req[] = [];
  let folders: unknown = listing(["stock", "tasks"]);
  let reply: unknown[] = [{ type: "text", text: "Built." }, { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }];
  const mini = {
    context: { workspace: "test" }, settings: {} as Record<string, unknown>,
    on: () => () => {},
    kv: { get: async (k: string) => data.get(k), set: async (k: string, v: unknown) => void data.set(k, structuredClone(v)), delete: async (k: string) => void data.delete(k) },
    model: { models: async () => [{ id: "fake", provider: "test", default: true }, { id: "sonnet", provider: "acp_claude" }] },
    cap: vi.fn(async (cap: string, op: string, arg: { key: string; expected: { present: boolean; value?: unknown }; replacement: { present: boolean; value?: unknown } }) => {
      if (cap === "storage.kv" && op === "compareExchange") {
        const expected = arg.expected.present ? arg.expected.value : undefined;
        if (JSON.stringify(data.get(arg.key)) !== JSON.stringify(expected)) return { swapped: false };
        if (arg.replacement.present) data.set(arg.key, structuredClone(arg.replacement.value)); else data.delete(arg.key);
        return { swapped: true };
      }
      if (cap === "host.fs" && op === "list") { if (folders instanceof Error) throw folders; return folders; }
      return { actions: [] };
    }),
    capStream: async function* (cap: string, op: string, req: Req) { if (cap === "model" && op === "complete") sent.push(req); yield* reply; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, sent, folders: (v: unknown) => { folders = v; }, reply: (v: unknown[]) => { reply = v; } };
}
const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" } };

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

const chat = (id: string, o: Partial<Conversation> = {}): Conversation => ({ id, title: id, createdAt: 1, updatedAt: 1, items: [], history: [], ...o });
async function setup(...chats: Conversation[]) {
  const s = stub();
  const c = new Controller(s.mini as never, init as never);
  controllers.push(c);
  await c.load();
  for (const x of chats) await c.store.saveConversation(x, { raw: true });
  c.set({ convs: await c.store.listConversations() });
  c.setModel(CLAUDE);
  const say = async (text: string) => {
    const before = s.sent.length;
    await act(async () => { await c.send(text); });
    await vi.waitFor(() => { expect(s.sent.length).toBe(before + 1); expect(c.state.session.running).toBe(false); }, { timeout: 8000 });
    return s.sent[before]!;
  };
  const show = () => act(async () => { render(<Composer c={c} s={c.state} />, root); });
  return { c, say, show, ...s };
}
const rows = () => [...root.querySelectorAll('[role="menu"] .mrow')];
const press = (label: string) => act(async () => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.trim().startsWith(label));
  if (!b) throw new Error(`missing: ${label}`);
  b.click();
});

describe("what a chat's project folder is", () => {
  it("offers only folders with a project's name, never files or links", () => {
    const entries = [["stock", "dir"], ["my-app2", "dir"], [".mini", "dir"], ["Photos", "dir"], ["ab", "dir"], ["app-", "dir"], ["notes", "file"], ["outside", "symlink"]].map(([name, kind]) => ({ name, kind }));
    expect(projectFoldersFrom({ entries: [...entries, null, { kind: "dir" }] })).toEqual(["stock", "my-app2"]);
    for (const junk of [undefined, null, {}, { entries: "x" }]) expect(projectFoldersFrom(junk)).toEqual([]);
  });

  it("goes only to a coding agent, and lets it change files only in a chat that acts", () => {
    expect([isCodingAgent("acp_claude"), isCodingAgent(CLAUDE), isCodingAgent("anthropic"), isCodingAgent(undefined)]).toEqual([true, true, false, false]);
    const how = { mode: "ask", interaction: "act" } as const;
    expect(projectFor("stock", "acp_claude", how)).toEqual({ folder: "stock", edit: true });
    expect(projectFor("stock", "acp_claude", { ...how, mode: "read" })).toEqual({ folder: "stock" });
    expect(projectFor("stock", "acp_claude", { ...how, interaction: "plan" })).toEqual({ folder: "stock" });
    expect(projectFor("stock", "acp_claude", { ...how, interaction: "review" })).toEqual({ folder: "stock" });
    expect(projectFor("stock", "anthropic", how)).toBeUndefined();
    expect(projectFor(undefined, "acp_claude", how)).toBeUndefined();
  });
});

describe("a chat with a project folder", () => {
  it("is picked for a new chat, kept on it, and changed or dropped later", async () => {
    const { c, say } = await setup();
    await c.setProjectFolder("stock");
    expect((await say("Build a stock app")).project).toEqual({ folder: "stock", edit: true });
    const id = c.state.conv!.id;
    expect((await c.store.getConversation(id))?.projectFolder).toBe("stock");
    expect((await say("Go on")).project).toEqual({ folder: "stock", edit: true });
    await c.setProjectFolder("tasks");
    expect((await say("And this one")).project?.folder).toBe("tasks");
    await c.setProjectFolder(undefined);
    expect("project" in (await say("Just a question"))).toBe(false);
    expect((await c.store.getConversation(id))?.projectFolder).toBeUndefined();
  });

  it("does not follow the person into another new chat", async () => {
    const { c, say } = await setup();
    await c.setProjectFolder("stock");
    c.newChat();
    expect(c.state.projectFolder).toBeUndefined();
    expect("project" in (await say("Hello"))).toBe(false);
  });

  it("is not sent to a model that is not a coding agent, and a chat that only looks gives no leave to change files", async () => {
    const { c, say } = await setup(chat("a", { projectFolder: "stock" }));
    await act(async () => { await c.open("a"); });
    c.setModel("test::fake");
    expect("project" in (await say("Hello"))).toBe(false);
    c.setModel(CLAUDE);
    c.setMode("read");
    expect((await say("Look at it")).project).toEqual({ folder: "stock" });
  });

  it("is never a bot's", async () => {
    const { c, say } = await setup(chat("b", { bot: true, projectFolder: "stock" } as Partial<Conversation>));
    await act(async () => { await c.open("b"); });
    await c.setProjectFolder("tasks");
    expect(c.state.conv?.projectFolder).toBe("stock");
    expect("project" in (await say("Hello"))).toBe(false);
  });

  it("says why the agent's turn ended", async () => {
    const { c, say, reply } = await setup(chat("a", { projectFolder: "stock" }));
    await act(async () => { await c.open("a"); });
    reply([{ type: "agent_tool", id: "t1", title: "Write: src/main.tsx", kind: "edit", status: "completed" }, { type: "error", message: "The agent did not finish within 30 minutes." }]);
    await say("Build");
    const run = await c.store.getRun(c.state.conv!.lastRunId!);
    expect(run?.status).toBe("error");
    expect(run?.error).toContain("did not finish within 30 minutes");
  });
});

describe("choosing it in the message box", () => {
  it("shows the row only with a coding agent, lists the folders, and shows the choice as a chip that takes it back", async () => {
    const { c, show } = await setup();
    c.setModel("test::fake");
    await show();
    await press("Add");
    expect(rows().some((r) => r.textContent?.includes("Project folder"))).toBe(false);
    await press("Add");
    c.setModel(CLAUDE);
    await show();
    await press("Add");
    await press("Project folder…");
    await vi.waitFor(() => expect(rows().map((r) => r.querySelector(".l")?.textContent)).toEqual(["Back", "No project folder", "stock", "tasks"]));
    expect(root.querySelector('[role="menu"]')?.textContent).toContain("can change files without asking each time");
    await press("stock");
    await show();
    const chip = root.querySelector(".chips .chip")!;
    expect(chip.textContent).toContain("stock");
    await act(async () => { root.querySelector<HTMLButtonElement>('[aria-label="Stop using the folder stock"]')!.click(); });
    await show();
    expect(c.state.projectFolder).toBeUndefined();
    expect(root.querySelector(".chips .chip")).toBeNull();
  });

  it("keeps a long list short, and says what to do when there is nothing to choose", async () => {
    const { c, show, folders } = await setup();
    folders(listing(Array.from({ length: 12 }, (_, i) => `app-${i}`)));
    await show();
    await press("Add");
    await press("Project folder…");
    await vi.waitFor(() => expect(rows().at(-1)?.textContent).toBe("More folders…"));
    expect(rows().length).toBeLessThanOrEqual(10);
    await press("More folders…");
    expect(rows().filter((r) => r.textContent?.startsWith("app-")).length).toBe(12);
    await press("Back");
    folders(listing([]));
    await press("Project folder…");
    await vi.waitFor(() => expect(root.querySelector('[role="menu"]')?.textContent).toContain("no project folders here yet"));
    await press("Back");
    folders(new Error("this workspace has no folder"));
    await press("Project folder…");
    await vi.waitFor(() => expect(root.querySelector('[role="menu"]')?.textContent).toContain("could not read this workspace's folder"));
  });
});
