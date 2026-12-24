// @vitest-environment happy-dom
// The bot's header in a real DOM: who it is (avatar, name, tagline), what it is doing in words, and its one menu (Start
// fresh, Edit profile, Open bot settings, Duplicate, Export, Delete). Deleting names the bot, from the header and from the
// chat list. Start fresh itself is in bot-past-chats.test.tsx.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ConversationSummary } from "../src/core/types";
import { BotHeader } from "../src/ui/bots/Header";
import { Chat } from "../src/ui/Chat";
import { DeleteConfirm } from "../src/ui/DeleteConfirm";
import { useCtl } from "../src/ui/common";
import { Controller } from "../src/ui/controller";

function stub() {
  const data = new Map<string, unknown>();
  const toasts: string[] = [];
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
    ui: { setTitle() {}, island() {}, toast(t: string) { toasts.push(t); }, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
  return { mini, data, toasts };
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

describe("calling a bot", () => {
  it("offers Call beside the name only with a Voice that can, and rings that bot", async () => {
    const calls: unknown[][] = [];
    const { c, mini, id } = await setup();
    await act(() => render(<BotHeader c={c} s={c.state} conv={c.state.conv!} onEdit={() => {}} />, root));
    expect(root.querySelector('button[aria-label="Call Scout"]')).toBeNull();
    await act(() => render(null, root));
    (mini as { link?: unknown }).link = { consume: () => ({ status: { state: "up", peer: { features: ["calls"] } }, on: () => () => {}, call: async (...a: unknown[]) => { calls.push(a); }, close() {} }) };
    await act(() => render(<BotHeader c={c} s={c.state} conv={c.state.conv!} onEdit={() => {}} />, root));
    await act(async () => { root.querySelector<HTMLButtonElement>('button[aria-label="Call Scout"]')!.click(); });
    expect(calls).toEqual([["start", { source: "agent", call: { id, title: "Scout", kind: "bot" } }]]);
  });
});

/** A controller with two bots: Relay, then Scout (the open chat). */
async function setup() {
  const s = stub();
  const c = new Controller(s.mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Relay", "Escalations"); });
  await act(async () => { await c.createBot("Scout", "Researcher", "Be brief", { mode: "ask" }); });
  return { c, ...s, id: c.state.conv?.id ?? "" };
}

const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const all = <T extends Element = HTMLElement>(sel: string) => [...document.querySelectorAll<T>(sel)];
const button = (text: string) => all<HTMLButtonElement>("button").find((b) => b.textContent?.trim() === text);
const items = () => all<HTMLButtonElement>('[role="menu"][aria-label="More for Scout"] [role="menuitem"]');
const item = (text: string) => items().find((b) => b.textContent?.trim() === text);
const click = async (el: HTMLElement | undefined) => {
  if (!el) throw new Error("Nothing to click");
  await act(() => { el.click(); });
};

/** The header alone, over a live controller. `edits` counts the times "Edit profile" was chosen. */
async function header(c: Controller) {
  const edits = { n: 0 };
  const Head = () => {
    const s = useCtl(c);
    return s.conv?.bot ? <BotHeader c={c} s={s} conv={s.conv} onEdit={() => { edits.n++; }} /> : null;
  };
  await act(() => render(<Head />, root));
  return edits;
}
const openMenu = () => click(root.querySelector<HTMLButtonElement>('.bot-presence button[aria-label="More for Scout"]') ?? undefined);

describe("The bot's header: who it is and what it is doing", () => {
  it("shows the avatar, the name, the role while there is no tagline, and the state in words", async () => {
    const { c } = await setup();
    await header(c);
    const head = root.querySelector<HTMLElement>(".bot-presence");
    expect(head?.querySelector(".mini-bot")?.getAttribute("data-state")).toBe("idle");
    expect(head?.querySelector(".bot-presence-name")?.textContent).toBe("Scout");
    expect(head?.querySelector(".bot-presence-tagline")?.textContent).toBe("Researcher");
    expect(head?.querySelector(".bot-presence-state")?.textContent).toBe("New");
  });

  it("shows the bot's own tagline once it has one", async () => {
    const { c, id } = await setup();
    await c.store.updateConversation(id, { botIdentity: { tagline: "Finds things out" } });
    await act(async () => { await c.open(id); });
    await header(c);
    expect(root.querySelector(".bot-presence-tagline")?.textContent).toBe("Finds things out");
  });

  it("says a failed last run in words, and draws the avatar in trouble", async () => {
    const { c, id } = await setup();
    await c.store.modifyConversation(id, (cur) => { cur.lastStatus = "error"; });
    await act(async () => { await c.open(id); });
    await header(c);
    expect(root.querySelector(".bot-presence-state")?.textContent).toBe("Last run failed");
    expect(root.querySelector(".bot-presence .mini-bot")?.getAttribute("data-state")).toBe("trouble");
  });
});

describe("The bot's header: one menu", () => {
  it("has the bot itself (which opens its profile), one menu button and no other header buttons", async () => {
    const { c } = await setup();
    await header(c);
    const buttons = [...root.querySelectorAll<HTMLButtonElement>(".bot-presence > button, .bot-presence > .ib")];
    expect(buttons.map((b) => b.getAttribute("aria-label") ?? b.getAttribute("title"))).toEqual(["Scout's profile", "More for Scout"]);
    expect(buttons[0]?.getAttribute("aria-haspopup")).toBe("dialog");
    expect(buttons[1]?.getAttribute("aria-haspopup")).toBe("menu");
    expect(buttons[1]?.getAttribute("aria-expanded")).toBe("false");
    expect(button("Task controls")).toBeUndefined();
    expect(button("Open bot settings")).toBeUndefined();
  });

  it("lists Start fresh, Edit profile, Open bot settings, Duplicate, Export and Delete, in that order", async () => {
    const { c } = await setup();
    await header(c);
    await openMenu();
    expect(items().map((b) => b.textContent?.trim())).toEqual(["Start fresh", "Edit profile", "Open bot settings", "Duplicate", "Export", "Delete"]);
    expect(root.querySelector('button[aria-label="More for Scout"]')?.getAttribute("aria-expanded")).toBe("true");
  });

  it("Edit profile asks the chat for the bot's settings, and closes the menu", async () => {
    const { c } = await setup();
    const edits = await header(c);
    await openMenu();
    await click(item("Edit profile"));
    expect(edits.n).toBe(1);
    expect(items()).toHaveLength(0);
  });

  it("Open bot settings opens the Studio on this bot", async () => {
    const { c, id } = await setup();
    await header(c);
    await openMenu();
    await click(item("Open bot settings"));
    expect(c.state).toMatchObject({ studioOpen: true, studioBotId: id, studioTab: "overview" });
    expect(document.querySelector('.mini-sheet[aria-label="Bot settings"] .bs-studio')).not.toBeNull();
  });

  it("Duplicate makes a copy under its own name and opens it", async () => {
    const { c, id } = await setup();
    await header(c);
    await openMenu();
    await click(item("Duplicate"));
    await settle(60);
    expect(c.state.convs.filter((x) => x.bot).map((x) => x.title).sort()).toEqual(["Relay", "Scout", "Scout copy"]);
    expect(c.state.conv).toMatchObject({ bot: true, title: "Scout copy", botRole: "Researcher" });
    expect(c.state.conv?.id).not.toBe(id);
  });

  it("says why when a copy cannot be made", async () => {
    const { c, id, toasts } = await setup();
    await header(c);
    await openMenu();
    vi.spyOn(c.store, "getConversation").mockImplementation(async (cid) => (cid === id ? undefined : undefined) as never);
    await click(item("Duplicate"));
    await settle(60);
    expect(toasts.at(-1)).toBe("Could not duplicate Scout: Only a bot can be duplicated.");
  });

  it("Export opens the pack export for this bot alone", async () => {
    const { c } = await setup();
    await header(c);
    await openMenu();
    await click(item("Export"));
    const dialog = document.querySelector<HTMLElement>('[role="dialog"][aria-label="Export Scout"]');
    expect(dialog).not.toBeNull();
    await click([...(dialog?.querySelectorAll("button") ?? [])].find((b) => b.textContent?.trim() === "Export pack"));
    await settle();
    const pack = JSON.parse(dialog?.querySelector<HTMLTextAreaElement>('textarea[aria-label="Exported pack"]')?.value ?? "{}");
    expect(pack.bots.map((b: { title: string }) => b.title)).toEqual(["Scout"]);
  });

  it("Delete asks about the bot by name, says what goes with it, and deletes it", async () => {
    const { c, id } = await setup();
    await header(c);
    await openMenu();
    await click(item("Delete"));
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"][aria-label="Delete Scout"]');
    expect(dialog?.textContent).toContain("Delete Scout?");
    expect(dialog?.textContent).not.toContain("Delete this chat?");
    expect(dialog?.textContent).toContain("its picture, memory, triggers");
    expect(button("Delete chat")).toBeUndefined();
    await vi.waitFor(() => expect(button("Delete bot")?.disabled).toBe(false));
    await click(button("Delete bot"));
    await vi.waitFor(() => { expect(c.state.convs.some((x) => x.id === id)).toBe(false); });
    expect(await c.store.getConversation(id).catch(() => undefined)).toBeFalsy();
  });

  it("Cancel leaves the bot as it was", async () => {
    const { c, id } = await setup();
    await header(c);
    await openMenu();
    await click(item("Delete"));
    await click(button("Cancel"));
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(c.state.convs.some((x) => x.id === id)).toBe(true);
  });
});

describe("Deleting from the chat list", () => {
  it("names the bot there too", async () => {
    const { c } = await setup();
    await act(() => render(<Chat c={c} />, root));
    await click(root.querySelector<HTMLButtonElement>('button[aria-label="Actions for chat Scout"]') ?? undefined);
    await click(all<HTMLButtonElement>('[role="menuitem"]').find((b) => b.textContent?.trim().startsWith("Delete")));
    await settle();
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"][aria-label="Delete Scout"]');
    expect(dialog?.textContent).toContain("Delete Scout?");
    expect([...(dialog?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim())).toEqual(["Delete bot", "Archive instead", "Cancel"]);
  });

  it("still asks about a plain chat as a chat", async () => {
    const { c } = await setup();
    const cv: ConversationSummary = { id: "conv_plain", title: "Notes", updatedAt: 1 };
    await act(() => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={() => {}} />, root));
    await settle();
    const dialog = root.querySelector<HTMLElement>('[role="alertdialog"][aria-label="Delete chat"]');
    expect(dialog?.textContent).toContain("Delete this chat?");
    expect(dialog?.textContent).not.toContain("picture");
    expect([...(dialog?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.trim())).toEqual(["Delete chat", "Cancel"]);
  });

  it("runs one explicit chat deletion for two confirm clicks in the same tick", async () => {
    const { c } = await setup();
    const cv: ConversationSummary = { id:"conv_fixture", title:"Synthetic chat", updatedAt:1 };
    const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten:0, filesDeleted:0, filesAsked:0, filesKept:0 });
    const close = vi.fn();
    await act(() => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={close} />, root));
    await settle();
    const confirm = button("Delete chat")!;
    await act(() => { confirm.click(); confirm.click(); });
    expect(remove).toHaveBeenCalledExactlyOnceWith(cv.id, expect.any(Object));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("keeps Agent-created files when optional cleanup is unchecked immediately before confirmation", async () => {
    const { c } = await setup();
    const cv: ConversationSummary = { id: "conv_fixture", title: "Synthetic chat", updatedAt: 1 };
    vi.spyOn(c, "deletePreview").mockResolvedValue({ learned: [], removable: [{ title: "Synthetic file", app: "fixture" }], kept: [] });
    const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 });
    await act(() => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={() => {}} />, root));
    await settle();
    const checkbox = root.querySelector<HTMLInputElement>('input[type="checkbox"]');
    const confirm = button("Delete chat");
    if (!checkbox || !confirm) throw new Error("Expected a reviewed chat deletion");
    const check = (checked: boolean) => {
      checkbox.checked = checked;
      checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    };
    await act(() => check(true));
    expect(checkbox.checked).toBe(true);
    await act(() => { check(false); confirm.click(); });
    expect(remove).toHaveBeenCalledExactlyOnceWith(cv.id, { forgetMemory: false, deleteFiles: false });
  });

  it("waits for the cleanup preview and never selects optional cleanup after an unreadable preview", async () => {
    const { c } = await setup();
    const cv: ConversationSummary = { id:"conv_fixture", title:"Synthetic chat", updatedAt:1 };
    let fail!: (error: Error) => void;
    vi.spyOn(c, "deletePreview").mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));
    const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten:0, filesDeleted:0, filesAsked:0, filesKept:0 });
    await act(() => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={() => {}} />, root));
    expect(button("Delete chat")?.disabled).toBe(true);
    expect(remove).not.toHaveBeenCalled();
    await act(() => { fail(new Error("Preview unavailable")); });
    await vi.waitFor(() => expect(button("Delete chat")?.disabled).toBe(false));
    expect(root.textContent).toContain("couldn’t check related notes or files");
    await click(button("Delete chat"));
    expect(remove).toHaveBeenCalledExactlyOnceWith(cv.id, { forgetMemory:false, deleteFiles:false });
  });

  it("says a run is stopped first while one is going", async () => {
    const { c } = await setup();
    const cv: ConversationSummary = { id: "conv_plain", title: "Notes", updatedAt: 1 };
    await act(() => render(<DeleteConfirm c={c} cv={cv} running onClose={() => {}} />, root));
    expect(root.textContent).toContain("The run going in it stops first.");
  });
});

