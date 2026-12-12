// @vitest-environment happy-dom
// Where a bot's profile opens from, in the whole chat: its avatar and name in the header, in the introduction of an
// empty chat and beside its turns. And where the profile's Edit leads: the settings of that bot, in that bot's chat.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { BotTurn, BotWelcome } from "../src/ui/bots/Thread";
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
const inSheet = (label: string, text: string) => [...(sheet(label)?.querySelectorAll<HTMLButtonElement>("button") ?? [])].find((b) => b.textContent?.trim() === text);

/** A controller with two bots, Relay and then Scout (the open chat), and the whole chat drawn. */
async function setup() {
  const c = new Controller(stub().mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Relay", "Escalations", "Hand things on", { mode: "ask" }); });
  const relay = c.state.conv?.id ?? "";
  await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
  const scout = c.state.conv?.id ?? "";
  await act(() => render(<Chat c={c} />, root));
  await settle();
  return { c, relay, scout };
}

describe("where a bot's profile opens from", () => {
  it("opens from the avatar and name in the bot's header, which still shows what the bot is doing", async () => {
    await setup();
    const who = one<HTMLButtonElement>(".bot-presence button.bot-who");
    expect(who?.querySelector(".mini-bot")).not.toBeNull();
    expect(who?.querySelector(".bot-presence-name")?.textContent).toBe("Scout");
    expect(who?.querySelector(".bot-presence-state")?.textContent).toBe("No runs yet");
    expect(who?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(who?.getAttribute("title")).toBe("Scout's profile");
    expect(sheet("Scout: profile")).toBeNull();
    await click(who);
    expect(sheet("Scout: profile")).not.toBeNull();
  });

  it("opens from the introduction of an empty chat", async () => {
    await setup();
    const who = one<HTMLButtonElement>("button.bot-welcome-id");
    expect(who?.querySelector(".bot-welcome-name")?.textContent).toBe("Scout");
    await click(who);
    expect(sheet("Scout: profile")).not.toBeNull();
  });

  it("opens from the avatar and name beside the bot's turn", async () => {
    const { c } = await setup();
    await act(async () => { await c.send("Hello"); });
    // The turn is drawn once the run's item lands, which takes longer under load than any fixed wait: poll for it.
    for (let i = 0; i < 100 && !one("button.bot-turn"); i++) await settle(30);
    const who = one<HTMLButtonElement>("button.bot-turn");
    expect(who?.textContent?.trim()).toBe("Scout");
    await click(who);
    expect(sheet("Scout: profile")).not.toBeNull();
  });

  it("is not offered where there is no profile to open (a bot that does not exist yet)", async () => {
    const { c } = await setup();
    const conv = c.state.conv;
    if (!conv) throw new Error("No bot is open");
    await act(() => render(<><BotWelcome s={c.state} conv={conv} onSend={() => {}} /><BotTurn s={c.state} conv={conv} /></>, root));
    expect(one(".bot-welcome-id")?.tagName).toBe("DIV");
    expect(one(".bot-turn")?.tagName).toBe("DIV");
    expect(one("button.bot-who")).toBeNull();
  });
});

describe("Edit, from a bot's profile", () => {
  it("opens the settings of the bot whose chat is open", async () => {
    const { c, scout } = await setup();
    await click(one(".bot-presence button.bot-who"));
    await click(inSheet("Scout: profile", "Edit"));
    expect(sheet("Scout: profile")).toBeNull();
    expect(sheet("Bot settings")).not.toBeNull();
    expect(c.state.conv?.id).toBe(scout);
  });

  it("for another bot, opens that bot's chat with its settings; opening a different chat closes them", async () => {
    const { c, relay, scout } = await setup();
    await act(() => c.openBotProfile(relay));
    await settle();
    await click(inSheet("Relay: profile", "Edit"));
    await settle(60);
    expect(c.state.conv?.id).toBe(relay);
    expect(sheet("Bot settings")?.textContent).toContain("Relay");
    await act(async () => { await c.open(scout); });
    await settle();
    expect(sheet("Bot settings")).toBeNull();
  });

  it("opens nothing when the other bot is gone by then", async () => {
    const { c, relay, scout } = await setup();
    await act(() => c.openBotProfile(relay));
    await settle();
    const edit = inSheet("Relay: profile", "Edit");
    await c.store.deleteConversation(relay);
    await click(edit);
    await settle(60);
    expect(c.state.conv?.id).toBe(scout);
    expect(sheet("Bot settings")).toBeNull();
    // Nothing is left waiting to open over the next chat either.
    await act(async () => { await c.open(scout); });
    await settle();
    expect(sheet("Bot settings")).toBeNull();
  });
});
