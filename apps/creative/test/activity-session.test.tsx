// @vitest-environment happy-dom
// What's happening (Labs) in a session: one calm line at the top tells the newest thing someone else did, "Kenji is
// writing" shows under the lane they type in, and what I type is shared as presence only while the switch is on.
import type { CollabStatus } from "@mini/sdk";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Session } from "../src/Session";

const fx = vi.hoisted(() => ({ room: undefined as unknown, settings: {} as Record<string, unknown> }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: { scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }), onScope: () => () => {}, room: async () => fx.room },
      get settings() { return fx.settings; },
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [], me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {}, close() {}, lookAt: vi.fn(),
    }),
  };
});

const rico = { id: "me", name: "Rico" };
const kenji = { id: "k", name: "Kenji" };
type Row = { id: string; value: unknown };
const cardRow = (id: string, text: string, at: number, by = kenji): Row => ({ id, value: { t: "card", text, lane: "ideas", by, at } });

function fakeRoom(list: Row[]) {
  const status: CollabStatus = "live";
  const watch = new Map<string, Set<() => void>>();
  let peers: unknown[] = [];
  const fire = (event: string) => { for (const cb of watch.get(event) ?? []) cb(); };
  return {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: rico }, status, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...list], arrangement: () => ({}), presence: () => peers, setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: () => void) {
      const set = watch.get(event) ?? new Set();
      set.add(cb); watch.set(event, set);
      return () => { set.delete(cb); };
    },
    add(row: Row) { list.push(row); fire("change"); },
    setPeers(next: unknown[]) { peers = next; fire("presence"); },
    get: (id: string) => list.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  fx.settings = {};
  vi.restoreAllMocks();
});

async function open(settings: Record<string, unknown>, list: Row[], onDoing?: (d: string | null) => void) {
  fx.settings = settings;
  fx.room = fakeRoom(list);
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} onDoing={onDoing} />, root); });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return fx.room as ReturnType<typeof fakeRoom>;
}
const line = () => root.querySelector<HTMLButtonElement>(".act-line");
const lineText = () => line()?.querySelector(".act-text")?.textContent;
const lane = (title: string) => root.querySelector(`section.lane[aria-label="${title}"]`) as HTMLElement;

it("changes nothing while the switch is off: no line, no writing, nothing shared", async () => {
  const room = await open({}, [cardRow("c1", "Bring snacks", Date.now())]);
  expect(line()).toBeNull();
  await act(async () => { room.setPeers([{ ...kenji, hue: 1, session: "s1", at: Date.now(), editing: "lane:ideas" }]); });
  expect(root.querySelector(".act-writing")).toBeNull();
  const field = lane("Ideas").querySelector(".lane-add textarea") as HTMLTextAreaElement;
  await act(async () => { field.value = "Hello"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(room.setPresence).not.toHaveBeenCalledWith(expect.objectContaining({ editing: expect.anything() }));
});

it("says what is there so far, then the newest thing someone else did, as a button to the list", async () => {
  const room = await open({ labsActivity: true }, [cardRow("c1", "Bring snacks", Date.now() - 60_000)]);
  expect(lineText()).toBe("So far: 1 card, from Kenji");
  await act(async () => { room.add(cardRow("c2", "Live music", Date.now())); });
  expect(lineText()).toBe("Kenji added “Live music” to Ideas");
  expect(line()?.classList.contains("fresh")).toBe(true);
  expect(line()?.getAttribute("aria-label")).toBe("Kenji added “Live music” to Ideas, just now. Show what's happening");
  await act(async () => { line()?.click(); });
  const rows = [...document.body.querySelectorAll(".act-row .act-row-text")].map((r) => r.textContent);
  expect(rows).toEqual(["Kenji added “Live music” to Ideas", "Kenji added “Bring snacks” to Ideas"]);
  expect(document.body.querySelector(".act-rule")?.textContent).toBe("Before you came in");
});

it("shows who is writing under their lane, and shares where I write while I type", async () => {
  const onDoing = vi.fn();
  const room = await open({ labsActivity: true }, [], onDoing);
  await act(async () => { room.setPeers([{ ...kenji, hue: 2, session: "s1", at: Date.now(), editing: "lane:ideas" }]); });
  expect(lane("Ideas").querySelector(".act-writing")?.textContent).toContain("Kenji is writing");
  await act(async () => { room.setPeers([{ ...kenji, hue: 2, session: "s1", at: Date.now() }]); });
  expect(lane("Ideas").querySelector(".act-writing")).toBeNull();
  const field = lane("Ideas").querySelector(".lane-add textarea") as HTMLTextAreaElement;
  await act(async () => { field.value = "Hello"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(room.setPresence).toHaveBeenCalledWith({ editing: "lane:ideas" });
  // App says the same on the list of sessions, in words, for Live now on Home.
  expect(onDoing).toHaveBeenLastCalledWith("writing in Ideas");
  await act(async () => { field.value = ""; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(room.setPresence).toHaveBeenLastCalledWith({ editing: null });
  expect(onDoing).toHaveBeenLastCalledWith(null);
  // Enter adds the card and empties the field without an input event: that is the end of the writing too.
  await act(async () => { field.value = "Live music"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  expect(room.setPresence).toHaveBeenLastCalledWith({ editing: "lane:ideas" });
  await act(async () => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 120)); });
  expect(room.setPresence).toHaveBeenLastCalledWith({ editing: null });
});
