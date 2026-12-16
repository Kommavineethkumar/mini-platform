// @vitest-environment happy-dom
// Batch 59: the board under bad conditions. A change that fails can be made again without retyping or losing Undo,
// and a card someone else deletes while it is being edited here leaves the draft to copy.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CollabError } from "@mini/sdk";
import { EDIT_GONE, Session } from "../src/Session";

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
  await click(named("Undo"));
  await flush();
  const back = root.querySelector('[data-card="c1"]');
  expect(back).not.toBeNull();
  expect(back!.querySelector(".new-mark")).toBeNull();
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
  expect(root.querySelector(".card-edit")).toBeNull();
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
