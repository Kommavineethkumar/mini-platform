// @vitest-environment happy-dom
// The Bots page, in the whole chat: its button is in the header whether or not a bot exists; with none it says what a
// bot is and offers to make one, blank or from a template; with some it shows one card per bot (the avatar in the
// bot's state, its name, its line, what it is doing and the last thing it said), in the roster's order, and a card
// opens that bot's chat.
import { botLook } from "@mini/kit";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotTrigger } from "../src/core/types";
import { Chat } from "../src/ui/Chat";
import { BOT_TEMPLATES, templateChoices, templateSeed } from "../src/ui/bots/draft";
import { Controller } from "../src/ui/controller";
import { moreOn, pickMore } from "./headerMore";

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

const all = <T extends Element = HTMLElement>(sel: string) => [...root.querySelectorAll<T>(sel)];
const text = (sel: string) => one(sel)?.textContent?.trim();
const button = (name: string) => all<HTMLButtonElement>(".bots-home button").find((b) => b.textContent?.trim() === name);
const names = () => all(".bots-card .bots-card-name").map((n) => n.textContent?.trim());

const TEMPLATES = templateChoices().filter((t) => t.kind !== "blank");
/** The button under the first few templates that shows the rest, or puts them away again. */
const moreTemplates = () => all<HTMLButtonElement>(".bots-templates button[aria-expanded]")[0];
const DAILY: BotTrigger = { id: "t1", kind: "schedule", label: "Morning", enabled: true, scheduleHint: "Weekdays at 09:00" } as BotTrigger;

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

