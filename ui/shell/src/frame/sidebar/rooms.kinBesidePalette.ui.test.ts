// @vitest-environment happy-dom
// Kin, side by side from the palette (LABS-BUILT round one hundred and five): with Kin on, "Open 3 side by side from this
// thread" (or "Open 2 …") puts the row in front and its relatives in panes of their own, without pulling its thread first,
// as the thread's "Open 3 side by side" or its nearest relative's "Open beside" would. It is a palette row, so it is found by
// search and can be given a key in Settings › Shortcuts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "preact/test-utils";
import { columnSlots, type ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { clearPlacePanes } from "../../state/gravityPlacePane";
import { labCustoms, labKin, resetLabsForTest } from "../../state/labs";
import type { KinRelative } from "../../state/rooms";
import { __resetRoomsForTests, kinShown } from "../../state/roomsStore";
import { folded, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { buildCatalog, findActions } from "../../state/shortcutsModel";
import { apps, focusedId, layout, paletteOpen, sidebarSheet, toasts, winW } from "../../state/store";
import { frameById } from "../bridge";
import { ROOMS_COMMANDS, ROOMS_PALETTE_COMMANDS, kinBesideTarget, kinTarget } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { kinBesidePlan } from "./kinBeside";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(async () => null) }));
vi.mock("../bridge", async (orig) => ({ ...(await orig<typeof import("../bridge")>()), frameById: vi.fn(() => ({})) }));
const N = "dev.mini.notes";
const A = "dev.mini.agent";
const T = "dev.mini.terminal";
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
// An Agent run in "Ring buffers chat" made "Queue notes", and its "Open a terminal here" started "zsh" in the chat's folder.
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Ring buffers chat", ownerInstance: "a", state: { active: true }, lastActiveAt: 2 };
const NOTE: SbEntry = { appId: N, id: "n1", kind: "item", title: "Queue notes", ownerInstance: "nn", from: [{ rel: "made", id: "c1", appId: A }], lastActiveAt: 3 };
const PTY: SbEntry = { appId: T, id: "pty:1", kind: "session", title: "zsh", ownerInstance: "t", from: [{ rel: "opened", id: "c1", appId: A }], lastActiveAt: 4 };
function must<T>(x: T | null | undefined, what = "a value"): T {
  if (x == null) throw new Error(`expected ${what}`);
  return x;
}
// The chat and an Editor on screen; Notes and the Terminal open as hidden columns.
const START = { mode: 2 as const, items: [v("a", A), v("e", "editor"), v("nn", N), v("t", T)] };

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app("dev.mini.browser", "Browser"), app("editor", "Editor"), app(N, "Notes"), app(A, "Agent"), app(T, "Terminal")];
  sidebarEntries.value = [CHAT, NOTE, PTY];
  folded.value = new Set();
  layout.value = START;
  focusedId.value = "a";
  toasts.value = [];
  sidebarSheet.value = false;
  paletteOpen.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  labKin.value = true;
  __resetRoomsForTests("");
  clearPlacePanes();
  vi.mocked(sidebarCommand).mockClear();
  vi.mocked(frameById).mockImplementation(() => ({}) as never);
});
afterEach(() => { resetLabsForTest(); __resetRoomsForTests(""); clearPlacePanes(); });

const cmd = () => must(ROOMS_PALETTE_COMMANDS.find((c) => c.name === "rooms.kinBeside"), "rooms.kinBeside");
const run = () => act(() => must(ROOMS_COMMANDS["rooms.kinBeside"], "rooms.kinBeside handler")());
const shownCols = () => columnSlots(layout.value, layout.value.mode).map((i) => i?.id ?? "");
const lastToast = () => must(toasts.value.at(-1), "a toast");
/** Each ask as row id, command and the one pane it was sent to. */
const calls = () => vi.mocked(sidebarCommand).mock.calls.map(([e, c, , into]) => `${e.id}:${c}@${into ?? "-"}`);
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const relOf = (entry: SbEntry, dir: "from" | "to", rel: "made" | "opened" = "made", o: Partial<KinRelative> = {}): KinRelative =>
  ({ key: keyOf(entry), rel, dir, entry, title: entry.title, private: false, room: null, depth: 1, ...o });

