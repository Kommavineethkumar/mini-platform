// @vitest-environment happy-dom
// A bot's profile in a real DOM: the sheet the controller opens on any bot (who it is, what it can do, what makes it
// run, how it is doing) and its three ways on: Chat, Edit, Open bot settings.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BotTrigger } from "../src/core/types";
import { BotProfileModal } from "../src/ui/bots/ProfileSheet";
import { BotStudioModal } from "../src/ui/BotStudio";
import { useCtl } from "../src/ui/common";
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
const sheet = () => document.querySelector<HTMLElement>(".mini-sheet");
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>(".mini-sheet button")].find((b) => b.textContent?.trim() === text);
const click = async (el: HTMLElement | undefined) => {
  if (!el) throw new Error("Nothing to click");
  await act(() => { el.click(); });
};
/** The lines of one of the profile's sections, by the section's name. */
const lines = (section: string) => [...document.querySelectorAll<HTMLElement>(`.mini-sheet section[aria-label="${section}"] li`)].map((li) => li.textContent?.trim());

const MORNING = { id: "t1", kind: "schedule", label: "Morning", enabled: true, scheduleHint: "weekdays at 09:00" } as BotTrigger;

/**
 * A controller with two bots: Relay (with a trigger), then Scout (the open chat, with a tagline and an about). The
 * profile is mounted as the chat mounts it; `edits` holds the bots "Edit" was chosen for.
 */
async function setup(surface: "profile" | "studio" = "profile") {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Relay", "Escalations"); });
  const relay = c.state.conv?.id ?? "";
  await c.store.modifyConversation(relay, (cur) => { cur.botTriggers = [MORNING]; });
  await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask", identity: { tagline: "Finds things out", about: "Reads the release notes every morning." } }); });
  const scout = c.state.conv?.id ?? "";
  const edits: string[] = [];
  const Host = () => {
    const state = useCtl(c);
    return surface === "profile"
      ? <BotProfileModal c={c} s={state} onEdit={(id) => { edits.push(id); }} />
      : <BotStudioModal c={c} s={state} />;
  };
  await act(() => render(<Host />, root));
  return { c, relay, scout, edits };
}

const openProfile = async (c: Controller, id: string) => {
  await act(() => { c.openBotProfile(id); });
  await settle();
};

