// @vitest-environment happy-dom
// Kin, round two hundred and forty-six (frame/sidebar/kinFoundFile.ts `openFoundFileFor`, `renamedTitle`): a found file moved
// in the Terminal with git. The Agent follows a rename git has recorded and publishes the row under its new name, so the
// thread's button, the row's menu and the palette offer it by that name with no change here; a press the Agent followed this
// way answers the new name (a title, never a path), and the status line says the file opened under it. Nothing with the lab off.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ViewItem } from "../../state/layout";
import { politeText } from "../../state/announce";
import { labKin, resetLabsForTest } from "../../state/labs";
import { __resetRoomsForTests, kinShown, saveAsRoom } from "../../state/roomsStore";
import { folded, now, setSidebarLayout, sidebarEntries } from "../../state/sidebar";
import { keyOf, type SbEntry } from "../../state/sidebarModel";
import { apps, focusedId, layout, paletteOpen, sidebarSheet, toasts, winW } from "../../state/store";
import { paletteCommands } from "../commands";
import { KIN_FILE_PREFIX } from "../roomsCommands";
import { sidebarCommand } from "./commands";
import { foundFileMenu, KIN_OPEN_FILE, openFoundFileFor, renamedTitle } from "./kinFoundFile";
import { RoomsList } from "./Rooms";

vi.mock("./commands", () => ({ sidebarCommand: vi.fn(), sidebarQuery: vi.fn() }));
function must<T>(v: T | null | undefined, what = "value"): T { if (v == null) throw new Error(`missing ${what}`); return v; }

const A = "dev.mini.agent";
const N = "dev.mini.notes";
const E = "dev.mini.editor";
const T = 1_800_000_000_000;
const v = (id: string, appId = id): ViewItem => ({ id, appId, viewId: "main", slot: "pane" });
const app = (id: string, name: string) => ({ id, enabled: true, scope: { kind: "local" }, manifest: { name, capabilities: [], views: [{ id: "main", title: name, slots: ["pane", "dock", "sidebar-panel"] }] } }) as never;
const OPEN = [{ id: KIN_OPEN_FILE, label: "Open in the Editor" }];
const CHAT: SbEntry = { appId: A, id: "c1", kind: "chat", title: "Queues chat", ownerInstance: "a", state: { active: true }, lastActiveAt: T - 100 };
const FILE: SbEntry = { appId: A, id: "found:r1:f0", kind: "item", title: "queue.ts", parentId: "c1", lastActiveAt: T - 300, from: [{ rel: "made", id: "c1" }], actions: OPEN };
/** The same row as the Agent publishes it once it followed git's rename: the same id and action, its new name. */
const FILE_MOVED: SbEntry = { ...FILE, title: "ring.ts" };

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  localStorage.clear();
  sessionStorage.clear();
  winW.value = 1400;
  apps.value = [app(A, "Agent"), app(N, "Notes"), app(E, "Editor")];
  sidebarEntries.value = [CHAT, FILE];
  folded.value = new Set();
  now.value = T;
  layout.value = { mode: 2, items: [v("a", A), v("n", N)] };
  focusedId.value = "a";
  toasts.value = [];
  paletteOpen.value = false;
  sidebarSheet.value = false;
  setSidebarLayout("rooms", "window");
  resetLabsForTest();
  __resetRoomsForTests("");
  politeText.value = "";
  vi.mocked(sidebarCommand).mockReset();
  vi.mocked(sidebarCommand).mockResolvedValue({ done: true, title: "ring.ts" });
});
afterEach(() => {
  act(() => { render(null, root); });
  root.remove();
  resetLabsForTest();
  __resetRoomsForTests("");
});