describe("Open side by side from the palette", () => {
  it("offers three for the chat in front, by name, without pulling its thread", () => {
    expect(kinShown.value).toBeNull();
    expect(kinTarget()).toBe(keyOf(CHAT));
    expect(cmd().available()).toBe(true);
    expect(cmd().title).toBe("Open 3 side by side from this thread");
    expect(cmd().sub).toBe("Ring buffers chat, zsh and Queue notes, each in a pane of its own, with Undo");
    expect(cmd().icon).toBe("beside");
    // Plain words in front; the old name stays a search word.
    expect(cmd().title.toLowerCase()).not.toContain("kin");
    expect(cmd().keywords).toContain("kin");
    expect(must(kinBesideTarget(), "plan").rows.map((e) => e.id)).toEqual(["c1", "pty:1", "n1"]);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
  });

  it("closes the palette and does what the thread's Open 3 side by side does, with the same toast and Undo", async () => {
    paletteOpen.value = true;
    run();
    expect(paletteOpen.value).toBe(false);
    // Each row in the pane that published it, the chat on the left; nothing closed, and the thread stays as it was.
    expect(shownCols()).toEqual(["a", "t", "nn"]);
    expect(layout.value.items.map((i) => i.id).sort()).toEqual(["a", "e", "nn", "t"]);
    expect(kinShown.value).toBeNull();
    await settle();
    expect(calls()).toEqual(["c1:activate@a", "pty:1:activate@t", "n1:activate@nn"]);
    expect(focusedId.value).toBe("a");
    expect(lastToast()).toMatchObject({ text: "Ring buffers chat, zsh and Queue notes side by side.", action: "Undo", ttl: 10_000 });
    act(() => must(lastToast().onAction, "undo")());
    expect(layout.value).toEqual(START);
    await settle();
    expect(politeText.value).toBe("Panes put back as they were.");
  });

  it("offers two when only one relative can go beside: the note in front opens beside the chat that made it", async () => {
    sidebarEntries.value = [{ ...CHAT, state: {} }, { ...NOTE, state: { active: true } }, PTY];
    focusedId.value = "nn";
    layout.value = { mode: 2, items: [v("nn", N), v("e", "editor"), v("a", A)] };
    expect(cmd().title).toBe("Open 2 side by side from this thread");
    expect(cmd().sub).toBe("Ring buffers chat and Queue notes, each in a pane of its own, with Undo");
    run();
    // The chat, further back on the thread, on the left.
    expect(shownCols()).toEqual(["a", "nn"]);
    await settle();
    expect(calls()).toEqual(["c1:activate@a", "n1:activate@nn"]);
    expect(focusedId.value).toBe("nn");
    expect(lastToast()).toMatchObject({ text: "Ring buffers chat and Queue notes side by side.", action: "Undo" });
  });

  it("offers two when the window has room for two panes only, and picks the nearest relative", () => {
    winW.value = 1200;
    const plan = must(kinBesidePlan(CHAT, [relOf(NOTE, "to", "made", { depth: 2 }), relOf(PTY, "to", "opened")]), "plan");
    expect(plan.kind).toBe("two");
    expect(plan.rows.map((e) => e.id)).toEqual(["c1", "pty:1"]);
    // A tie goes to the relative the thread lists first.
    expect(must(kinBesidePlan(CHAT, [relOf(NOTE, "to"), relOf(PTY, "to", "opened")]), "plan").rows.map((e) => e.id)).toEqual(["c1", "n1"]);
    // From the chat in front, through the palette.
    expect(cmd().title).toBe("Open 2 side by side from this thread");
  });

  it("never picks a relative walled in another Room with Customs on, a private one or one no view published", () => {
    winW.value = 1200;
    const away = { id: "r9", name: "Elsewhere" } as KinRelative["room"];
    labCustoms.value = true;
    expect(must(kinBesidePlan(CHAT, [relOf(NOTE, "to", "made", { room: away }), relOf(PTY, "to", "opened")]), "plan").rows.map((e) => e.id)).toEqual(["c1", "pty:1"]);
    expect(kinBesidePlan(CHAT, [relOf(NOTE, "to", "made", { room: away })])).toBeNull();
    labCustoms.value = false;
    expect(kinBesidePlan(CHAT, [relOf(NOTE, "to", "made", { private: true })])).toBeNull();
    expect(kinBesidePlan(CHAT, [relOf({ ...PTY, id: "pty:9" }, "to", "opened")])).toBeNull();
    expect(kinBesidePlan({ ...CHAT, private: true }, [relOf(NOTE, "to")])).toBeNull();
  });

  it("is not offered with the lab off, a private row in front, no kin or another sidebar layout, and a key run then changes nothing", async () => {
    const off = async (said: string) => {
      politeText.value = "";
      expect(kinBesideTarget()).toBeNull();
      expect(cmd().available()).toBe(false);
      expect(cmd().title).toBe("Open this thread side by side");
      run();
      expect(layout.value).toBe(START);
      expect(toasts.value).toHaveLength(0);
      expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
      await settle();
      expect(politeText.value).toBe(said);
    };
    const nothing = "Nothing related to what is in front can open side by side here.";
    labKin.value = false;
    await off(""); // with the lab off, a recorded key says nothing about it
    labKin.value = true;

    sidebarEntries.value = [{ ...CHAT, private: true }, NOTE, PTY];
    await off(nothing);

    sidebarEntries.value = [CHAT];
    await off(nothing);

    sidebarEntries.value = [CHAT, NOTE, PTY];
    setSidebarLayout("browser", "window");
    await off(nothing);
  });

  it("can be found by search and given a key in Settings › General › Shortcuts", () => {
    const catalog = buildCatalog(ROOMS_PALETTE_COMMANDS, (n) => n in ROOMS_COMMANDS, []);
    const row = must(catalog.find((e) => e.cmd === "rooms.kinBeside"), "catalog row");
    expect(row.title).toBe("Open 3 side by side from this thread");
    expect(findActions(catalog, "side by side").map((e) => e.cmd)).toContain("rooms.kinBeside");
    expect(findActions(catalog, "related panes").map((e) => e.cmd)).toContain("rooms.kinBeside");
  });
});
