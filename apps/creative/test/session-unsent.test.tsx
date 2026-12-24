// @vitest-environment happy-dom
// A card half written when the person leaves the session is still in its field when they come back; another session does
// not get it, a card that was added is not offered again, and another person or workspace never sees it. The same goes for a
// card's edit that was not saved, and the list says which sessions hold either.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App";

type Scope = { kind: string; key: string; label: { workspace: string }; self?: { id: string; name: string } };
const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>(), scope: undefined as unknown, onScope: new Set<(s: unknown) => void>() }));
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: {
  collab: {
    scope: () => fx.scope,
    onScope: (fn: (s: unknown) => void) => { fx.onScope.add(fn); return () => { fx.onScope.delete(fn); }; },
    room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
  },
  onViewParams: () => () => {},
  activeInterval: () => () => {},
  settings: {}, on: () => () => {},
  ui: { setTitle: () => {} },
} }));

const by = { id: "me", name: "Rico" };
const home: Scope = { kind: "personal", key: "k", label: { workspace: "k" }, self: by };
function fakeRoom(entries: { id: string; value: unknown }[]) {
  return {
    scope: home, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: () => () => {}, get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}), batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
}

let root: HTMLDivElement;
beforeEach(async () => {
  fx.scope = home;
  fx.onScope.clear();
  fx.rooms.set("sessions", fakeRoom([
    { id: "x1", value: { title: "Offsite ideas", kind: "brainstorm", by, at: 1 } },
    { id: "x2", value: { title: "Hack week", kind: "brainstorm", by, at: 2 } },
  ]));
  fx.rooms.set("*", fakeRoom([]));
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(<App />, root); });
  await settle();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll(".slide-out")) n.remove();
});

const settle = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
async function enter(title: string) {
  const row = [...root.querySelectorAll<HTMLButtonElement>(".session-open")].find((b) => b.textContent?.includes(title));
  if (!row) throw new Error(`Missing row ${title}`);
  await act(async () => { row.click(); });
  await settle();
}
async function leave() {
  await act(async () => { root.querySelector<HTMLButtonElement>("header.bar button[aria-label='All sessions']")?.click(); });
  await settle();
}
const field = (lane: string) => {
  const el = root.querySelector<HTMLTextAreaElement>(`main.session section.lane[aria-label="${lane}"] .lane-add textarea`);
  if (!el) throw new Error(`Missing add field of ${lane}`);
  return el;
};
const type = (el: HTMLTextAreaElement, v: string) => act(() => { el.value = v; el.dispatchEvent(new Event("input", { bubbles: true })); });

it("finds the words where they were on coming back, in that session and lane only", async () => {
  await enter("Offsite ideas");
  await type(field("Shortlist"), "Ask the team about da");
  await leave();
  expect(root.querySelector("main.session")).toBeNull();
  await enter("Hack week");
  expect(field("Shortlist").value).toBe("");
  await leave();
  await enter("Offsite ideas");
  expect(field("Shortlist").value).toBe("Ask the team about da");
  expect(field("Ideas").value).toBe("");
});

