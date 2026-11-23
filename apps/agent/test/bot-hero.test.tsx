// @vitest-environment happy-dom
// The screen shown when no chat is open, in the whole chat: once a bot exists it offers "Your bots" (each one's avatar
// in the state it is in now, with its name), the one active most recently first, and choosing one opens that bot's
// chat. With no bot the row is not there at all; past a handful it points at the Bots page for the rest.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotHealth } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { HERO_BOTS_MAX } from "../src/ui/bots/Home";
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
const click = async (el: Element | null | undefined) => {
  if (!el) throw new Error("Nothing to click");
  await act(async () => { (el as HTMLElement).click(); });
  await settle();
};

const all = <T extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];
const bots = () => one<HTMLButtonElement>('header button[aria-label="Bots"]');


/** A controller with the whole chat drawn, and no bot yet. */
async function start() {
  const c = new Controller(stub().mini as never, init);
  controllers.push(c);
  await c.load();
  await act(() => render(<Chat c={c} />, root));
  await settle();
  return c;
}

/** Makes a bot; returns its id. The chat it opens is left open. */
async function make(c: Controller, name: string, role = "Researcher") {
  await act(async () => { await c.createBot(name, role, "Be brief", { mode: "ask" }); });
  return c.state.conv?.id ?? "";
}

const row = () => one('.hero-bots[aria-label="Your bots"]');
const picks = () => all<HTMLButtonElement>(".hero-bots .hero-bot");
const names = () => picks().map((b) => b.querySelector(".hero-bot-name")?.textContent?.trim());

/** Says when a bot last ran, so the order has something to go on. */
const ranAt = (c: Controller, id: string, at: number) =>
  act(async () => { await c.store.modifyConversation(id, (cur) => { cur.botHealth = { ...cur.botHealth, lastRunAt: at } as BotHealth; }); });

/** Leaves the open chat for the screen with no chat open. */
const leave = async (c: Controller) => { await act(async () => { c.newChat(); }); await settle(60); };

describe("the empty chat screen's bots", () => {
  it("has no row when there is no bot", async () => {
    await start();
    expect(one(".ag-hero")).not.toBeNull();
    expect(row()).toBeNull();
  });

  it("offers each bot by avatar and name, the one active most recently first", async () => {
    const c = await start();
    const scout = await make(c, "Scout");
    const relay = await make(c, "Relay", "Escalations");
    const hawk = await make(c, "Hawk");
    await ranAt(c, scout, Date.now() - 60_000);
    await ranAt(c, relay, Date.now() - 5_000);
    await ranAt(c, hawk, Date.now() - 3_600_000);
    await leave(c);
    expect(one(".ag-hero")).not.toBeNull();
    expect(row()).not.toBeNull();
    expect(names()).toEqual(["Relay", "Scout", "Hawk"]);
    expect(picks().every((b) => b.querySelector(".mini-bot"))).toBe(true);
    expect(picks()[0]?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
  });

  it("says in words what each bot is doing, for someone who cannot see the avatar", async () => {
    const c = await start();
    await make(c, "Scout");
    await leave(c);
    expect(picks()[0]?.textContent).toContain("No runs yet");
    expect(picks()[0]?.getAttribute("title")).toBe("No runs yet");
  });

  it("opens the chosen bot's chat", async () => {
    const c = await start();
    const scout = await make(c, "Scout");
    await make(c, "Relay");
    await leave(c);
    expect(c.state.conv).toBeUndefined();
    await click(picks().find((b) => b.textContent?.includes("Scout")));
    await settle(60);
    expect(c.state.conv?.id).toBe(scout);
    expect(one(".ag-hero")).toBeNull();
    expect(one(".bot-presence-name")?.textContent).toBe("Scout");
  });

  it("leaves out a bot that was put away", async () => {
    const c = await start();
    const scout = await make(c, "Scout");
    await make(c, "Relay");
    await act(async () => { await c.store.modifyConversation(scout, (cur) => { cur.archived = true; }); });
    await leave(c);
    expect(names()).toEqual(["Relay"]);
  });

  it("shows a handful, and points at the Bots page for the rest", async () => {
    const c = await start();
    for (let i = 0; i <= HERO_BOTS_MAX; i++) await make(c, `Bot ${i + 1}`);
    await leave(c);
    expect(picks()).toHaveLength(HERO_BOTS_MAX);
    const more = all<HTMLButtonElement>(".hero-bots button").find((b) => b.textContent?.trim() === `All ${HERO_BOTS_MAX + 1} bots`);
    expect(more).toBeDefined();
    await click(more);
    expect(one(".bots-home")).not.toBeNull();
    expect(bots()?.getAttribute("aria-pressed")).toBe("true");
  });

  it("has no pointer to the rest when every bot fits", async () => {
    const c = await start();
    await make(c, "Scout");
    await leave(c);
    expect(all(".hero-bots button")).toHaveLength(1);
  });
});
