// @vitest-environment happy-dom
// Names off (Labs) on the screen: whoever runs the session turns names off from More; then a pill says so for everyone,
// each Add box wears a mask and says "without your name", a new card goes in with no name at all, the card says
// Anonymous, only its writer (on this device) can put their name on it, and which card you are looking at is not shared.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mineKey, NAMES_ID } from "../src/namesOff";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown>, did: [] as string[], lookAt: undefined as unknown as ReturnType<typeof vi.fn> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
      shared: { show: () => {}, did: (words: string) => { fx.did.push(words); }, onOpen: () => () => {}, onInfo: () => () => {}, discuss: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: fx.lookAt,
    }),
  };
});

const by = { id: "me", name: "Rico" };
const ben = { id: "ben", name: "Ben" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, who = by): Row => ({ id, value: { t: "card", text, lane: "ideas", by: who, at: 10 } });
const anonRow = (id: string, text: string): Row => ({ id, value: { t: "card", text, lane: "ideas", anon: true, at: 20 } });
const namesRow = (off: boolean): Row => ({ id: NAMES_ID, value: { t: "names", off, by: ben, at: 5 } });

const team = (features?: string[]) => ({ features, scope: { kind: "project", key: "p", label: { workspace: "w", project: "p" }, self: by, capabilities: { canRead: true, canWrite: true, canArrange: true, canDelete: true, isPersonal: false } } });

function fakeRoom(list: Row[], more: object = {}) {
  const status: CollabStatus = "live";
  const watch = new Set<() => void>();
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      if (event !== "change") return () => {};
      watch.add(cb);
      return () => { watch.delete(cb); };
    },
    change: () => { for (const cb of watch) cb(); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
    ...more,
  };
}

let root: HTMLDivElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("div"));
  fx.lookAt = vi.fn(() => true);
  localStorage.clear();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  fx.did.length = 0;
  vi.restoreAllMocks();
});
const items = () => [...document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')];
const said = () => root.querySelector('main > span.sr-only[role="status"]')?.textContent;
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;
const field = () => lane("Ideas").querySelector<HTMLTextAreaElement>(".lane-add textarea") as HTMLTextAreaElement;
const card = (text: string) => [...root.querySelectorAll<HTMLElement>(".card")].find((c) => c.querySelector(".card-text")?.textContent === text);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 10)); });

