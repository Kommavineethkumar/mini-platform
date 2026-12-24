// @vitest-environment happy-dom
// Where a bot can be made from before one exists: the Mail and Work buttons are in the header from the start, their
// pages say what they are for and offer to make a bot, and the chat list's Bots filter does the same when it is empty.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { closeMore, moreRow, pickMore } from "./headerMore";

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
  return { mini, data };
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
const sheet = (label: string) => document.querySelector<HTMLElement>(`.mini-sheet[aria-label="${label}"]`);
const click = async (el: Element | null | undefined) => {
  if (!el) throw new Error("Nothing to click");
  await act(async () => { (el as HTMLElement).click(); });
  await settle();
};


const pageButton = (name: string) => [...root.querySelectorAll<HTMLButtonElement>(".mini-empty button")].find((b) => b.textContent?.trim() === name);
const filter = (name: string) => [...root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((b) => b.textContent?.trim() === name && !b.closest("header"));
const listNote = () => one(".ag-list .mini-empty-panel");

async function start() {
  const c = new Controller(stub().mini as never, init);
  controllers.push(c);
  await c.load();
  await act(() => render(<Chat c={c} />, root));
  await settle();
  return c;
}

describe("Mail and Work before a bot exists", () => {
  it("are rows of the header's More menu from the start", async () => {
    await start();
    expect(await moreRow("Bot mail")).toBeTruthy();
    expect(await moreRow("Bot work")).toBeTruthy();
    await closeMore();
  });

  it("Mail says what it is for and offers to make a bot", async () => {
    await start();
    await pickMore("Bot mail");
    await settle();
    await vi.waitFor(() => { expect(one(".mini-empty .et")?.textContent?.trim()).toBe("No bots yet"); });
    expect(one(".mini-empty")?.textContent).toContain("mail");
    await click(pageButton("New bot"));
    expect(sheet("New bot")).not.toBeNull();
  });

  it("Work says what it is for and offers to make a bot", async () => {
    await start();
    await pickMore("Bot work");
    await settle();
    await vi.waitFor(() => { expect(one(".mini-empty .et")?.textContent?.trim() ?? "").toMatch(/^(No bots yet|Team work only)$/); });
    await click(pageButton("New bot"));
    expect(sheet("New bot")).not.toBeNull();
  });

  it("stay in the header's More menu once a bot exists", async () => {
    const c = await start();
    await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
    await settle();
    expect(await moreRow("Bot mail")).toBeTruthy();
    expect(await moreRow("Bot work")).toBeTruthy();
    await closeMore();
  });
});

describe("the chat list's Bots filter with no bot", () => {
  it("offers to make one, beside the way back to all chats", async () => {
    const c = await start();
    await act(async () => { await c.newChat(); await c.send("Hello"); });
    await vi.waitFor(() => expect(c.state.convs.length).toBeGreaterThan(0));
    await settle(60);
    await click(filter("Bots"));
    expect(listNote()?.textContent).toContain("No bots yet.");
    const actions = [...(listNote()?.querySelectorAll<HTMLButtonElement>("button") ?? [])].map((b) => b.textContent?.trim());
    expect(actions).toEqual(["New bot", "Show all chats"]);
    await click(listNote()?.querySelector<HTMLButtonElement>("button"));
    expect(sheet("New bot")).not.toBeNull();
  });

  it("offers nothing to make when the filter that is empty is not Bots", async () => {
    const c = await start();
    await act(async () => { await c.newChat(); await c.send("Hello"); });
    await vi.waitFor(() => expect(c.state.convs.length).toBeGreaterThan(0));
    await settle(60);
    const first = c.state.conv?.id;
    await act(async () => { await c.newChat(); await c.send("Hello again"); });
    await vi.waitFor(() => expect(c.state.convs.length).toBeGreaterThan(1));
    await settle(60);
    // Unread is there to choose while a chat is unread, and stays chosen once the last one has been read.
    expect(filter("Unread")).toBeUndefined();
    const mark = (unread: boolean) => act(() => { c.set({ convs: c.state.convs.map((x) => (x.id === first ? { ...x, unread } : x)) }); });
    await mark(true);
    await click([...root.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((b) => b.textContent?.trim().startsWith("Unread")));
    await mark(false);
    expect([...(listNote()?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim())).toEqual(["Show all chats"]);
  });
});
