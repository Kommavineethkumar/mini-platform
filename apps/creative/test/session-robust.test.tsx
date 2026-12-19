// @vitest-environment happy-dom
// Batch 59: the board under bad conditions. A change that fails can be made again without retyping or losing Undo,
// and a card someone else deletes while it is being edited here leaves the draft to copy.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollabError } from "@mini/sdk";
import { EDIT_GONE, EDIT_MOVED, Session } from "../src/Session";
import { NARROW } from "../src/LaneSwitch";

const fx = vi.hoisted(() => ({ room: undefined as unknown }));

vi.mock("@mini/sdk", async original => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      collab: {
        scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
        onScope: () => () => {},
        room: async () => fx.room,
      },
      settings: {},
      on: () => () => {},
      ui: { setTitle: () => {} },
    },
    liveSession: () => ({
      snapshot: () => ({
        state: null, phase: "idle", people: [], hands: [], bursts: [],
        me: { id: "me", name: "Rico", hand: false, host: false },
        hostHere: false, canStart: true, canControl: false, canTakeOver: false,
      }),
      subscribe: () => () => {},
      close() {},
      spotlight: vi.fn(async () => ({ ok: true })),
      lookAt: vi.fn(),
    }),
  };
});

type Row = { id: string; value: unknown };
type Listener = (e: Record<string, unknown>) => void;
const me = { id: "me", name: "Rico" };
const amy = { id: "amy", name: "Amy" };
const card = (id: string, text: string, by = me): Row => ({ id, value: { t: "card", text, lane: "ideas", by, at: 1 } });
const offline = () => new CollabError("collab_offline", "The shared change was not confirmed.");

function fakeRoom(rows: Row[]) {
  const watch = new Map<string, Set<Listener>>();
  const emit = (event: string, e: Record<string, unknown>) => { for (const cb of watch.get(event) ?? []) cb(e); };
  const room = {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: me },
    status: "live" as string, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...rows], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      if (!watch.has(event)) watch.set(event, new Set());
      watch.get(event)!.add(cb);
      return () => { watch.get(event)?.delete(cb); };
    },
    changed: () => emit("change", {}),
    get: (id: string) => rows.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async (id: string, change: Record<string, unknown>) => {
      const r = rows.find(e => e.id === id);
      if (r) r.value = { ...(r.value as object), ...change };
      room.changed();
    }),
    update: vi.fn(async (id: string, value: unknown) => { rows.push({ id, value }); room.changed(); }),
    batch: vi.fn(async (ops: { op: string; id: string; value?: unknown }[]) => {
      for (const o of ops) {
        const i = rows.findIndex(e => e.id === o.id);
        if (o.op === "del" && i >= 0) rows.splice(i, 1);
        if (o.op === "set") rows.push({ id: o.id, value: o.value });
      }
      room.changed();
    }),
  };
  return room;
}

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")]
  .find(b => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const click = (el: Element | null | undefined) => act(async () => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); });
