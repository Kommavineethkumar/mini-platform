// Round two hundred and sixty-one: `sidebar.activate` answers `opened: false` for a chat that is not there, so the shell's Kin
// ("Open the chat that found it", ui/shell/src/frame/sidebar/kinFoundChat.ts `openFoundChat`) can say "… is no longer in the
// Agent". Round two hundred and fifty-eight found the Agent answered `opened: true` for any id. The chat is looked for before it
// is opened, never read from `open`'s own result (false too when the person moved to another chat meanwhile). Every case runs
// the real handler `publishSidebar` registers, over the Agent's real store.
import { describe, expect, it } from "vitest";
import { AgentStore, MemoryKv } from "../src/core/store";
import type { Conversation, ConversationSummary } from "../src/core/types";
import { chatThere, publishSidebar } from "../src/ui/sidebar";

const conv = (id: string, at = 1): Conversation => ({ id, title: `Chat ${id}`, items: [], history: [], createdAt: at, updatedAt: at }) as Conversation;
const summary = (id: string): ConversationSummary => ({ id, title: `Chat ${id}`, updatedAt: 1 }) as ConversationSummary;

/** Storage whose reads, or deletes, can be made to fail. */
class FlakyKv extends MemoryKv {
  failGet = false;
  failDelete = false;
  override async get<T>(key: string): Promise<T | undefined> {
    if (this.failGet) throw new Error("storage offline");
    return super.get<T>(key);
  }
  override async delete(key: string): Promise<void> {
    if (this.failDelete) throw new Error("storage offline");
    return super.delete(key);
  }
}

/** The real `sidebar.activate` handler over a view that lists `listed`, with `open` answering `opens`. */
function harness(kv: FlakyKv, listed: string[], opens = true) {
  const handlers: Record<string, (e: { id: string }) => Promise<unknown>> = {};
  const mini = { sidebar: { set: async () => {}, on: (name: string, h: (e: { id: string }) => Promise<unknown>) => { handlers[name] = h; return () => {}; } } };
  const opened: string[] = [];
  const c = {
    state: { convs: listed.map(summary), runs: {} },
    store: new AgentStore(kv),
    runningConversations: () => new Set(),
    subscribe: () => () => {},
    open: async (id: string) => { opened.push(id); return opens; },
  };
  const stop = publishSidebar(mini as never, c as never);
  const activate = async (id: string) => {
    const h = handlers.activate;
    if (!h) throw new Error("no activate handler");
    return h({ id });
  };
  return { activate, opened, stop, c };
}

describe("sidebar.activate says whether the chat is there (round two hundred and sixty-one)", () => {
  it("opens a chat the view lists and answers opened", async () => {
    const kv = new FlakyKv();
    await new AgentStore(kv).saveConversation(conv("c1"));
    const h = harness(kv, ["c1"]);
    expect(await h.activate("c1")).toEqual({ opened: true });
    expect(h.opened).toEqual(["c1"]);
    h.stop();
  });

  it("brings the open chat back from behind another page, and leaves that page alone when the chat did not open", async () => {
    const kv = new FlakyKv();
    await new AgentStore(kv).saveConversation(conv("c1"));
    const h = harness(kv, ["c1"]);
    let left = 0;
    Object.assign(h.c, { leavePage: () => { left++; } });
    await h.activate("c1");
    expect(left).toBe(0);
    Object.assign(h.c.state, { conv: { id: "c1" } });
    await h.activate("c1");
    expect(left).toBe(1);
    h.stop();
  });

  it("answers opened: false for a chat that never was, and opens nothing", async () => {
    const h = harness(new FlakyKv(), ["c1"]);
    expect(await h.activate("c_gone")).toEqual({ opened: false });
    expect(h.opened).toEqual([]);
    h.stop();
  });

  it("answers opened: false for a chat deleted in another view, though this view still lists it", async () => {
    const kv = new FlakyKv();
    await new AgentStore(kv).saveConversation(conv("c1"));
    const h = harness(kv, ["c1"]);
    await new AgentStore(kv).deleteConversation("c1");
    expect(h.c.state.convs.map((x) => x.id)).toEqual(["c1"]);
    expect(await h.activate("c1")).toEqual({ opened: false });
    expect(h.opened).toEqual([]);
    h.stop();
  });

  it("opens a stored chat this view does not list yet (made in another view)", async () => {
    const kv = new FlakyKv();
    await new AgentStore(kv).saveConversation(conv("c2"));
    const h = harness(kv, []);
    expect(await h.activate("c2")).toEqual({ opened: true });
    expect(h.opened).toEqual(["c2"]);
    h.stop();
  });

  it("a deletion that stopped part way leaves a listed chat to open, and an unlisted one gone", async () => {
    const kv = new FlakyKv();
    const store = new AgentStore(kv);
    await store.saveConversation(conv("c3"));
    kv.failDelete = true;
    await expect(store.deleteConversation("c3")).rejects.toThrow("storage offline");
    kv.failDelete = false;
    expect(await store.deletionState("c3")).toBe("pending");
    const listed = harness(kv, ["c3"]);
    expect(await listed.activate("c3")).toEqual({ opened: true });
    expect(listed.opened).toEqual(["c3"]);
    listed.stop();
    const unlisted = harness(kv, []);
    expect(await unlisted.activate("c3")).toEqual({ opened: false });
    expect(unlisted.opened).toEqual([]);
    unlisted.stop();
  });

  it("asks before opening: the answer is not `open`'s own, which is false when another chat opened meanwhile", async () => {
    const kv = new FlakyKv();
    await new AgentStore(kv).saveConversation(conv("c1"));
    const h = harness(kv, ["c1"], false);
    expect(await h.activate("c1")).toEqual({ opened: true });
    expect(h.opened).toEqual(["c1"]);
    h.stop();
  });

  it("opens as before when storage cannot be read, rather than calling the chat gone", async () => {
    const kv = new FlakyKv();
    await new AgentStore(kv).saveConversation(conv("c1"));
    const h = harness(kv, ["c1"]);
    kv.failGet = true;
    expect(await h.activate("c1")).toEqual({ opened: true });
    expect(await h.activate("c_unlisted")).toEqual({ opened: true });
    expect(h.opened).toEqual(["c1", "c_unlisted"]);
    expect(await chatThere(h.c as never, "c1")).toBeNull();
    h.stop();
  });

  it("answers only whether it opened: no path, note id or title crosses", async () => {
    const kv = new FlakyKv();
    await new AgentStore(kv).saveConversation(conv("c1"));
    const h = harness(kv, ["c1"]);
    expect(Object.keys((await h.activate("c1")) as object)).toEqual(["opened"]);
    expect(Object.keys((await h.activate("c_gone")) as object)).toEqual(["opened"]);
    h.stop();
  });
});
