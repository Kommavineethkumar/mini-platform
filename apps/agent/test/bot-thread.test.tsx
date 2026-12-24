// @vitest-environment happy-dom
// The bot's own chat in a real DOM: an empty chat that introduces the bot (large avatar, name, tagline, its greeting
// as the opening bubble, its starters as buttons that send), its avatar and name beside its turns, a working row that
// says what it is doing, errors that name it, and a composer addressed to it. A plain chat has none of these.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotIdentity } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { BotFace } from "../src/ui/BotFace";
import { Controller } from "../src/ui/controller";
import { RunBody } from "../src/ui/parts";

/** A host whose model answers "On it." once `hold` lets it (open by default). */
function stub() {
  const data = new Map<string, unknown>();
  const hold: { wait: Promise<void> } = { wait: Promise.resolve() };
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
    capStream: async function* () { await hold.wait; yield { type: "text", text: "On it." }; yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, hold };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  vi.restoreAllMocks();
});

const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const one = <T extends Element = HTMLElement>(sel: string) => root.querySelector<T>(sel);
const all = <T extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];
const text = (sel: string) => one(sel)?.textContent?.trim();

/** A controller with the bot Scout open, given this identity, and the whole chat drawn. */
async function scout(identity?: BotIdentity) {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
  const id = c.state.conv?.id ?? "";
  if (identity) {
    await c.store.updateConversation(id, { botIdentity: identity });
    await act(async () => { await c.open(id); });
  }
  await act(() => render(<Chat c={c} />, root));
  await settle();
  return { c, id, ...s };
}

/** A controller with no bot and no chat open, and the whole chat drawn. */
async function plain() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(() => render(<Chat c={c} />, root));
  await settle();
  return { c, ...s };
}

const said = async (c: Controller, words: string) => {
  await act(async () => { await c.send(words); });
  await settle(60);
};

describe("A bot's empty chat introduces it", () => {
  it("shows the bot large, with its name, its tagline, its greeting as the opening bubble and its starters as buttons", async () => {
    await scout({ tagline: "Finds things out", greeting: "Hello. What should I look into?", starters: ["Find the latest release notes", "Summarize my inbox"] });
    const face = one(".bot-welcome .mini-bot");
    expect(face?.style.getPropertyValue("--bot-size")).toBe("64px");
    expect(text(".bot-welcome-name")).toBe("Scout");
    expect(text(".bot-welcome-tagline")).toBe("Finds things out");
    expect(text(".bot-welcome .msg-agent")).toBe("Hello. What should I look into?");
    expect(all<HTMLButtonElement>(".bot-starters button").map((b) => b.textContent?.trim())).toEqual(["Find the latest release notes", "Summarize my inbox"]);
    expect(one(".bot-starters")?.getAttribute("aria-label")).toBe("Ways to start with Scout");
  });

  it("sends the starter that is chosen, and the introduction gives way to the conversation", async () => {
    const { c } = await scout({ greeting: "Hello.", starters: ["Summarize my inbox"] });
    await act(() => { all<HTMLButtonElement>(".bot-starters button")[0]?.click(); });
    await vi.waitFor(() => {
      expect(c.state.conv?.items[0]).toMatchObject({ kind: "user", text: "Summarize my inbox" });
      expect(one(".bot-welcome")).toBeNull();
      expect(text(".msg-agent")).toBe("On it.");
    });
  });

  it("with no greeting and no starters still shows the avatar, the name and what the bot is for", async () => {
    await scout();
    expect(one(".bot-welcome .mini-bot")).not.toBeNull();
    expect(text(".bot-welcome-name")).toBe("Scout");
    expect(text(".bot-welcome-tagline")).toBe("Researcher");
    expect(one(".bot-welcome .msg-agent")).toBeNull();
    expect(one(".bot-starters")).toBeNull();
  });

  it("leaves out a greeting and starters that are only spaces", async () => {
    await scout({ greeting: "   ", starters: [" ", "Check the build"] });
    expect(one(".bot-welcome .msg-agent")).toBeNull();
    expect(all(".bot-starters button").map((b) => b.textContent?.trim())).toEqual(["Check the build"]);
  });
});

