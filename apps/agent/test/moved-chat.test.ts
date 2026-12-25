// "Move to project…" keeps a team's workspace as Mini's context names it, with its account (core/workspaceId.ts): by the bare id the host
// does not know the place and runs the chat's tools in the one that is open. Chats moved before that are completed, and read either way.
import { afterEach, describe, expect, it, vi } from "vitest";
import { readPlaces, wholeWorkspace } from "../src/core/askElsewhere";
import { folderRivals } from "../src/core/folder-collision";
import { botInScope } from "../src/core/handoff";
import { runTurn } from "../src/core/loop";
import { placeToName } from "../src/core/madeThings";
import { chatScope } from "../src/core/session";
import { AgentStore } from "../src/core/store";
import type { Conversation } from "../src/core/types";
import { worksElsewhere } from "../src/core/worksIn";
import { lacksAccount, sameWorkspace, spelledAs, workspaceIn } from "../src/core/workspaceId";
import { boardName, boardPicks } from "../src/ui/boardModel";
import { Controller } from "../src/ui/controller";
import { FakePlatform, action, done, opts, text, tool } from "./fake";

// As the host's `contexts` answers (crates/mini-host/src/personscope.rs): the bare id, and the account beside it.
const team = (account: string, projects = [{ id: "p_1", name: "Kitchen" }, { id: "p_2", name: "Garden" }], id = "ws_1") => ({ id, name: "Studio", kind: "org", account, org: { id: "org_1", name: "Acme" }, projects });
const home = { id: "local:home", name: "Personal", kind: "local", projects: [] };
const HERE = { account: "acct_1", org: "org_1", workspace: "acct_1/ws_1", project: "p_1" };
const chat = (id: string, o: Partial<Conversation> = {}) => ({ id, title: id, createdAt: 1, updatedAt: 1, items: [], history: [], ...o }) as Conversation;
const moved = (id: string, projectWorkspace: string, projectId = "p_2") => chat(id, { project: "Garden", projectId, projectWorkspace });

const controllers: Controller[] = [];
afterEach(async () => { vi.restoreAllMocks(); for (const c of controllers.splice(0)) await c.dispose(); });
async function ctl(chats: Conversation[], workspaces: unknown[] = [home, team("acct_1")], context: unknown = HERE) {
  const kv = new Map<string, unknown>(), cap = vi.fn(async (name: string, op: string) => { if (name === "storage.person" && op === "contexts") return { active: context, workspaces }; throw Object.assign(new Error("not available"), { code: "not_found" }); });
  const mini = {
    context, settings: {}, on: () => () => {}, cap, capStream: async function* () {},
    kv: { get: async (k: string) => structuredClone(kv.get(k)), set: async (k: string, v: unknown) => void kv.set(k, structuredClone(v)), delete: async (k: string) => void kv.delete(k), list: async (p = "") => [...kv.keys()].filter((k) => k.startsWith(p)) },
    model: { models: async () => [] }, actions: { list: async () => [] }, ui: { setTitle() {}, island() {}, openView() {} }, invoke: async () => ({ status: "ok", output: {} }),
  };
  const c = new Controller(mini as never, { settings: {}, token: "t", hostUrl: "h", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "main" }, context, theme: "light" } as never);
  controllers.push(c);
  for (const x of chats) await c.store.saveConversation(x);
  await c.load();
  return { c, listed: () => cap.mock.calls.filter(([, op]) => op === "contexts").length, at: async (id: string) => { const x = await c.store.getConversation(id); return [x?.projectWorkspace, x?.projectId]; } };
}

describe("a chat moved to a project of a team", () => {
  it("keeps the workspace with its account, so its tools run in that project", async () => {
    const { c, at } = await ctl([chat("a")]);
    await c.loadContexts();
    expect(c.state.contexts?.map((w) => [w.workspace, w.workspaceName])).toEqual([["acct_1/ws_1", "Studio"]]);
    // The Memory sheet counts the projects of the workspace that is open.
    expect(c.state.contextCounts).toEqual({ workspaces: 2, projects: 2 });
    const w = c.state.contexts?.[0], p = w?.projects[1];
    await c.setProject("a", { workspace: w?.workspace ?? "", project: p?.id ?? "", name: p?.name ?? "" });
    expect(await at("a")).toEqual(["acct_1/ws_1", "p_2"]);
    const fake = new FakePlatform({ actions: [action("teamboard.tasks.list.v1")], script: [[tool("t", "teamboard__tasks__list__v1", {}), done("tool_use")], [text("ok"), done()]] });
    await new AgentStore(fake.store).saveConversation(moved("a", "acct_1/ws_1"));
    await runTurn(fake, { text: "go", conversationId: "a", options: opts({ mode: "ask", context: { workspace: "acct_2/ws_9", project: "p_9" } }) });
    expect(fake.contexts).toEqual([{ workspace: "acct_1/ws_1", project: "p_2" }]);
  });
});