describe("the Bots page with no bot yet", () => {
  it("is offered in the header's More menu before any bot exists", async () => {
    await start();
    expect(await moreOn("Bots")).toBe(false);
    await pickMore("Bots");
    await settle();
    expect(await moreOn("Bots")).toBe(true);
    expect(one(".bots-home")).not.toBeNull();
  });

  it("says what a bot is in one sentence, with New bot and the templates right there", async () => {
    await start();
    await pickMore("Bots");
    await settle();
    expect(all(".bots-card")).toHaveLength(0);
    expect(text(".bots-home .mini-empty .et")).toBe("No bots yet");
    const says = text(".bots-home .mini-empty .es") ?? "";
    expect(says).toMatch(/^A bot is /);
    expect(says.split(". ")).toHaveLength(1);
    expect(button("New bot")).toBeDefined();
    // The ones anyone could use lead; the rest are one press away.
    expect(all(".bots-template b").map((b) => b.textContent)).toEqual(["Morning briefing", "Research digest", "Board triage", "Standup and check-in prep"]);
    await click(moreTemplates());
    expect(all(".bots-template b").map((b) => b.textContent)).toEqual(TEMPLATES.map((t) => t.title));
    // A blueprint and an archetype share the name Morning briefing: it is listed once.
    const names = all(".bots-template b").map((b) => b.textContent?.trim().toLowerCase());
    expect(names.filter((n) => n === "morning briefing")).toHaveLength(1);
    expect(new Set(names).size).toBe(names.length);
    // A blueprint and the archetype of the same job are one choice too: the blueprint is listed, not both side by side.
    expect(names).toEqual(expect.arrayContaining(["board triage", "workspace health check", "build and test watchdog", "code reviewer", "research digest"]));
    for (const twin of ["board and inbox triage", "ci and build watchdog", "pr and diff reviewer", "research scout"]) expect(names).not.toContain(twin);
  });

  it("draws each template as the bot it makes: the orb drawn from the template's own seed, with no letter and no text", async () => {
    await start();
    await pickMore("Bots");
    await settle();
    await click(moreTemplates());
    const rows = all(".bots-template");
    expect(rows).toHaveLength(TEMPLATES.length);
    rows.forEach((row, i) => {
      const face = row.querySelector<HTMLElement>(".mini-bot");
      const t = TEMPLATES[i];
      expect(face?.className).toBe("mini-bot ag-orb");
      expect(face?.hasAttribute("data-plain")).toBe(false); // md: the kit's full orb
      expect(face?.style.getPropertyValue("--bot-h")).toBe(String(botLook(templateSeed(t?.id ?? "")).hue));
      expect(face?.querySelector(".mini-bot-glyph")).toBeNull();
      expect(face?.textContent ?? "").toBe("");
      expect(row.querySelector("b")?.textContent).toBe(t?.title);
    });
  });

  it("shows the rest of the templates on one press, moves the keyboard to the first of them, and puts them away again", async () => {
    await start();
    await pickMore("Bots");
    await settle();
    const more = moreTemplates();
    expect([more?.textContent?.trim(), more?.getAttribute("aria-expanded")]).toEqual([`Show ${TEMPLATES.length - 4} more templates`, "false"]);
    await click(more);
    expect(document.activeElement).toBe(all(".bots-template")[4]);
    expect([moreTemplates()?.textContent?.trim(), moreTemplates()?.getAttribute("aria-expanded")]).toEqual(["Show fewer templates", "true"]);
    await click(moreTemplates());
    expect(all(".bots-template")).toHaveLength(4);
  });

  it("opens the create flow blank from New bot", async () => {
    await start();
    await pickMore("Bots");
    await settle();
    await click(button("New bot"));
    expect(sheet("New bot")).not.toBeNull();
    expect(sheet("New bot")?.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-template")).toBe(BOT_TEMPLATES[0]?.id);
  });

  it("opens the create flow on a template that was picked", async () => {
    await start();
    await pickMore("Bots");
    await settle();
    const pick = TEMPLATES[1];
    if (!pick) throw new Error("no template");
    const row = one(`.bots-template[data-template="${pick.id}"] .mini-bot`)?.style.getPropertyValue("--bot-h");
    await click(one(`.bots-template[data-template="${pick.id}"]`));
    expect(sheet("New bot")?.querySelector('[role="radio"][aria-checked="true"]')?.getAttribute("data-template")).toBe(pick.id);
    // the bot it makes wears the face its row showed
    expect(row).toBeTruthy();
    expect(sheet("New bot")?.querySelector<HTMLElement>('[aria-label="Preview"] .bot-welcome .mini-bot')?.style.getPropertyValue("--bot-h")).toBe(row);
  });

  it("shows the bot that was just made in its own chat, and lists it on the page afterwards", async () => {
    const c = await start();
    await pickMore("Bots");
    await settle();
    await click(button("New bot"));
    await click([...(sheet("New bot")?.querySelectorAll<HTMLButtonElement>('[role="tablist"][aria-label="Steps"] [role="tab"]') ?? [])].find((b) => b.textContent?.trim() === "Identity"));
    const name = sheet("New bot")?.querySelector<HTMLInputElement>('[aria-label="Bot name"]');
    if (!name) throw new Error("no name field");
    await act(async () => { name.value = "Scout"; name.dispatchEvent(new Event("input", { bubbles: true })); });
    await click(inSheet("New bot", "Create bot"));
    // As long as making it takes, which on a busy computer is more than a moment.
    await vi.waitFor(async () => { await settle(); expect(sheet("New bot")).toBeNull(); }, 10_000);
    expect(c.state.conv?.title).toBe("Scout");
    expect(one(".bots-home")).toBeNull();
    expect(text(".bot-presence-name")).toBe("Scout");
    await pickMore("Bots");
    await settle();
    expect(names()).toEqual(["Scout"]);
  });
});

describe("the Bots page with bots", () => {
  it("shows one card per bot: its avatar, its name, its line, what it is doing and the last thing it said", async () => {
    const c = await start();
    const scout = await make(c, "Scout");
    await act(async () => { await c.store.modifyConversation(scout, (cur) => {
      cur.botIdentity = { ...cur.botIdentity, tagline: "Finds things out" };
      cur.history.push({ role: "user", content: "Any news?" }, { role: "assistant", content: "Two releases shipped today." });
    }); });
    await make(c, "Relay", "Escalations");
    await pickMore("Bots");
    await settle();
    await settle(60);
    expect(names()).toEqual(expect.arrayContaining(["Scout", "Relay"]));
    const card = all(".bots-card").find((x) => x.querySelector(".bots-card-name")?.textContent === "Scout");
    expect(card?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
    // The bot's own orb (40px: the kit's full orb from its seed), not a lettered disc.
    expect(card?.querySelector(".mini-bot")?.className).toBe("mini-bot ag-orb");
    expect(card?.querySelector(".mini-bot")?.hasAttribute("data-plain")).toBe(false);
    expect(card?.querySelector<HTMLElement>(".mini-bot")?.style.getPropertyValue("--bot-h")).toBe(String(botLook(scout).hue));
    expect(card?.querySelector(".bots-card-byline")?.textContent).toBe("Finds things out");
    expect(card?.querySelector(".bots-card-status")?.textContent).toBe("New");
    expect(card?.querySelector(".bots-card-said")?.textContent).toBe("Two releases shipped today.");
    const relay = all(".bots-card").find((x) => x.querySelector(".bots-card-name")?.textContent === "Relay");
    expect(relay?.querySelector(".bots-card-byline")?.textContent).toBe("Escalations");
    expect(relay?.querySelector(".bots-card-said")).toBeNull();
  });

  it("no longer says what a bot is, and keeps New bot and the templates under the cards", async () => {
    const c = await start();
    await make(c, "Scout");
    await pickMore("Bots");
    await settle();
    await settle(60);
    expect(one(".bots-home .mini-empty")).toBeNull();
    expect(button("New bot")).toBeDefined();
    expect(all(".bots-template")).toHaveLength(4);
    const order = all(".bots-home > *").map((x) => x.className.split(" ")[0]);
    expect(order.indexOf("bots-roster")).toBeLessThan(order.indexOf("bots-templates"));
  });

  it("says when a bot runs next, and that one whose triggers are all off is paused", async () => {
    const c = await start();
    const scout = await make(c, "Scout");
    const relay = await make(c, "Relay");
    // The open chat stands in for its own stored record, so a third bot is the one left open.
    await make(c, "Other");
    await act(async () => {
      await c.store.modifyConversation(scout, (cur) => { cur.botTriggers = [DAILY]; });
      await c.store.modifyConversation(relay, (cur) => { cur.botTriggers = [{ ...DAILY, enabled: false }]; });
    });
    await pickMore("Bots");
    await settle();
    await settle(60);
    const status = (name: string) => all(".bots-card").find((x) => x.querySelector(".bots-card-name")?.textContent === name);
    expect(status("Scout")?.querySelector(".bots-card-status")?.textContent).toMatch(/^Next run /);
    expect(status("Relay")?.querySelector(".bots-card-status")?.textContent).toBe("Paused: its triggers are off");
    expect(status("Relay")?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("paused");
  });

  it("puts a bot that is working ahead of one at rest, with its avatar working", async () => {
    const c = await start();
    const scout = await make(c, "Scout");
    await make(c, "Relay");
    await act(async () => { c.set({ sessions: { ...c.state.sessions, [scout]: { ...(c.state.sessions[scout] ?? c.state.session), running: true } } }); });
    await pickMore("Bots");
    await settle();
    await settle(60);
    expect(names()).toEqual(["Scout", "Relay"]);
    expect(one(".bots-card .mini-bot")?.getAttribute("data-state")).not.toBe("idle");
  });

  it("opens a bot's chat from its card, and leaves the page", async () => {
    const c = await start();
    const scout = await make(c, "Scout");
    await make(c, "Relay");
    await pickMore("Bots");
    await settle();
    await settle(60);
    await click(all(".bots-card").find((x) => x.querySelector(".bots-card-name")?.textContent === "Scout")?.querySelector("button"));
    await settle(60);
    expect(c.state.conv?.id).toBe(scout);
    expect(one(".bots-home")).toBeNull();
    expect(await moreOn("Bots")).toBe(false);
  });

  it("goes back to the chat when its More row is picked again", async () => {
    const c = await start();
    await make(c, "Scout");
    await pickMore("Bots");
    await settle();
    expect(one(".bots-home")).not.toBeNull();
    await pickMore("Bots");
    await settle();
    expect(one(".bots-home")).toBeNull();
    expect(text(".bot-presence-name")).toBe("Scout");
  });
});