const undoNotice = () => root.querySelector(".creative-undo");
const menuItem = (text: string) => [...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(i => i.textContent?.trim() === text);

async function open(rows: Row[]) {
  const room = fakeRoom(rows);
  fx.room = room;
  await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
  await flush();
  return room;
}
const deleteCard = async (text: string) => {
  await click(named(`More for ${text}`));
  await click(menuItem("Delete"));
  await flush();
};
const type = (el: HTMLTextAreaElement | HTMLInputElement, text: string) => act(() => {
  el.value = text;
  el.dispatchEvent(new Event("input", { bubbles: true }));
});
const editTo = async (from: string, text: string) => {
  await click(named(`More for ${from}`));
  await click(menuItem("Edit"));
  const field = root.querySelector<HTMLTextAreaElement>(".card-edit textarea")!;
  await type(field, text);
  return field;
};

it("says a change that could not reach the room can be tried again, and deleting the card again brings back Undo", async () => {
  const room = await open([card("c1", "Hack week"), card("c2", "Customer day")]);
  room.batch.mockImplementationOnce(async () => { throw offline(); });
  await deleteCard("Hack week");
  expect(root.textContent).toContain("The card was not deleted: The shared change was not confirmed. Try again.");
  await deleteCard("Hack week");
  expect(root.textContent).not.toContain("The card was not deleted");
  expect(undoNotice()?.textContent).toContain("Card deleted");
});

it("keeps Undo while an earlier card draft waits to be reviewed", async () => {
  const room = await open([card("c1", "Hack week")]);
  room.update.mockImplementationOnce(async () => { throw offline(); });
  const field = root.querySelector<HTMLTextAreaElement>(".lane-add textarea")!;
  await type(field, "Team picnic");
  await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  await flush();
  expect(root.querySelector<HTMLInputElement>('input[aria-label="Card draft"]')?.value).toBe("Team picnic");
  await deleteCard("Hack week");
  expect(undoNotice()?.textContent).toContain("Card deleted");
  expect(root.querySelector<HTMLInputElement>('input[aria-label="Card draft"]')?.value).toBe("Team picnic");
});

it("does not mark a card put back with Undo as new", async () => {
  await open([card("c1", "Hack week", amy), card("c2", "Customer day")]);
  await deleteCard("Hack week");
  const undo = named("Undo");
  if (!undo) throw new Error("Missing Undo");
  undo.focus();
  await click(undo);
  await flush();
  const back = root.querySelector('[data-card="c1"]');
  expect(back).not.toBeNull();
  expect(back!.querySelector(".new-mark")).toBeNull();
  await vi.waitFor(() => expect(document.activeElement).toBe(back));
});

it("does not pull the keyboard away from a new draft when a slow Undo finishes", async () => {
  const rows = [card("c1", "Hack week"), card("c2", "Customer day")];
  const room = await open(rows);
  await deleteCard("Hack week");
  let complete: (() => void) | undefined;
  room.update.mockImplementationOnce((id, value) => new Promise<void>((resolve) => {
    complete = () => { rows.push({ id, value }); room.changed(); resolve(); };
  }));
  const undo = named("Undo");
  const draft = root.querySelector<HTMLTextAreaElement>(".lane-add textarea");
  if (!undo || !draft) throw new Error("Missing Undo or new-card field");
  undo.focus();
  await click(undo);
  expect(complete).toBeTypeOf("function");
  expect(root.querySelector('[data-card="c1"]')).toBeNull();

  draft.focus();
  await type(draft, "An idea for the next card");
  expect(document.activeElement).toBe(draft);
  await act(async () => { complete?.(); });
  await flush();
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, 16)));
  expect(root.querySelector('[data-card="c1"]')).not.toBeNull();
  expect(draft.value).toBe("An idea for the next card");
  expect(document.activeElement).toBe(draft);
});

it("keeps a newer card's Undo visible when an earlier Undo fails", async () => {
  const room = await open([card("c1", "Hack week"), card("c2", "Customer day")]);
  await deleteCard("Hack week");
  let refuse: (() => void) | undefined;
  room.update.mockImplementationOnce(() => new Promise<void>((_resolve, reject) => {
    refuse = () => reject(offline());
  }));
  await click(named("Undo"));
  if (!refuse) throw new Error("Undo did not start");

  await deleteCard("Customer day");
  expect(undoNotice()?.textContent).toContain("Card deleted");
  await act(async () => { refuse?.(); });
  await flush();
  expect(root.textContent).not.toContain("The card could not be put back");
  expect(undoNotice()?.textContent).toContain("Card deleted");

  await click(named("Undo"));
  await flush();
  expect(room.update).toHaveBeenCalledTimes(2);
  expect(root.querySelector('[data-card="c1"]')).toBeNull();
  expect(root.querySelector('[data-card="c2"]')).not.toBeNull();
});

it("still explains a failed Undo on the current card", async () => {
  const room = await open([card("c1", "Hack week")]);
  await deleteCard("Hack week");
  room.update.mockImplementationOnce(async () => { throw offline(); });
  await click(named("Undo"));
  await flush();
  expect(root.textContent).toContain("The card could not be put back");
  expect(room.update).toHaveBeenCalledTimes(1);
  expect(root.querySelector('[data-card="c1"]')).toBeNull();
});

