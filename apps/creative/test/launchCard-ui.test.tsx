// @vitest-environment happy-dom
// Launch cards (Labs; src/LaunchSheet.tsx, src/LaunchShelf.tsx): the sheet opens with the card already made from the
// session, a person can rename it and pick a colour, Post puts it in this workspace's Launches room, and the shelf on
// Home shows it with Open session and, for whoever posted it, Take down with Undo.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Entry, Item } from "../src/model";

const fx = vi.hoisted(() => ({ rooms: new Map<string, ReturnType<typeof Object>>(), settings: {} as Record<string, unknown> }));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: { scope: () => ({ kind: "team", key: "t", label: { workspace: "Design" } }), onScope: () => () => {}, room: async (name: string) => fx.rooms.get(name) },
    get settings() { return fx.settings; }, on: () => () => {},
  },
}));
import { LaunchSheet } from "../src/LaunchSheet";
import { LaunchShelf } from "../src/LaunchShelf";
import { launchId, LAUNCHES_ROOM } from "../src/launchCard";

const asha = { id: "a", name: "Asha" }, ben = { id: "b", name: "Ben" };
function fakeRoom(initial: { id: string; value: unknown }[] = []) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  const tell = () => { for (const fn of listeners) fn(); };
  return {
    scope: { kind: "team", key: "t", label: { workspace: "Design" }, self: asha }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(), patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter((e) => e.id !== id), { id, value }]; tell(); }),
    remove: vi.fn(async (id: string) => { entries = entries.filter((e) => e.id !== id); tell(); }),
  };
}
const entries: Entry<Item>[] = [
  { id: "c1", value: { t: "card", text: "Ask support first", lane: "ideas", by: ben, at: 1 } },
  { id: "c2", value: { t: "card", text: "Ship on Friday", lane: "ideas", by: asha, at: 2 } },
  { id: "v1", value: { t: "vote", card: "c1", by: asha, at: 3 } },
];

let root: HTMLDivElement;
const flush = async () => { for (let i = 0; i < 6; i++) await act(async () => { await Promise.resolve(); }); };
const button = (name: string): HTMLButtonElement => {
  const b = [...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === name);
  if (!b) throw new Error(`No button called ${name}`);
  return b;
};
const has = (name: string) => [...root.querySelectorAll("button")].some((b) => b.textContent?.trim() === name);
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); fx.rooms.clear(); fx.settings = { labsLaunchCard: true }; localStorage.clear(); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

describe("the launch card sheet", () => {
  it("opens with the card made, then posts it to the workspace's Launches room in the chosen colour", async () => {
    const room = fakeRoom();
    fx.rooms.set(LAUNCHES_ROOM, room);
    await act(() => render(<LaunchSheet session="s1" title="Launch plan" kind="brainstorm" entries={entries} me={asha} day={1_800_000_000_000} onClose={() => {}} />, root));
    await flush();
    const card = root.querySelector(".launch-card");
    expect(card?.textContent).toContain("Launch plan");
    expect(card?.textContent).toContain("Top pick: Ask support first");
    expect(root.textContent).toContain("Everyone in Design sees it on Creative's Home.");
    expect(root.querySelector<HTMLElement>('ul[aria-label="Credits"]')?.tabIndex).toBe(0);
    const violet = root.querySelector<HTMLButtonElement>('[role="radio"][aria-label="Violet"]');
    if (!violet) throw new Error("No Violet swatch");
    await act(() => { violet.click(); });
    expect(violet.getAttribute("aria-checked")).toBe("true");
    expect([...root.querySelectorAll('[role="radio"]')].filter((r) => r.getAttribute("tabindex") === "0")).toHaveLength(1);
    await act(() => { violet.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true })); });
    expect(root.querySelector('[role="radio"][aria-label="Green"]')?.getAttribute("aria-checked")).toBe("true");
    await act(() => { root.querySelector('[role="radio"][aria-label="Green"]')?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    await act(() => { button("Post to Launches").click(); });
    await flush();
    expect(room.update).toHaveBeenCalledTimes(1);
    const [id, value] = room.update.mock.calls[0] as [string, { tone: string; title: string; by: { id: string }; credits: { id: string }[] }];
    expect(id).toBe(launchId("s1"));
    expect(value.tone).toBe("agent");
    expect(value.by.id).toBe("a");
    expect(value.credits.map((c) => c.id)).toEqual(["b", "a"]);
    expect(has("Update the card") || has("Done")).toBe(true);
  });
});

describe("the Launches shelf", () => {
  it("shows the newest cards with Open session, and lets the poster take one down and put it back", async () => {
    const room = fakeRoom();
    fx.rooms.set(LAUNCHES_ROOM, room);
    await act(() => render(<LaunchSheet session="s1" title="Launch plan" kind="brainstorm" entries={entries} me={asha} day={1} onClose={() => {}} />, root));
    await flush();
    await act(() => { button("Post to Launches").click(); });
    await flush();
    await act(() => render(null, root));
    const onOpen = vi.fn();
    await act(() => render(<LaunchShelf onOpen={onOpen} />, root));
    await flush();
    expect(root.querySelector("h2")?.textContent).toContain("Launches");
    expect(root.querySelector(".launch-card")?.textContent).toContain("Launch plan");
    await act(() => { button("Open session").click(); });
    expect(onOpen).toHaveBeenCalledWith({ session: "s1", title: "Launch plan", kind: "brainstorm" });
    await act(() => { button("Take down").click(); });
    await flush();
    expect(room.remove).toHaveBeenCalledWith(launchId("s1"));
    expect(root.textContent).toContain("Card taken down.");
    await act(() => { button("Undo").click(); });
    await flush();
    expect(room.entries().map((e) => e.id)).toEqual([launchId("s1")]);
  });
  it("shows nothing while the workspace has no launches", async () => {
    fx.rooms.set(LAUNCHES_ROOM, fakeRoom());
    await act(() => render(<LaunchShelf onOpen={() => {}} />, root));
    await flush();
    expect(root.querySelector(".launch-shelf")).toBeNull();
  });
});