describe("A bot's profile", () => {
  it("is closed until it is asked for, and opens as a modal sheet named for the bot", async () => {
    const { c, scout } = await setup();
    expect(sheet()).toBeNull();
    await openProfile(c, scout);
    expect(sheet()?.getAttribute("role")).toBe("dialog");
    expect(sheet()?.getAttribute("aria-modal")).toBe("true");
    expect(sheet()?.getAttribute("aria-label")).toBe("Scout: profile");
  });

  it("shows who the bot is: its avatar, large and in its state, its name, its tagline and its about", async () => {
    const { c, scout } = await setup();
    await openProfile(c, scout);
    const who = sheet()?.querySelector<HTMLElement>(".bot-profile-id");
    expect(who?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
    expect(who?.querySelector(".mini-bot")?.hasAttribute("data-hero")).toBe(true);
    expect(who?.querySelector(".bot-profile-name")?.textContent).toBe("Scout");
    expect(who?.querySelector(".bot-profile-tagline")?.textContent).toBe("Finds things out");
    expect(sheet()?.querySelector(".bot-profile-about")?.textContent).toBe("Reads the release notes every morning.");
  });

  it("says what it can do, what makes it run and how it is doing, in words", async () => {
    const { c, scout } = await setup();
    await openProfile(c, scout);
    expect(lines("What it can do")).toEqual(["Asks you before it changes anything.", "Works in any app."]);
    expect(lines("What makes it run")).toEqual(["Only when you message it."]);
    expect(lines("How it is doing")).toEqual(["No runs yet"]);
  });

  it("lists the routines of the bot whose chat is open, and never lends them to another bot", async () => {
    const { c, relay, scout } = await setup();
    await act(() => { c.set({ routines: { convId: scout, loading: false, available: true, list: [{ id: "r1", label: "Digest", enabled: true, describe: "Every 15 minutes" }] } }); });
    await openProfile(c, scout);
    expect(lines("What makes it run")).toEqual(["Every 15 minutes"]);
    await openProfile(c, relay);
    expect(lines("What makes it run")).toEqual(["Weekdays at 09:00"]);
  });

  it("reads a bot whose chat is not open from where it is kept, and leaves out an about it does not have", async () => {
    const { c, relay } = await setup();
    await openProfile(c, relay);
    expect(sheet()?.getAttribute("aria-label")).toBe("Relay: profile");
    expect(sheet()?.querySelector(".bot-profile-name")?.textContent).toBe("Relay");
    expect(sheet()?.querySelector(".bot-profile-tagline")?.textContent).toBe("Escalations");
    expect(sheet()?.querySelector(".bot-profile-about")).toBeNull();
    expect(lines("What makes it run")).toEqual(["Weekdays at 09:00"]);
  });

  it("closes from its Close button", async () => {
    const { c, scout } = await setup();
    await openProfile(c, scout);
    await click(sheet()?.querySelector<HTMLButtonElement>('button[aria-label="Close"]') ?? undefined);
    expect(sheet()).toBeNull();
    expect(c.state.profileBotId).toBeUndefined();
  });

  it("Chat opens that bot's chat and closes the profile", async () => {
    const { c, relay, scout } = await setup();
    expect(c.state.conv?.id).toBe(scout);
    await openProfile(c, relay);
    await click(button("Chat"));
    await settle();
    expect(c.state.conv?.id).toBe(relay);
    expect(sheet()).toBeNull();
  });

  it("Edit hands the bot to whoever owns its settings, and closes the profile", async () => {
    const { c, relay, edits } = await setup();
    await openProfile(c, relay);
    await click(button("Edit"));
    expect(edits).toEqual([relay]);
    expect(sheet()).toBeNull();
  });

  it("Open bot settings opens the Studio on that bot, and closes the profile", async () => {
    const { c, relay } = await setup();
    await openProfile(c, relay);
    await click(button("Open bot settings"));
    expect(c.state.studioOpen).toBe(true);
    expect(c.state.studioBotId).toBe(relay);
    expect(c.state.profileBotId).toBeUndefined();
  });

  it.each([
    ["profile", "recovered"], ["studio", "recovered"],
    ["profile", "late recovery"], ["studio", "late failure"],
  ] as const)("retries an unreadable bot only in its selected %s (%s)", async (surface, outcome) => {
    const { c, relay, scout } = await setup(surface);
    const record = await c.store.getConversation(relay);
    const read = vi.spyOn(c.store, "getConversation").mockRejectedValueOnce(new Error("Synthetic read failed"));
    const save = vi.spyOn(c.store, "saveConversation");
    const model = vi.spyOn(c.mini, "capStream");
    const launch = (id: string) => surface === "profile" ? c.openBotProfile(id) : c.openBotStudio(id);
    const visible = () => surface === "profile" ? sheet()?.querySelector(".bot-profile-name")?.textContent
      : sheet()?.querySelector('.bs-tabs [role="tablist"]')?.getAttribute("aria-label")?.split(":")[0];
    await act(() => launch(relay));
    await settle();
    expect(sheet()?.textContent).not.toContain("This bot no longer exists.");
    expect(sheet()?.querySelector('[role="alert"]')?.textContent ?? "").toContain("Could not load this bot.");
    expect(visible()).toBeUndefined();

    let finish!: (value: typeof record) => void;
    let fail!: (error: Error) => void;
    const held = new Promise<typeof record>((resolve, reject) => { finish = resolve; fail = reject; });
    read.mockReturnValueOnce(held);
    const count = read.mock.calls.length;
    const retry = button("Retry");
    if (!retry) throw new Error("Missing retry");
    await act(() => { retry.click(); retry.click(); });
    await vi.waitFor(() => expect(read.mock.calls.slice(count)).toEqual([[relay]]));
    expect(sheet()?.textContent).toContain("Loading…");
    expect(sheet()?.textContent).not.toContain("This bot no longer exists.");
    if (outcome !== "recovered") {
      await act(() => launch(scout));
      await vi.waitFor(() => expect(visible()).toBe("Scout"));
      await act(() => retry.click());
    }
    await act(async () => {
      if (outcome === "late failure") fail(new Error("Late old failure"));
      else finish(record);
      await held.catch(() => undefined);
    });
    await vi.waitFor(() => expect(visible()).toBe(outcome === "recovered" ? "Relay" : "Scout"));
    expect(sheet()?.textContent).not.toContain("Could not load this bot.");
    expect(read.mock.calls.slice(count)).toEqual([[relay]]);
    expect(c.state.conv?.id).toBe(scout);
    expect(save).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });

  it("says so when the bot is gone, and offers nothing to do with it", async () => {
    const { c } = await setup();
    await openProfile(c, "conv_missing");
    expect(sheet()?.querySelector('[role="status"]')?.textContent).toBe("This bot no longer exists.");
    expect(button("Chat")).toBeUndefined();
    expect(button("Edit")).toBeUndefined();
    expect(button("Open bot settings")).toBeUndefined();
  });
});