const said = async () => { for (let i = 0; i < 4; i++) await Promise.resolve(); return politeText.value; };
const itemOf = (title: string) => must([...root.querySelectorAll<HTMLElement>(".rm-kin-item")].find((b) => b.querySelector(".t")?.textContent === title), `item ${title}`);
const fileBtnOf = (title: string) => itemOf(title).closest("li")?.querySelector<HTMLButtonElement>(".rm-kin-file") ?? null;
const roomWithChat = () => {
  act(() => { labKin.value = true; });
  saveAsRoom({ name: "Research" });
  act(() => render(h(RoomsList, { onMenu: vi.fn() }), root));
  act(() => { kinShown.value = keyOf(CHAT); });
};
const fileRows = () => paletteCommands().filter((c) => c.name.startsWith(KIN_FILE_PREFIX));

describe("a found file git records as renamed", () => {
  it("says it opened under its new name when the Agent followed the rename on the press", async () => {
    roomWithChat();
    act(() => { must(fileBtnOf("queue.ts"), "file button").click(); });
    expect(vi.mocked(sidebarCommand)).toHaveBeenCalledWith(FILE, "action", { action: KIN_OPEN_FILE });
    expect(await said()).toBe("Opened ring.ts in the Editor (renamed from queue.ts).");
  });

  it("is offered by its new name on the thread, in the row's menu and in the palette once the Agent publishes it again", async () => {
    roomWithChat();
    act(() => { sidebarEntries.value = [CHAT, FILE_MOVED]; });
    expect(fileBtnOf("ring.ts")).not.toBeNull();
    expect(foundFileMenu(FILE_MOVED)?.words).toBe("Open ring.ts in the Editor");
    expect(fileRows().map((c) => c.title)).toEqual(["Open ring.ts in the Editor"]);
    vi.mocked(sidebarCommand).mockResolvedValue({ done: true });
    act(() => { must(fileBtnOf("ring.ts"), "file button").click(); });
    expect(await said()).toBe("Opened ring.ts in the Editor.");
  });

  it("keeps the usual words for an answer with no new name, the same name, or an odd one", async () => {
    act(() => { labKin.value = true; });
    for (const title of [undefined, "queue.ts", " queue.ts ", "", 7, "src/ring.ts", "a\u0007b", "x".repeat(121)]) {
      vi.mocked(sidebarCommand).mockResolvedValue({ done: true, title });
      politeText.value = "";
      expect(await openFoundFileFor({ entry: FILE, private: false }, "queue.ts")).toBe("opened");
      expect(politeText.value, String(title)).toBe("Opened queue.ts in the Editor.");
    }
    // A gone answer never names a new name.
    vi.mocked(sidebarCommand).mockResolvedValue({ done: false, gone: true, title: "ring.ts" });
    expect(await openFoundFileFor({ entry: FILE, private: false }, "queue.ts")).toBe("gone");
    expect(politeText.value).toBe("queue.ts is no longer in the workspace, so nothing opened.");
  });

  it("reads a new name only as a short plain name other than the one pressed", () => {
    expect(renamedTitle("ring.ts", "queue.ts")).toBe("ring.ts");
    expect(renamedTitle(" ring.ts ", "queue.ts")).toBe("ring.ts");
    expect(renamedTitle("queue.ts", "queue.ts")).toBeUndefined();
    expect(renamedTitle("lib/ring.ts", "queue.ts")).toBeUndefined();
    expect(renamedTitle("lib\\ring.ts", "queue.ts")).toBeUndefined();
    expect(renamedTitle("ring​.ts", "queue.ts")).toBeUndefined();
    expect(renamedTitle(null, "queue.ts")).toBeUndefined();
  });

  it("asks nothing and offers nothing with the lab off", async () => {
    expect(await openFoundFileFor({ entry: FILE, private: false }, "queue.ts")).toBeNull();
    expect(foundFileMenu(FILE_MOVED)).toBeNull();
    expect(fileRows()).toEqual([]);
    expect(vi.mocked(sidebarCommand)).not.toHaveBeenCalled();
    expect(politeText.value).toBe("");
  });
});