it("opens the edit again with what was written when the change was not stored", async () => {
  const room = await open([card("c1", "Hack week")]);
  room.patch.mockImplementationOnce(async () => { throw offline(); });
  const field = await editTo("Hack week", "Hack week in May");
  await act(() => { field.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await flush();
  expect(root.textContent).toContain("The card was not changed");
  expect(root.querySelector<HTMLTextAreaElement>(".card-edit textarea")?.value).toBe("Hack week in May");
  // Save again: it goes through, and the line about the failure goes with it.
  await act(() => { root.querySelector(".card-edit")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  await flush();
  expect(room.patch).toHaveBeenCalledTimes(2);
  expect(root.textContent).not.toContain("The card was not changed");
  expect(root.querySelector(".card-edit")).toBeNull();
});

it("keeps the draft to copy when someone else deletes the card being edited", async () => {
  const rows = [card("c1", "Hack week"), card("c2", "Customer day")];
  const room = await open(rows);
  await editTo("Hack week", "Hack week, but in May");
  rows.splice(0, 1);
  await act(() => room.changed());
  await flush();
  // The card's fading picture (cardLeave.ts) is not a card, so look only at real ones.
  expect(root.querySelector(".card[data-card] .card-edit")).toBeNull();
  expect(root.textContent).toContain(EDIT_GONE);
  expect(root.querySelector<HTMLInputElement>('input[aria-label="Card draft"]')?.value).toBe("Hack week, but in May");
});

it("says nothing when the card deleted meanwhile had no changes in its edit", async () => {
  const rows = [card("c1", "Hack week"), card("c2", "Customer day")];
  const room = await open(rows);
  await editTo("Hack week", "Hack week");
  rows.splice(0, 1);
  await act(() => room.changed());
  await flush();
  expect(root.textContent).not.toContain(EDIT_GONE);
});

// Batch 60: on a phone, one lane shows at a time. A card being edited here that someone else moves to a lane not shown
// stays where the person is typing, with the draft and the keyboard, and says where it went; closing the edit lets it go.
describe("a card moved by someone else while it is being edited on a phone", () => {
  const realMatchMedia = window.matchMedia;
  const narrowScreen = () => {
    window.matchMedia = ((q: string) => ({
      matches: q === NARROW, media: q, onchange: null,
      addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  };
  afterEach(() => { window.matchMedia = realMatchMedia; });
  const shown = () => root.querySelector<HTMLElement>("section.lane:not([hidden])")!;
  // A lane out of sight draws its cards once the screen is idle.
  const idle = () => act(() => new Promise<void>(r => setTimeout(r, 20)));
  const moveAway = async (rows: Row[], room: ReturnType<typeof fakeRoom>, id: string, lane: string) => {
    (rows.find(r => r.id === id)!.value as { lane: string }).lane = lane;
    await act(() => room.changed());
    await flush();
  };

  it("keeps the edit, its draft and the keyboard in the lane shown, and says where the card went", async () => {
    narrowScreen();
    const rows = [card("c1", "Hack week"), card("c2", "Customer day")];
    const room = await open(rows);
    const field = await editTo("Hack week", "Hack week, but in May");
    field.focus();
    await moveAway(rows, room, "c1", "shortlist");
    const now = shown().querySelector<HTMLTextAreaElement>(".card-edit textarea");
    expect(now).toBe(field);
    expect(now!.value).toBe("Hack week, but in May");
    expect(document.activeElement).toBe(field);
    expect(shown().querySelector(".card-away")?.textContent).toBe(`${EDIT_MOVED} Shortlist.`);
    expect(shown().getAttribute("aria-label")).toBe("Ideas");
    // The lane switch counts the card where it really is.
    expect(root.querySelector(".lane-switch")?.textContent).toContain("Shortlist1");
  });

  it("lets the card go to its lane when the edit is closed, and the keyboard stays in the lane shown", async () => {
    narrowScreen();
    const rows = [card("c1", "Hack week"), card("c2", "Customer day")];
    const room = await open(rows);
    const field = await editTo("Hack week", "Hack week, but in May");
    field.focus();
    await moveAway(rows, room, "c1", "shortlist");
    await act(() => { field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
    await flush();
    await idle();
    expect(shown().querySelector('[data-card="c1"]')).toBeNull();
    expect(root.querySelector('section.lane[aria-label="Shortlist"] [data-card="c1"]')).not.toBeNull();
    expect(shown().getAttribute("aria-label")).toBe("Ideas");
    expect(document.activeElement).not.toBe(document.body);
    expect(shown().contains(document.activeElement)).toBe(true);
  });

  it("saves the draft where it is typed, and the saved text goes with the card to its new lane", async () => {
    narrowScreen();
    const rows = [card("c1", "Hack week"), card("c2", "Customer day")];
    const room = await open(rows);
    const field = await editTo("Hack week", "Hack week, but in May");
    field.focus();
    await moveAway(rows, room, "c1", "shortlist");
    await act(() => { field.closest("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    await idle();
    expect(rows[0]!.value).toMatchObject({ text: "Hack week, but in May", lane: "shortlist" });
    expect(root.querySelector('section.lane[aria-label="Shortlist"] [data-card="c1"]')?.textContent).toContain("Hack week, but in May");
    expect(shown().contains(document.activeElement)).toBe(true);
  });

  it("moves the edit with the card on a wide screen, where every lane shows", async () => {
    const rows = [card("c1", "Hack week"), card("c2", "Customer day")];
    const room = await open(rows);
    const field = await editTo("Hack week", "Hack week, but in May");
    field.focus();
    await moveAway(rows, room, "c1", "shortlist");
    const moved = root.querySelector<HTMLTextAreaElement>('section.lane[aria-label="Shortlist"] .card-edit textarea');
    expect(moved?.value).toBe("Hack week, but in May");
    expect(document.activeElement).toBe(moved);
    expect(root.querySelector(".card-away")).toBeNull();
  });
});

// Batch 60 sweep: a vote already given keeps its colour under the pointer (the plain hover used to grey it out).
it("keeps a given vote in its colour under the pointer", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8");
  expect(css).toContain('.creative-app .vote[aria-pressed="true"]:hover:not(:disabled) { border-color: var(--k-ink); color: var(--k-ink); }');
});
