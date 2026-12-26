// @vitest-environment happy-dom
// "Add to a task…" (addToTask.ts): a session linked to a task on Board. Board gets exactly the keys it takes and nothing of
// who is here, what the cards say or how people voted; what it keeps opens the same session again, as the list has it now.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fx = vi.hoisted(() => ({
  rooms: new Map<string, unknown>(), openView: vi.fn(), apps: [] as unknown, mayWrite: true, params: null as null | ((p: unknown) => unknown),
}));
vi.mock("@mini/sdk", async (original) => ({
  ...(await original<object>()),
  mini: {
    collab: {
      scope: () => ({ kind: "workspace", key: "k", label: { workspace: "k" }, capabilities: { isPersonal: false } }), onScope: () => () => {},
      teamScope: () => ({ capabilities: { canWrite: fx.mayWrite } }),
      room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
    },
    onViewParams: (fn: (p: unknown) => unknown) => { fx.params = fn; return () => { fx.params = null; }; },
    activeInterval: () => () => {}, settings: {}, on: () => () => {},
    request: async () => fx.apps,
    kv: { get: async () => undefined, set: async () => {} },
    ui: { setTitle: () => {}, openView: (o: unknown) => fx.openView(o) },
  },
  liveSession: () => ({
    snapshot: () => ({ state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Asha", hand: false, host: false }, hostHere: false, canStart: true, canControl: false, canTakeOver: false }),
    subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
  }),
}));
import { toTask } from "../src/addToTask";
import { App } from "../src/App";
import { LIMITS, parseParams } from "../src/model";
import { Session } from "../src/Session";

const by = { id: "me", name: "Asha" }, priya = { id: "u-priya", name: "Priya" };
function fakeRoom(initial: { id: string; value: unknown }[], readOnly = false) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  return {
    scope: { kind: "workspace", key: "k", label: { workspace: "k" }, self: by, capabilities: { canArrange: !readOnly, canRead: true, canWrite: !readOnly, isPersonal: false } }, status: "live", readOnly,
    capabilities: { canArrange: !readOnly, canRead: true, canWrite: !readOnly },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(), patch: vi.fn(async () => {}), batch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { entries = [...entries.filter((e) => e.id !== id), { id, value }]; for (const fn of listeners) fn(); }),
  };
}
const CARDS = [
  { id: "c1", value: { t: "card", text: "Hack week", lane: "ideas", by, at: 1 } },
  { id: "c2", value: { t: "card", text: "Customer day", lane: "ideas", by: priya, at: 2 } },
  { id: "v:c2:me", value: { t: "vote", card: "c2", by, at: 3 } },
  { id: "rules", value: { t: "rules", votes: 0, hidden: true, by, at: 4 } },
];

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.rooms.clear(); fx.openView.mockReset(); fx.apps = [{ id: "dev.mini.teamboard", enabled: true }];
});
afterEach(async () => { await act(() => render(null, root)); document.body.innerHTML = ""; });
const flush = async () => { await act(async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); }); };
const press = async (el: HTMLElement | null | undefined) => { expect(el).toBeTruthy(); await act(async () => { el?.click(); }); await flush(); };
const inMore = async () => {
  await press(root.querySelector<HTMLElement>('header.bar button[aria-label="More"]'));
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === "Add to a task…");
};
async function openSession(cards: { id: string; value: unknown }[], readOnly = false) {
  fx.rooms.set("*", fakeRoom(cards, readOnly));
  await act(async () => { render(<Session opening={{ session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush();
}
const LINK = { session: "s-offsite", title: "Offsite ideas", kind: "brainstorm" };

describe("what Board is given", () => {
  it("is exactly the link: one line of title, and a way back parseParams reads as it is", () => {
    const { addWork } = toTask({ session: "s-1", title: `  Q4\n\u0007\u0085plan ${"x".repeat(200)}`, kind: "review" }, 5);
    expect(Object.keys(addWork)).toEqual(["v", "id", "at", "from", "title", "back"]);
    expect(addWork).toMatchObject({ v: 1, at: 5, from: "creative" });
    expect(addWork.id).toMatch(/^[a-z0-9]{16}$/);
    expect(addWork.title).toMatch(/^Q4 plan x+…$/);
    expect(addWork.title.length).toBeLessThanOrEqual(LIMITS.title);
    expect(Object.keys(addWork.back)).toEqual(["session", "title", "kind"]);
    expect(parseParams(addWork.back)).toEqual(addWork.back);
  });
});

describe("Add to a task…", () => {
  it("opens Board from More with the link alone: no card, name, vote or count", async () => {
    await openSession(CARDS);
    await press(await inMore());
    expect(fx.openView).toHaveBeenCalledTimes(1);
    const o = fx.openView.mock.calls[0]?.[0];
    expect(o).toEqual({ app: "dev.mini.teamboard", view: "main", params: { addWork: { v: 1, id: expect.any(String), at: expect.any(Number), from: "creative", title: "Offsite ideas", back: LINK } } });
    expect(JSON.stringify(o)).not.toMatch(/Hack|Customer|Asha|Priya|u-priya|vote|hidden/i);
  });

  it("is in What next at the recap's foot too", async () => {
    await openSession(CARDS);
    await press(root.querySelector<HTMLElement>(".recap-toggle"));
    await press([...root.querySelectorAll<HTMLElement>(".recap-foot button")].find((b) => b.textContent?.trim() === "What next"));
    await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === "Add to a task…"));
    expect(fx.openView.mock.calls[0]?.[0].params.addWork.back).toEqual(LINK);
  });

  it("is offered neither in More nor in What next where the person's access to the team is view only: Board would refuse it", async () => {
    fx.mayWrite = false;
    try {
      await openSession(CARDS, true);
      expect(await inMore()).toBeUndefined();
      expect(document.querySelectorAll('[role="menuitem"]').length).toBeGreaterThan(0);
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await press(root.querySelector<HTMLElement>(".recap-toggle"));
      await press([...root.querySelectorAll<HTMLElement>(".recap-foot button")].find((b) => b.textContent?.trim() === "What next"));
      const rows = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].map((i) => i.textContent?.trim());
      expect(rows).toContain("Put on a board");
      expect(rows).not.toContain("Add to a task…");
      expect(rows).not.toContain("Make tasks…");
    } finally { fx.mayWrite = true; }
  });

  it("links a session with no cards yet, and one the person can only look at: nothing is written here", async () => {
    await openSession([], true);
    const room = fx.rooms.get("*") as ReturnType<typeof fakeRoom>;
    await press(await inMore());
    expect(fx.openView.mock.calls[0]?.[0].app).toBe("dev.mini.teamboard");
    expect(room.update).not.toHaveBeenCalled();
  });

  it.each([
    [[], "Board is not installed here. Install it from the Library, then try again."],
    [[{ id: "dev.mini.teamboard", enabled: false }], "Board is turned off. Turn it on in the Library, then try again."],
  ])("says so in words when Board cannot open", async (apps, words) => {
    fx.apps = apps;
    await openSession(CARDS);
    await press(await inMore());
    expect(fx.openView).not.toHaveBeenCalled();
    expect(root.querySelector(".creative-notice")?.textContent).toContain(words);
  });
});

describe("opened again from the task", () => {
  const mount = async (listed: { id: string; value: unknown }[]) => {
    const list = fakeRoom(listed);
    fx.rooms.set("sessions", list); fx.rooms.set("*", fakeRoom(CARDS));
    await act(async () => { render(<App />, root); });
    await flush();
    await act(async () => { await fx.params?.(LINK); });
    await flush();
    return list;
  };

  it("opens the session under the title Priya has since given it, and leaves the list, its times included, alone", async () => {
    const list = await mount([{ id: "s-offsite", value: { title: "Offsite, final", kind: "brainstorm", starts: 1000, ends: 2000, by: priya, at: 1 } }]);
    expect(root.querySelector("main.session")?.textContent).toContain("Offsite, final");
    expect(root.textContent).not.toContain("Offsite ideas");
    expect(list.update).not.toHaveBeenCalled();
    expect(list.get("s-offsite")?.value).toMatchObject({ title: "Offsite, final", starts: 1000, ends: 2000 });
  });

  it("still lists a session this list does not have, so it can be found again", async () => {
    const list = await mount([]);
    expect(root.querySelector("main.session")?.textContent).toContain("Offsite ideas");
    expect(list.update).toHaveBeenCalledWith("s-offsite", expect.objectContaining({ title: "Offsite ideas", kind: "brainstorm" }));
  });
});