describe("A bot's turns are its own", () => {
  it("puts its avatar and name once before its reply", async () => {
    const { c } = await scout();
    await said(c, "Hello");
    expect(all(".bot-turn")).toHaveLength(1);
    expect(text(".bot-turn")).toBe("Scout");
    expect(one(".bot-turn .mini-bot")?.getAttribute("data-state")).toBe("idle");
    await said(c, "And again");
    expect(all(".bot-turn")).toHaveLength(2);
    // The name comes before the reply it belongs to.
    const thread = one(".ag-thread");
    const order = [...(thread?.querySelectorAll(".bot-turn, .msg-agent, .msg-user") ?? [])].map((el) => el.className.split(" ")[0]);
    expect(order).toEqual(["msg-user", "bot-turn", "msg-agent", "msg-user", "bot-turn", "msg-agent"]);
  });

  it("shows its avatar in its live state and what it is doing in words while it works", async () => {
    const { c, hold } = await scout();
    let release = () => {};
    hold.wait = new Promise<void>((r) => { release = r; });
    await act(async () => { void c.send("Hello"); await new Promise((r) => setTimeout(r, 40)); });
    const row = one(".run-working");
    // Said once by the chat's announcer: the row itself, with its clock, is not a live region.
    expect(row?.hasAttribute("role")).toBe(false);
    expect(one("[data-run-said]")?.textContent).toBe("Scout is working.");
    expect(row?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("thinking");
    expect(row?.textContent).toContain("Thinking");
    release();
    await settle(80);
    expect(one(".run-working")).toBeNull();
    expect(text(".msg-agent")).toBe("On it.");
  });

  it("names the bot when its run fails", async () => {
    const { c } = await scout();
    await said(c, "Hello");
    const run = Object.values(c.state.runs)[0];
    if (!run) throw new Error("No run to fail");
    const failed = { ...run, status: "error" as const, error: "the model went away" };
    const host = document.createElement("div");
    root.append(host);
    await act(() => render(<RunBody run={failed} c={c} by={{ name: "Scout", face: <BotFace s={c.state} bot={{ id: "x" }} />, line: "Last run failed" }} />, host));
    expect(host.textContent).toContain("Scout's run failed: the model went away");
    await act(() => render(<RunBody run={failed} c={c} />, host));
    expect(host.textContent).toContain("The run failed: the model went away");
    await act(() => render(null, host));
  });

  it("addresses the composer to the bot", async () => {
    await scout();
    const box = one<HTMLTextAreaElement>("#ag-input");
    expect(box?.getAttribute("placeholder")).toBe("Message Scout");
    expect(text('label[for="ag-input"]')).toBe("Message Scout");
  });
});

describe("A plain chat is unchanged", () => {
  it("has no introduction, no name on its turns, and the composer's own words", async () => {
    const { c } = await plain();
    expect(text('label[for="ag-input"]')).toBe("Message the agent");
    await said(c, "Hello");
    expect(c.state.conv?.bot).toBeFalsy();
    expect(text(".msg-agent")).toBe("On it.");
    expect(one(".bot-welcome")).toBeNull();
    expect(all(".bot-turn")).toHaveLength(0);
    expect(one<HTMLTextAreaElement>("#ag-input")?.getAttribute("placeholder")).not.toContain("Message ");
  });

  it("keeps the spinner on its working row", async () => {
    const { c, hold } = await plain();
    let release = () => {};
    hold.wait = new Promise<void>((r) => { release = r; });
    await act(async () => { void c.send("Hello"); await new Promise((r) => setTimeout(r, 40)); });
    expect(one(".run-working .mini-bot")).toBeNull();
    expect(one(".run-working")?.textContent).toContain("Thinking…");
    release();
    await settle(80);
  });
});