it("does not bring back words that were added or cleared", async () => {
  await enter("Offsite ideas");
  await type(field("Ideas"), "Try Lisbon");
  await act(async () => { field("Ideas").form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await settle();
  await type(field("Shortlist"), "Never mind");
  await type(field("Shortlist"), "");
  await leave();
  await enter("Offsite ideas");
  expect(field("Ideas").value).toBe("");
  expect(field("Shortlist").value).toBe("");
});

it("forgets the words when someone else signs in", async () => {
  await enter("Offsite ideas");
  await type(field("Ideas"), "Only mine");
  await leave();
  await act(async () => {
    fx.scope = { ...home, self: { id: "amy", name: "Amy" } };
    for (const fn of [...fx.onScope]) fn(fx.scope);
  });
  await settle();
  await enter("Offsite ideas");
  expect(field("Ideas").value).toBe("");
});

const unfinished = () => [...root.querySelectorAll(".session-row")].filter((r) => r.querySelector(".unfinished")).map((r) => r.querySelector(".t")?.textContent);

it("says on the list which session holds an unfinished card, until it is finished", async () => {
  expect(unfinished()).toEqual([]);
  await enter("Offsite ideas");
  await type(field("Ideas"), "Half a thou");
  await leave();
  expect(unfinished()).toEqual(["Offsite ideas"]);
  expect(root.querySelector(".unfinished")?.textContent).toBe("Unfinished card");
  await enter("Offsite ideas");
  await type(field("Ideas"), "");
  await leave();
  expect(unfinished()).toEqual([]);
});

describe("an edit of a card", () => {
  const cardRow = (text = "Hack week") => ({ id: "c1", value: { t: "card", text, lane: "ideas", by, at: 1 } });
  const editor = () => root.querySelector<HTMLTextAreaElement>(".card-edit textarea");
  const startEdit = async () => {
    const card = root.querySelector<HTMLElement>('[data-card="c1"]');
    if (!card) throw new Error("Missing card");
    await act(() => { card.focus(); card.dispatchEvent(new KeyboardEvent("keydown", { key: "e", bubbles: true, cancelable: true })); });
    const el = editor();
    if (!el) throw new Error("Missing card edit");
    return el;
  };
  const submit = () => act(async () => { editor()?.form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  let room: ReturnType<typeof fakeRoom>;
  beforeEach(() => { room = fakeRoom([cardRow()]); fx.rooms.set("*", room); });

  it("is open again with its words on coming back, saves as one, and does not take the keyboard", async () => {
    await enter("Offsite ideas");
    await type(await startEdit(), "Hack week in Ma");
    await leave();
    expect(unfinished()).toEqual(["Offsite ideas"]);
    await enter("Offsite ideas");
    expect(editor()?.value).toBe("Hack week in Ma");
    expect(document.activeElement).not.toBe(editor());
    await submit();
    await settle();
    expect(room.patch).toHaveBeenCalledExactlyOnceWith("c1", { text: "Hack week in Ma" }, expect.objectContaining({ text: "Hack week" }));
    await leave();
    expect(unfinished()).toEqual([]);
    await enter("Offsite ideas");
    expect(editor()).toBeNull();
  });

  it("is not kept once cancelled, or when no word was changed", async () => {
    await enter("Offsite ideas");
    await startEdit();
    await leave();
    expect(unfinished()).toEqual([]);
    await enter("Offsite ideas");
    expect(editor()).toBeNull();
    const el = await startEdit();
    await type(el, "Something else");
<<<<<<< HEAD
    // Escape only closes the edit and keeps the change (session-card-edit.test.tsx); Cancel lets it go.
    await act(() => { [...root.querySelectorAll<HTMLButtonElement>(".card-edit button")].find((b) => b.textContent === "Cancel")?.click(); });
    expect(editor()).toBeNull();
=======
    await act(() => { [...(el.form?.querySelectorAll("button") ?? [])].find((b) => b.textContent === "Cancel")?.click(); });
>>>>>>> origin/main
    await leave();
    expect(unfinished()).toEqual([]);
  });

  it("is kept when Escape closes it, and Edit brings its words back", async () => {
    await enter("Offsite ideas");
    const el = await startEdit();
    await type(el, "Something else");
    await act(() => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    expect(editor()).toBeNull();
    await leave();
    expect(unfinished()).toEqual(["Offsite ideas"]);
    await enter("Offsite ideas");
    expect((editor() ?? await startEdit()).value).toBe("Something else");
  });

  it("says so, and keeps the words to copy, when the card was changed or deleted meanwhile", async () => {
    await enter("Offsite ideas");
    await type(await startEdit(), "Hack week in Ma");
    await leave();
    fx.rooms.set("*", fakeRoom([cardRow("Hack month")]));
    await enter("Offsite ideas");
    expect(editor()?.value).toBe("Hack week in Ma");
    expect(root.querySelector(".card-edit [role=alert]")?.textContent).toContain("Hack month");
    await leave();
    fx.rooms.set("*", fakeRoom([]));
    await enter("Offsite ideas");
    expect(root.querySelector<HTMLInputElement>('input[aria-label="Card draft"]')?.value).toBe("Hack week in Ma");
    await leave();
    expect(unfinished()).toEqual([]);
  });

  it("is forgotten when someone else signs in", async () => {
    await enter("Offsite ideas");
    await type(await startEdit(), "Only mine");
    await leave();
    await act(async () => {
      fx.scope = { ...home, self: { id: "amy", name: "Amy" } };
      for (const fn of [...fx.onScope]) fn(fx.scope);
    });
    await settle();
    await enter("Offsite ideas");
    expect(editor()).toBeNull();
  });
});
