// @vitest-environment happy-dom
// The folder-collision note inside the real Chat: it shows only when the host offers git (a worktree thread needs it),
// and only while another chat is running in this chat's folder. Also the thread pane's own behaviour in the real Chat:
// it stays pinned to the bottom while the reply grows, and the turn rail leaves when the pane is too narrow for it.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { TURN_RAIL_PANE_MIN, TURN_RAIL_SHOWS_AT } from "../src/ui/TurnRail";
import type { UiState } from "../src/ui/uiState";
import { CONFIG, REPO, WT, config, seedHost, seedInit } from "./worktreeSeedFixture";

function stub(withGit: boolean) {
  const data = new Map<string, unknown>();
  return {
    context: { workspace: "test" }, settings: {}, on: () => () => {},
    ...(withGit ? { git: {} } : {}),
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
    capStream: async function* () { yield { type: "done", stopReason: "end_turn", usage: { inputTokens: 1, outputTokens: 1 } }; },
    actions: { list: async () => [] },
    activity: { list: async () => [] },
    ui: { setTitle() {}, island() {}, toast() {}, openView() {} },
    invoke: async () => ({ status: "ok", output: {} }),
  };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  vi.unstubAllGlobals();
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
});

/** Two chats in one folder, the second open, and the first running. */
async function twoChats(withGit: boolean) {
  const c = new Controller(stub(withGit) as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Relay", "Escalations"); });
  await act(async () => { await c.createBot("Scout", "Researcher"); });
  const [scout, relay] = [c.state.conv?.id ?? "", c.state.convs.find((x) => x.title === "Relay")?.id ?? ""];
  await act(async () => { await c.open(scout); });
  const open = c.state.conv;
  await act(async () => {
    c.set({
      convs: c.state.convs.map((x) => ({ ...x, projectWorkspace: "w1" })),
      ...(open ? { conv: { ...open, projectWorkspace: "w1" } } : {}),
      sessions: { [relay]: { running: true } } as unknown as UiState["sessions"],
    });
  });
  await act(() => render(<Chat c={c} />, root));
  return c;
}

describe("The folder note in the chat", () => {
  it("names the running chat in the same folder when git is available", async () => {
    await twoChats(true);
    expect(root.querySelector("[data-folder-collision]")?.textContent).toContain("Relay");
  });

  it("is left out when the host offers no git, whatever else is running", async () => {
    await twoChats(false);
    expect(root.querySelector("[data-folder-collision]")).toBeNull();
  });

  it("opens the worktree dialog from its button", async () => {
    await twoChats(true);
    expect(root.querySelector("[role=dialog]")).toBeNull();
    const button = root.querySelector<HTMLButtonElement>("[data-folder-collision] button");
    await act(async () => { button?.click(); });
    await vi.waitFor(() => expect(document.body.querySelector("[role=dialog], dialog")).not.toBeNull());
  });

  it("moves this chat into a worktree from its second button", async () => {
    const c = await twoChats(true);
    const move = vi.spyOn(c, "moveToWorktree").mockResolvedValue(true);
    const button = [...root.querySelectorAll<HTMLButtonElement>("[data-folder-collision] button")].find((b) => b.textContent === "Move to a worktree");
    expect(button).toBeDefined();
    await act(async () => { button?.click(); });
    expect(move).toHaveBeenCalledOnce();
  });

  it.each([true, false])("uses the saved worktree receipt, not the chat in front (saved: %s)", async (saved) => {
    const host = seedHost({ files: { [`${REPO}/${CONFIG}`]: config({ share: ["fixture-cache"], setup: "echo fixture-only" }) } });
    const c = new Controller(host.mini as never, seedInit as never);
    controllers.push(c);
    await c.load();
    await c.createBot("Relay", "Fixture");
    const rival = c.state.conv?.id;
    await c.createBot("Scout", "Fixture");
    const owner = c.state.conv;
    if (!owner || !rival) throw new Error("Fixture chats not ready");
    c.set({
      conv: { ...owner, projectWorkspace: "w1" },
      convs: c.state.convs.map((chat) => ({ ...chat, projectWorkspace: "w1" })),
      sessions: { [rival]: { running: true } } as unknown as UiState["sessions"],
    });
    await act(() => render(<Chat c={c} />, root));
    const update = c.store.updateConversation.bind(c.store);
    let wrote!: () => void;
    const atWrite = new Promise<void>((resolve) => { wrote = resolve; });
    let resume!: () => void;
    const held = new Promise<void>((resolve) => { resume = resolve; });
    vi.spyOn(c.store, "updateConversation").mockImplementation(async (id, patch) => {
      if (id !== owner.id || !patch.worktree) return update(id, patch);
      const receipt = saved ? await update(id, patch) : undefined;
      wrote();
      await held;
      return receipt;
    });
    const move = vi.spyOn(c, "moveToWorktree");
    const button = [...root.querySelectorAll<HTMLButtonElement>("[data-folder-collision] button")].find((b) => b.textContent === "Move to a worktree");
    if (!button) throw new Error("Worktree move control not present");
    expect(button.disabled).toBe(false);
    await act(() => button.click());
    const finishing = move.mock.results[0]?.value;
    if (!finishing) throw new Error("The button did not begin a move");
    try {
      await atWrite;
      expect(host.added).toHaveLength(1);
      expect(host.added[0]?.share).toEqual(["fixture-cache"]);
      if (saved) {
        expect((await c.store.getConversation(owner.id))?.worktree?.path).toBe(WT);
        const newChat = root.querySelector<HTMLButtonElement>('button[aria-label="New chat"]');
        if (!newChat) throw new Error("New chat control not present");
        await act(() => newChat.click());
        expect(c.state.conv).toBeUndefined();
        const box = root.querySelector("textarea");
        if (!box) throw new Error("New draft editor not present");
        await act(() => {
          box.value = "Leave this newer draft in front";
          box.dispatchEvent(new Event("input", { bubbles: true }));
        });
      }
    } finally {
      resume();
      await act(async () => { await finishing; });
    }
    expect(host.started).toEqual([]); // The inline move never opts into setup.
    if (saved) {
      expect(c.state.conv).toBeUndefined();
      expect(root.querySelector("textarea")?.value).toBe("Leave this newer draft in front");
      expect(c.state.error).toBeUndefined();
      expect(host.removed).toEqual([]);
      expect((await c.store.getConversation(owner.id))?.worktree?.path).toBe(WT);
    } else {
      expect(host.removed).toEqual([{ repo: REPO, path: WT, deleteBranch: true, force: true }]);
      expect((await c.store.getConversation(owner.id))?.worktree).toBeUndefined();
    }
    expect(await finishing).toBe(saved);
  });

  it("warns, and offers no move, while the chat has never been saved", async () => {
    const c = await twoChats(true);
    const move = vi.spyOn(c, "moveToWorktree").mockResolvedValue(true);
    await act(async () => { c.set({ convs: c.state.convs.filter((x) => x.id !== c.state.conv?.id) }); });
    const button = [...root.querySelectorAll<HTMLButtonElement>("[data-folder-collision] button")].find((b) => b.textContent === "Move to a worktree");
    expect(button?.disabled).toBe(true);
    expect(root.querySelector("[data-folder-unsaved]")?.textContent).toContain("Send a message first");
    await act(async () => { button?.click(); });
    expect(move).not.toHaveBeenCalled();
  });
});

/** A chat with two messages of yours, open in the real Chat. */
async function threadChat() {
  const c = new Controller(stub(false) as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Scout", "Researcher"); });
  const open = c.state.conv;
  await act(async () => {
    // Long enough for the turn rail, which a short chat does not draw.
    if (open) c.set({ conv: { ...open, items: Array.from({ length: TURN_RAIL_SHOWS_AT }, (_, i) => ({ kind: "user" as const, id: `u${i + 1}`, text: `Message ${i + 1}`, at: i + 1 })) } });
  });
  await act(() => render(<Chat c={c} />, root));
  return root.querySelector<HTMLElement>(".ag-scroll") as HTMLElement;
}

/** Gives the scroller a height that tests can grow, and a scroll position that remembers what was set. */
function measured(scroller: HTMLElement, height: { v: number }) {
  let top = 0;
  Object.defineProperty(scroller, "scrollTop", { get: () => top, set: (v: number) => { top = v; }, configurable: true });
  Object.defineProperty(scroller, "scrollHeight", { get: () => height.v, configurable: true });
  Object.defineProperty(scroller, "clientHeight", { get: () => 300, configurable: true });
}

const grow = async (scroller: HTMLElement, text: string) => {
  await act(async () => {
    const p = document.createElement("p");
    p.textContent = text;
    scroller.append(p);
    await Promise.resolve(); // Let the mutation observer queue its frame first.
    await new Promise(requestAnimationFrame);
  });
};

describe("The thread pane in the chat", () => {
  it("follows the reply as it grows between notifications while pinned", async () => {
    const scroller = await threadChat();
    const height = { v: 600 };
    measured(scroller, height);
    height.v = 900;
    await grow(scroller, "more of the reply");
    expect(scroller.scrollTop).toBe(900);
  });

  it("follows nested text growth without ResizeObserver", async () => {
    vi.stubGlobal("ResizeObserver", undefined);
    const scroller = await threadChat();
    const height = { v: 600 };
    measured(scroller, height);
    await grow(scroller, "start");
    expect(scroller.scrollTop).toBe(600);
    height.v = 900;
    const reply = scroller.lastElementChild?.firstChild;
    if (!reply) throw new Error("Expected a reply text node");
    reply.nodeValue += " and more";
    await Promise.resolve(); // Let the mutation observer queue its frame first.
    await new Promise(requestAnimationFrame);
    expect(scroller.scrollTop).toBe(900);
  });

  it("still follows the reply after visiting another page and coming back", async () => {
    await threadChat();
    const tasks = () => root.querySelector<HTMLButtonElement>('button[aria-label="Tasks"]');
    expect(tasks()).not.toBeNull();
    await act(async () => { tasks()?.click(); });
    await vi.waitFor(() => expect(root.querySelector("[data-mini-region=thread]")).toBeNull());
    await act(async () => { tasks()?.click(); });
    const scroller = root.querySelector<HTMLElement>("[data-mini-region=thread]") as HTMLElement;
    expect(scroller).not.toBeNull();
    const height = { v: 600 };
    measured(scroller, height);
    height.v = 900;
    await grow(scroller, "more of the reply");
    expect(scroller.scrollTop).toBe(900);
  });

  it("lets go once the person has scrolled up", async () => {
    const scroller = await threadChat();
    const height = { v: 2000 };
    measured(scroller, height);
    scroller.scrollTop = 100;
    await act(async () => { scroller.dispatchEvent(new Event("scroll")); });
    height.v = 2400;
    await grow(scroller, "more of the reply");
    expect(scroller.scrollTop).toBe(100);
  });

  it("hides the turn rail in a pane narrower than the rail needs, and shows it once there is room", async () => {
    let measure: () => void = () => {};
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { measure = cb; } observe() {} disconnect() {} });
    const scroller = await threadChat();
    expect(root.querySelector(".ag-turnrail")).not.toBeNull();
    const height = { v: 520 };
    Object.defineProperty(scroller, "clientHeight", { get: () => height.v, configurable: true });
    const width = { v: 800 };
    Object.defineProperty(scroller, "clientWidth", { get: () => width.v, configurable: true });
    await act(async () => { measure(); });
    expect(root.querySelector(".ag-turnrail")).toBeNull();
    width.v = TURN_RAIL_PANE_MIN;
    await act(async () => { measure(); });
    expect(root.querySelector(".ag-turnrail")).not.toBeNull();
    expect(root.querySelector(".ag-turnrail")?.parentElement).toBe(scroller.parentElement);
    expect(scroller.parentElement?.classList.contains("ag-thread-pane")).toBe(true);
    height.v = 90;
    await act(async () => { measure(); });
    expect(root.querySelector(".ag-turnrail")).toBeNull();
    height.v = 520;
    await act(async () => { measure(); });
    expect(root.querySelector(".ag-turnrail")).not.toBeNull();
  });
});