describe("a chat moved before that", () => {
  it("gets the whole id when the chats are listed, once, and only where one place fits", async () => {
    const chats = [moved("old", "ws_1"), moved("gone", "ws_1", "p_9"), moved("whole", "acct_1/ws_1", "p_1"), chat("none")];
    const { c, at, listed } = await ctl(chats);
    await vi.waitFor(async () => expect(await at("old")).toEqual(["acct_1/ws_1", "p_2"]));
    expect(c.state.convs.find((x) => x.id === "old")).toMatchObject({ project: "Garden", projectId: "p_2", projectWorkspace: "acct_1/ws_1" });
    expect(await at("gone")).toEqual(["ws_1", "p_9"]);
    expect(await at("whole")).toEqual(["acct_1/ws_1", "p_1"]);
    await c.chatsChanged();
    expect(listed()).toBe(1);
  });

  it("asks for no list when every chat has it", async () => {
    expect((await ctl([moved("whole", "acct_1/ws_1"), chat("none")])).listed()).toBe(0);
  });

  it("is left as it is when two accounts have such a place, or the host cannot say", () => {
    const old = moved("old", "ws_1");
    expect(wholeWorkspace(readPlaces({ workspaces: [team("acct_1"), team("acct_2")] }), old)).toBeUndefined();
    expect(wholeWorkspace(readPlaces({ workspaces: [team("acct_1"), team("acct_2", [])] }), old)).toBe("acct_1/ws_1");
    expect(wholeWorkspace([], old)).toBeUndefined();
    expect(wholeWorkspace(readPlaces({ workspaces: [team("acct_1")] }), moved("x", "acct_1/ws_1"))).toBeUndefined();
  });

  it("works in its project before that too, when its workspace is the one that is open", () => {
    const old = moved("old", "ws_1"), context = { workspace: "acct_1/ws_1", project: "p_1" };
    expect(chatScope(old, { context } as never)).toEqual({ workspace: "acct_1/ws_1", project: "p_2" });
    expect(chatScope(old, { context: { workspace: "acct_1/ws_7" } } as never)).toEqual({ workspace: "ws_1", project: "p_2" });
    expect(worksElsewhere(old, context)).toEqual({ workspace: "acct_1/ws_1", project: "p_2" });
    expect(placeToName({ workspace: "ws_1", project: "p_1" }, context)).toBeUndefined();
  });

  it("is matched by either spelling: the bots of a place, chats on one folder, a board that was chosen", () => {
    const bot = { id: "b", title: "B", updatedAt: 1, bot: true, projectWorkspace: "ws_1" } as never;
    expect(botInScope(bot, { workspace: "acct_1/ws_1" })).toBe(true);
    expect(botInScope(bot, { workspace: "acct_1/ws_2" })).toBe(false);
    expect(folderRivals({ id: "a", projectWorkspace: "acct_1/ws_1" }, [{ id: "b", title: "B", projectWorkspace: "ws_1" }], () => true)).toEqual([{ id: "b", title: "B" }]);
    const contexts = [{ workspace: "acct_1/ws_1", workspaceName: "Studio", projects: [{ id: "p_1", name: "Kitchen" }] }];
    expect(boardName({ ws: "ws_1", prj: "p_1" }, contexts)).toBe("the Kitchen project's board");
    expect(boardPicks(contexts)[1]?.board).toEqual({ ws: "acct_1/ws_1" });
  });
});

describe("the two spellings", () => {
  it("are one workspace, and the same bare id in two accounts is two", () => {
    expect([sameWorkspace("ws_1", "acct_1/ws_1"), sameWorkspace("acct_1/ws_1", "ws_1"), sameWorkspace("a/ws_1", "a/ws_1")]).toEqual([true, true, true]);
    expect([sameWorkspace("a/ws_1", "b/ws_1"), sameWorkspace("ws_1", "a/ws_2"), sameWorkspace("ws_1", undefined), sameWorkspace("local:a", "x/local:a")]).toEqual([false, false, false, false]);
    expect([workspaceIn("ws_1", "acct_1"), workspaceIn("acct_1/ws_1", "acct_1"), workspaceIn("local:home", undefined)]).toEqual(["acct_1/ws_1", "acct_1/ws_1", "local:home"]);
    expect(["ws_1", "a/ws_1", "local:home", "", undefined].map(lacksAccount)).toEqual([true, false, false, false, false]);
    expect([spelledAs("ws_1", "a/ws_1"), spelledAs("ws_1", "a/ws_2"), spelledAs(undefined, "a/ws_1")]).toEqual(["a/ws_1", "ws_1", undefined]);
  });
});
