// @vitest-environment happy-dom
// The chat's header at a narrow width (a phone, a third-width pane): one row holding the list toggle, the run's state,
// Stop, Search, Details, More and New chat; every other button of the wide bar is under More, under its own name, as a menu
// the keyboard can use. Following another device's chats is one of those rows, never a button of the bar. The run's state
// is shown when it says something new: not for a stopped run, which the thread's own card already says.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Chat, HEADER_COMPACT_MAX } from "../src/ui/Chat";
import { Controller } from "../src/ui/controller";
import { filterCommands, paletteCommands } from "../src/ui/CommandPalette";
import { moreOn, pickMore, placeRow } from "./headerMore";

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
  return { mini };
}

const init = { settings: {}, token: "fake", hostUrl: "http://invalid", app: { id: "dev.mini.agent", version: "1" }, view: { id: "main", instance: "i", slot: "pane" }, context: { workspace: "test" }, theme: "light" } as never;

let root: HTMLElement;
const controllers: Controller[] = [];
const wasWidth = window.innerWidth;
const setWidth = (w: number) => Object.defineProperty(window, "innerWidth", { configurable: true, value: w });
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const c of controllers.splice(0)) c.dispose();
  setWidth(wasWidth);
  vi.restoreAllMocks();
});

/** A controller with a chat open (a bot's, which is a chat like any other here). */
async function setup() {
  const c = new Controller(stub().mini as never, init);
  controllers.push(c);
  await c.load();
  await act(async () => { await c.createBot("Scout", "Researcher"); });
  return c;
}

const header = () => {
  const h = document.querySelector<HTMLElement>("header.ag-topbar");
  if (!h) throw new Error("no header");
  return h;
};
/** The names of the header's buttons, in order. */
const names = () => [...header().querySelectorAll<HTMLButtonElement>("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? "");
const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="More"]');
const menuItems = () => [...(menu()?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])];