it.each([false, true])("cancels an Agent deletion before its old button can act (bare: %s)", async (bare) => {
  const { c } = await setup();
  const cv: ConversationSummary = { id: "conv_fixture", title: "Synthetic chat", updatedAt: 1 };
  vi.spyOn(c, "deletePreview").mockResolvedValue({ learned: [], removable: [], kept: [] });
  const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 });
  const close = vi.fn();
  const draw = (key: string) => render(<DeleteConfirm key={key} bare={bare} c={c} cv={cv} running={false} onClose={close} />, root);
  await act(() => draw("old-review"));
  await settle();
  const cancel = button("Cancel"), old = button("Delete chat");
  if (!cancel || !old) throw new Error("Missing deletion confirmation");
  expect(old.disabled).toBe(false);
  await act(() => { cancel.click(); old.click(); });
  expect(remove).not.toHaveBeenCalled();
  expect(close).toHaveBeenCalledOnce();
  await act(() => draw("new-review"));
  await settle();
  const fresh = button("Delete chat");
  if (!fresh) throw new Error("Missing fresh deletion confirmation");
  await act(() => { fresh.click(); fresh.click(); });
  expect(remove).toHaveBeenCalledExactlyOnceWith(cv.id, { forgetMemory: false, deleteFiles: false });
  expect(close).toHaveBeenCalledTimes(2);
});

it("cannot delete a chat through a confirmation retained after switching targets", async () => {
  const { c } = await setup();
  const first: ConversationSummary = { id: "fixture-first", title: "First synthetic chat", updatedAt: 1 };
  const second: ConversationSummary = { id: "fixture-second", title: "Second synthetic chat", updatedAt: 1 };
  const close = vi.fn();
  vi.spyOn(c, "deletePreview").mockResolvedValue({ learned: [], removable: [], kept: [] });
  const remove = vi.spyOn(c, "remove").mockResolvedValue({ forgotten: 0, filesDeleted: 0, filesAsked: 0, filesKept: 0 });
  const draw = (cv: ConversationSummary) => render(<DeleteConfirm c={c} cv={cv} running={false} onClose={close} />, root);
  await act(() => draw(first));
  await settle();
  const stale = button("Delete chat");
  if (!stale || stale.disabled) throw new Error("Missing initial deletion confirmation");
  await act(() => {
    draw(second);
    stale.click();
  });
  expect(remove).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
  await settle();
  await click(button("Delete chat"));
  expect(remove).toHaveBeenCalledExactlyOnceWith(second.id, { forgetMemory: false, deleteFiles: false });
  expect(close).toHaveBeenCalledTimes(1);
});