async function open(settings: Record<string, unknown>, list: Row[], more?: object) {
  fx.settings = settings;
  fx.room = fakeRoom(list, more);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
async function moreMenu() {
  await act(() => { root.querySelector<HTMLElement>('header button[aria-label="More"]')?.click(); });
  return items().map((i) => i.textContent?.trim());
}

describe("names off", () => {
  it("offers nothing and changes nothing while the switch is off and names are on", async () => {
    await open({}, [cardRow("c1", "Hack week")]);
    expect(root.querySelector(".names-pill")).toBeNull();
    expect(field().placeholder).not.toMatch(/without your name/);
    expect(await moreMenu()).not.toContain("Turn names off");
  });

  it("lets whoever runs the session turn names off, and stops sharing the card they look at", async () => {
    const room = await open({ labsNamesOff: true }, [cardRow("c1", "Hack week")]);
    expect(await moreMenu()).toContain("Turn names off");
    await act(() => { items().find((i) => i.textContent?.trim() === "Turn names off")?.click(); });
    expect(room.update).toHaveBeenCalledWith(NAMES_ID, expect.objectContaining({ t: "names", off: true, by }));
    expect(fx.lookAt).toHaveBeenCalledWith(null);
  });

  it("offers it in a team session only where the team's Portal can do it", async () => {
    const row = () => items().find((i) => i.textContent?.includes("Turn names off")) as HTMLButtonElement;
    const old = await open({ labsNamesOff: true }, [cardRow("c1", "Hack week")], team());
    await moreMenu();
    expect(row().disabled).toBe(true);
    expect(row().textContent).toContain("Needs a newer version of your team's Portal");
    await act(() => { row().click(); });
    expect(old.update).not.toHaveBeenCalled();
    await act(() => render(null, root));
    await open({ labsNamesOff: true }, [cardRow("c1", "Hack week")], team(["unsigned"]));
    await moreMenu();
    expect(row().disabled).toBe(false);
  });

  it("says so where names are already off and the team's Portal is older", async () => {
    await open({}, [cardRow("c1", "Hack week"), namesRow(true)], team());
    await act(() => { root.querySelector<HTMLElement>(".names-pill")?.click(); });
    const note = document.body.querySelector(".names-note")?.textContent;
    expect(note).toContain("Names off needs a newer version of your team's Portal to work fully.");
    expect(note).not.toContain("Nobody here can see who wrote one");
  });

  it("shows the pill and a masked Add box for everyone once names are off, even with the switch off", async () => {
    const list = [cardRow("c1", "Hack week")];
    const room = await open({}, list);
    await settle();
    list.push(namesRow(true));
    await act(() => { room.change(); });
    await settle();
    expect(root.querySelector(".names-pill")?.textContent).toBe("Names off");
    expect(field().placeholder).toBe("Add an idea without your name");
    expect(lane("Ideas").querySelector(".lane-add.names-off .lane-mask")).not.toBeNull();
    expect(said()).toBe("Names are off. New cards go in without a name.");
    // The switch only offers the control: whoever runs the session can always turn names back on.
    expect(await moreMenu()).toContain("Turn names back on");
  });

  it("adds a card with no name at all while names are off", async () => {
    const room = await open({}, [namesRow(true)]);
    const f = field();
    f.focus();
    await act(() => { f.value = "Our standup runs long"; f.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await act(async () => { await Promise.resolve(); });
    const sent = room.update.mock.calls.find((c) => (c as unknown[])[0] !== NAMES_ID) as unknown as [string, Record<string, unknown>];
    expect(sent[1]).toMatchObject({ t: "card", text: "Our standup runs long", lane: "ideas", anon: true });
    expect(sent[1]).not.toHaveProperty("by");
    expect(JSON.parse(localStorage.getItem(mineKey("x1")) ?? "[]")).toEqual([sent[0]]);
  });

  it.each([[true, false], [false, true]])("shares that this person is writing, and offers a sketch with their name on it, only while names are on (off: %s)", async (off, shared) => {
    const room = await open({ labsActivity: true, labsDraw: true }, [namesRow(off)]);
    const f = field();
    f.focus();
    await act(() => { f.value = "Our standup"; f.dispatchEvent(new Event("input", { bubbles: true })); });
    await settle();
    expect((room.setPresence.mock.calls as unknown as [{ editing?: string | null }][]).some(([p]) => typeof p.editing === "string")).toBe(shared);
    expect(lane("Shortlist").querySelector(".ink-sketch-btn") !== null).toBe(shared);
  });

  it.each([[true, []], [false, ["added cards"]]])("tells the team's What changed list about a new card only while names are on (off: %s)", async (off, told) => {
    const room = await open({}, [namesRow(off)]);
    const f = field();
    f.focus();
    await act(() => { f.value = "Our standup runs long"; f.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => { f.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
    await settle();
    expect(room.update).toHaveBeenCalled();
    expect(fx.did).toEqual(told);
  });

  it("says Anonymous on a card with no name, and lets only its writer put their name on it", async () => {
    localStorage.setItem(mineKey("x1"), JSON.stringify(["a1"]));
    const room = await open({}, [namesRow(true), anonRow("a1", "Mine, quietly"), anonRow("a2", "Someone else's")]);
    for (const t of ["Mine, quietly", "Someone else's"]) expect(card(t)?.querySelector(".card-foot .by")?.textContent).toBe("Anonymous");
    expect(root.textContent).not.toContain("Rico");

    await act(() => { card("Someone else's")?.querySelector<HTMLElement>('button[aria-label^="More for"]')?.click(); });
    expect(items().map((i) => i.textContent?.trim())).not.toContain("Put my name on it");
    await act(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });

    await act(() => { card("Mine, quietly")?.querySelector<HTMLElement>('button[aria-label^="More for"]')?.click(); });
    await act(() => { items().find((i) => i.textContent?.trim() === "Put my name on it")?.click(); });
    expect(room.patch).toHaveBeenCalledWith("a1", expect.objectContaining({ by }), expect.objectContaining({ anon: true }));
  });

  it("does not share which card someone is on while names are off", async () => {
    await open({}, [namesRow(true), cardRow("c1", "Hack week")]);
    await settle();
    fx.lookAt.mockClear();
    await act(() => { card("Hack week")?.dispatchEvent(new FocusEvent("focusin", { bubbles: true })); });
    expect(fx.lookAt).not.toHaveBeenCalledWith("c1");
  });

  it("shows a signed card's writer and that it was written without a name", async () => {
    await open({}, [{ id: "a1", value: { t: "card", text: "Owned up", lane: "ideas", anon: true, at: 20, by: ben, named: 30 } }]);
    const by = card("Owned up")?.querySelector(".card-foot .by");
    expect(by?.textContent).toBe("Ben");
    expect(by?.getAttribute("title")).toBe("Written without a name. Ben put their name on it later.");
  });
});