describe("the chat's header", () => {
  it("keeps the pages and the rarer tools under More at a wide width too", async () => {
    setWidth(1280);
    const c = await setup();
    await act(() => render(<Chat c={c} />, root));
    const n = names();
    expect(n[0]).toMatch(/chats$/);
    expect(n.indexOf("More")).toBeGreaterThan(0);
    // The open chat list starts a chat, and has the row for Bots; the bar has both while the list is closed (below).
    expect(n).not.toContain("New chat");
    for (const gone of ["Tasks", "Playbooks", "Bots", "Bot mail", "Bot work", "Appearance", "Memory", "Side question", "Replay"]) expect(n).not.toContain(gone);
    expect(header().classList.contains("ag-topbar-compact")).toBe(false);
    const more = [...header().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "More");
    await act(() => { more?.click(); });
    const labels = () => menuItems().map((b) => b.textContent?.trim());
    // The daily rows first, the rarer ones behind "More…", which shows them in place.
    expect(labels()).toEqual(expect.arrayContaining(["Memory", "Side question", "More…"]));
    // Playbooks need a project, and this chat has none: they wait there too.
    for (const rare of ["Playbooks", "Bot mail", "Bot work", "Appearance"]) expect(labels()).not.toContain(rare);
    await act(() => { menuItems().find((b) => b.textContent?.trim() === "More…")?.click(); });
    expect(labels()).toEqual(expect.arrayContaining(["Playbooks", "Memory", "Side question", "Bot mail", "Bot work", "Appearance"]));
    expect(labels()).not.toContain("More…");
  });

  it("shows Side question or Appearance, never both, and another chat starts with neither", async () => {
    setWidth(1280);
    const c = await setup();
    await act(() => render(<Chat c={c} />, root));
    const pick = async (...rows: string[]) => {
      await act(() => { [...header().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "More")?.click(); });
      for (const row of rows) await act(() => { menuItems().find((b) => b.textContent?.trim() === row)?.click(); });
    };
    const open = () => ["Side question", "Appearance"].filter((x) => root.querySelector(`[role="dialog"][aria-label="${x}"]`));
    await pick("Side question");
    expect(open()).toEqual(["Side question"]);
    await pick("More…", "Appearance");
    expect(open()).toEqual(["Appearance"]);
    await pick("Side question");
    expect(open()).toEqual(["Side question"]);
    const conv = c.state.conv;
    if (!conv) throw new Error("no chat");
    await act(() => { c.set({ conv: { ...conv, id: "another" } }); });
    expect(open()).toEqual([]);
  });

  it("names the search and details buttons in plain words, and they still open the palette and the inspector", async () => {
    setWidth(1280);
    const c = await setup();
    await act(() => render(<Chat c={c} />, root));
    const n = names();
    expect(n).toEqual(expect.arrayContaining(["Search", "Details"]));
    for (const old of ["Command bar", "Inspector", "Following", "Follow"]) expect(n).not.toContain(old);
    const button = (name: string) => [...header().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === name);
    await act(() => { button("Search")?.click(); });
    expect(c.state.paletteOpen).toBe(true);
    await act(() => { button("Details")?.click(); });
    expect(c.state.inspectorOpen).toBe(true);
    // The details stand beside a chat: another page has no button that would show nothing.
    await act(() => { c.toggleInspector(false); });
    await act(() => { placeRow("Bots")?.click(); });
    expect(button("Details")).toBeUndefined();
  });

  it("lets the palette find Details by its old name, Inspector, and by its shortcut", async () => {
    const c = await setup();
    const cmds = paletteCommands(c, c.state);
    expect(cmds.find((x) => x.id === "inspector")).toMatchObject({ label: "Show details", keys: "mod+i" });
    expect(filterCommands(cmds, "inspector").map((x) => x.id)).toContain("inspector");
  });

  describe("Following chats started from another device", () => {
    const ROW = "Chats from other devices";
    afterEach(() => localStorage.removeItem("mini.agent.followRemote"));

    it("is a checked row of More, not a button of the bar, and the row flips the setting", async () => {
      setWidth(1280);
      const c = await setup();
      await act(() => render(<Chat c={c} />, root));
      expect(header().querySelector(".ag-follow")).toBeNull();
      expect(names().some((x) => /^Follow/.test(x))).toBe(false);
      expect(c.state.followRemote).toBe(true);
      expect(await moreOn(ROW)).toBe(true);
      await pickMore(ROW);
      expect(c.state.followRemote).toBe(false);
      expect(menu()).toBeNull();
      expect(await moreOn(ROW)).toBe(false);
      await pickMore(ROW);
      expect(c.state.followRemote).toBe(true);
      expect(await moreOn(ROW)).toBe(true);
    });

    it("is also a command of the palette, named for what it does now, and flips the same setting", async () => {
      const c = await setup();
      const cmd = () => paletteCommands(c, c.state).find((x) => x.id === "remote.follow");
      expect(cmd()?.label).toBe("Stop following chats started from another device");
      expect(filterCommands(paletteCommands(c, c.state), "another device").map((x) => x.id)).toContain("remote.follow");
      cmd()?.run();
      expect(c.state.followRemote).toBe(false);
      expect(cmd()?.label).toBe("Follow chats started from another device");
    });
  });

  describe("the run's state pill", () => {
    const withRun = async (status: string) => {
      const c = await setup();
      const conv = c.state.conv;
      if (!conv) throw new Error("no chat");
      await act(() => c.set({ conv: { ...conv, lastRunId: "r1" }, runs: { r1: { id: "r1", status, steps: [], segments: [] } as never } }));
      await act(() => render(<Chat c={c} />, root));
      return c;
    };
    // The kit's Pill has no class of its own: the header's words are what a person reads.
    const said = (label: string) => (header().textContent ?? "").includes(label);

    it("is left out for a stopped run: the card in the thread already says it", async () => {
      setWidth(1280);
      await withRun("stopped");
      expect(said("Stopped")).toBe(false);
    });

    for (const [status, label] of [["running", "Working"], ["waiting", "Waiting for you"], ["interrupted", "Interrupted"], ["error", "Failed"]] as const) {
      it(`stays for a ${status} run`, async () => {
        setWidth(1280);
        await withRun(status);
        expect(said(label)).toBe(true);
      });
    }
  });

  describe("the count on the chat list toggle", () => {
    const withChats = async (open: Record<string, unknown>, others: Record<string, unknown>[]) => {
      const c = await setup();
      const conv = c.state.conv;
      if (!conv) throw new Error("no chat");
      const mine = { id: conv.id, title: conv.title, updatedAt: 0, ...open };
      await act(() => c.set({ convs: [mine, ...others.map((o, i) => ({ id: `other${i}`, title: `Other ${i}`, updatedAt: 0, ...o }))] as never }));
      await act(() => render(<Chat c={c} />, root));
      const toggle = header().querySelector<HTMLButtonElement>("button");
      if (toggle?.getAttribute("aria-label") === "Hide chats") await act(() => { toggle.click(); });
    };
    const badge = () => header().querySelector<HTMLElement>(".ag-attn");

    it("says in words what it counts: the title is the same as the label read aloud", async () => {
      setWidth(360);
      await withChats({}, [{ lastStatus: "waiting" }, { unread: true }]);
      expect(badge()?.textContent).toBe("2");
      expect(badge()?.getAttribute("aria-label")).toBe("1 waiting on you, 1 unread");
      expect(badge()?.getAttribute("title")).toBe("1 waiting on you, 1 unread");
    });

    it("never counts the chat that is open: its own approval card already asks", async () => {
      setWidth(360);
      await withChats({ lastStatus: "waiting", unread: true }, []);
      expect(badge()).toBeNull();
    });

    it("counts the other chats that wait on the person, whether or not the open one does", async () => {
      setWidth(360);
      await withChats({ lastStatus: "waiting" }, [{ lastStatus: "waiting" }]);
      expect(badge()?.textContent).toBe("1");
      expect(badge()?.getAttribute("aria-label")).toBe("1 waiting on you");
    });
  });

  it("keeps its essentials on one row at 360px and puts the rest under More", async () => {
    setWidth(360);
    expect(360).toBeLessThanOrEqual(HEADER_COMPACT_MAX);
    const c = await setup();
    const id = c.state.conv?.id ?? "";
    await act(() => c.set({ session: { ...c.state.session, running: true, conversationId: id } }));
    await act(() => render(<Chat c={c} />, root));
    expect(header().classList.contains("ag-topbar-compact")).toBe(true);
    const n = names();
    // In the bar: the list toggle, Stop (a square button still named Stop) and More, in that order.
    expect(n[0]).toMatch(/chats$/);
    expect(n.indexOf("Stop")).toBeGreaterThan(0);
    expect(n.indexOf("More")).toBeGreaterThan(n.indexOf("Stop"));
    // The open chat list starts a chat, and has the row for Bots; the bar has both while the list is closed (below).
    expect(n).not.toContain("New chat");
    for (const gone of ["Playbooks", "Bots", "Bot mail", "Bot work", "Appearance", "Memory", "Side question"]) expect(n).not.toContain(gone);
    const more = [...header().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "More");
    expect(more?.getAttribute("aria-haspopup")).toBe("menu");
    expect(more?.getAttribute("aria-expanded")).toBe("false");
    await act(() => { more?.click(); });
    expect(more?.getAttribute("aria-expanded")).toBe("true");
    const labels = menuItems().map((b) => b.textContent?.trim());
    expect(labels).toEqual(expect.arrayContaining(["Side question", "Memory", "More…"]));
    // A row does what the wide bar's button did, and the menu closes.
    await act(() => { menuItems().find((b) => b.textContent?.trim() === "Side question")?.click(); });
    expect(menu()).toBeNull();
    // Bots is a row of the open chat list, not of More.
    expect(labels).not.toContain("Bots");
    await act(() => { placeRow("Bots")?.click(); });
    expect(document.querySelector('[aria-label="Bots"], .ag-bots-page, h1')).not.toBeNull();
  });

  it("puts Playbooks in front once the chat works in a project", async () => {
    setWidth(1280);
    const c = await setup();
    Object.assign(c.mini, { context: { ...c.mini.context, project: "p1" } });
    await act(() => render(<Chat c={c} />, root));
    await act(() => { [...header().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "More")?.click(); });
    expect(menuItems().map((b) => b.textContent?.trim())).toEqual(expect.arrayContaining(["Playbooks", "More…"]));
  });

  it("outside a project, Playbooks says what a playbook is and leads back to the chat", async () => {
    const c = await setup();
    await act(() => render(<Chat c={c} />, root));
    await act(() => { [...header().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "More")?.click(); });
    await act(() => { menuItems().find((b) => b.textContent?.trim() === "More…")?.click(); });
    await act(() => { menuItems().find((b) => b.textContent?.trim() === "Playbooks")?.click(); });
    const back = () => [...document.querySelectorAll("button")].find((b) => b.textContent === "Back to chat");
    await vi.waitFor(() => expect(back()).toBeDefined(), 5000);
    expect(root.textContent).toContain("A playbook is a way of working saved from a finished chat");
    await act(() => { back()?.click(); });
    expect(root.textContent).not.toContain("Playbooks are for projects");
  });

  it("carries Tasks and the count of running tasks while the chat list is closed", async () => {
    setWidth(360);
    const c = await setup();
    await act(() => c.set({ sessions: { a: { conversationId: "a", running: true, queue: [] }, b: { conversationId: "b", running: true, queue: [] } } as never }));
    await act(() => render(<Chat c={c} />, root));
    const toggle = header().querySelector<HTMLButtonElement>("button");
    if (toggle?.getAttribute("aria-label") === "Hide chats") await act(() => { toggle.click(); });
    expect(names()[0]).toBe("Show chats");
    const more = [...header().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "More");
    expect(more?.getAttribute("title")).toBe("More (2 tasks running)");
    expect(header().querySelector(".ag-more-dot")).not.toBeNull();
    await act(() => { more?.click(); });
    expect(menuItems()[0]?.textContent?.trim()).toBe("Tasks");
    expect(menuItems().map((b) => b.textContent?.trim())).toContain("Bots");
    expect(names().at(-1)).toBe("New chat");
  });

  it("opens More from the keyboard and closes it with Escape", async () => {
    setWidth(360);
    const c = await setup();
    await act(() => render(<Chat c={c} />, root));
    const more = [...header().querySelectorAll<HTMLButtonElement>("button")].find((b) => b.getAttribute("aria-label") === "More");
    if (!more) throw new Error("no More");
    more.focus();
    // A button's Enter is its click.
    await act(() => { more.click(); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(menu()).not.toBeNull();
    expect(menuItems().length).toBeGreaterThan(3);
    await act(() => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(menu()).toBeNull();
  });
});
