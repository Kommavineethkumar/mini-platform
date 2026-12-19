// @vitest-environment happy-dom
// Forgiving removals: a deleted card and a session taken off the list can be put back for a few seconds.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { voteId, type SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";
import { Session } from "../src/Session";
import { UNDO_MS } from "../src/undo";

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

/** A room whose writes land in `rows`, as the real one does, and that can report status and access changes. */
function fakeRoom(rows: Row[], self = { id: "me", name: "Rico" }) {
  const watch = new Map<string, Set<Listener>>();
  const emit = (event: string, e: Record<string, unknown>) => { for (const cb of watch.get(event) ?? []) cb(e); };
  const room = {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self },
    status: "live" as string, readOnly: false,
    capabilities: { canArrange: true, canRead: true },
    entries: () => [...rows], arrangement: () => ({}), presence: () => [],
    setPresence: vi.fn(), arrange: async () => {},
    subscribe(event: string, cb: Listener) {
      const listeners = watch.get(event) ?? new Set<Listener>();
      watch.set(event, listeners);
      listeners.add(cb);
      return () => { listeners.delete(cb); };
    },
    emit,
    changed: () => emit("change", {}),
    get: (id: string) => rows.find(e => e.id === id), close: vi.fn(),
    patch: vi.fn(async () => {}),
    update: vi.fn(async (id: string, value: unknown) => { rows.push({ id, value }); room.changed(); }),
    remove: vi.fn(async (id: string) => { const i = rows.findIndex(e => e.id === id); if (i >= 0) rows.splice(i, 1); room.changed(); }),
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
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
  for (const n of document.body.querySelectorAll("[role=menu]")) n.remove();
});

const named = (name: string) => [...document.querySelectorAll<HTMLElement>("button")]
  .find(b => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const click = (el: Element | null | undefined) => act(async () => { expect(el, "element to click").toBeTruthy(); (el as HTMLElement).click(); });
const undoNotice = () => root.querySelector(".creative-undo");
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });

describe("a session taken off the list", () => {
  const session = (id: string, title: string): Row => ({
    id, value: { title, kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at: 1_700_000_000_000 } satisfies SessionInfo,
  });
  let room: ReturnType<typeof fakeRoom>;
  let rows: Row[];

  function show(readOnly = false) {
    const state = { entries: [...rows], peers: [], status: "live", readOnly } as unknown as CollabRoomState<SessionInfo, unknown>;
    return act(() => render(<Home room={room as unknown as Room<SessionInfo>} state={state} error={null} now={Date.now()} onOpen={() => {}} />, root));
  }
  beforeEach(() => {
    rows = [session("s1", "Planning"), session("s2", "Retro")];
    room = fakeRoom(rows);
    room.changed = () => { void show(); };
  });

  it("says so with Undo, and Undo puts the same session back", async () => {
    await show();
    const value = rows[0].value;
    await click(named("Remove Planning from this list"));
    expect(room.remove).toHaveBeenCalledWith("s1");
    expect(undoNotice()?.textContent).toContain("Session removed from the list");
    const undo = named("Undo");
    expect(undo?.tagName).toBe("BUTTON");
    await click(undo);
    await flush();
    expect(room.update).toHaveBeenCalledWith("s1", value);
    expect(rows.find(r => r.id === "s1")?.value).toBe(value);
    expect(undoNotice()).toBeNull();
  });

  it("keeps the keyboard in a newer session title while the old session is put back", async () => {
    await show();
    await click(named("Remove Planning from this list"));
    const undo = named("Undo");
    if (!undo) throw new Error("Missing Undo");
    let complete: (() => void) | undefined;
    room.update.mockImplementationOnce((id, value) => new Promise<void>((resolve) => {
      complete = () => { rows.push({ id, value }); room.changed(); resolve(); };
    }));
    undo.focus();
    await click(undo);
    if (!complete) throw new Error("Undo did not start");
    expect(root.querySelector('[data-session="s1"]')).toBeNull();

    const draft = root.querySelector<HTMLInputElement>("form input");
    if (!draft) throw new Error("Missing session title");
    draft.focus();
    await act(() => {
      draft.value = "Next session";
      draft.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(document.activeElement === draft).toBe(true);
    await act(async () => { complete?.(); });
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 16)));
    expect(root.querySelector('[data-session="s1"]')).not.toBeNull();
    expect(draft.value).toBe("Next session");
    expect(document.activeElement === draft).toBe(true);
  });

  it("returns the keyboard to the restored row when Undo still owns focus", async () => {
    await show();
    await click(named("Remove Planning from this list"));
    const undo = named("Undo");
    if (!undo) throw new Error("Missing Undo");
    undo.focus();
    await click(undo);
    await vi.waitFor(() => expect(document.activeElement === root.querySelector('[data-session="s1"] .session-open')).toBe(true));
  });

  it("goes away by itself after six seconds", async () => {
    vi.useFakeTimers();
    await show();
    await click(named("Remove Planning from this list"));
    expect(undoNotice()).not.toBeNull();
    await act(() => { vi.advanceTimersByTime(UNDO_MS - 100); });
    expect(undoNotice()).not.toBeNull();
    await act(() => { vi.advanceTimersByTime(200); });
    expect(undoNotice()).toBeNull();
    expect(room.update).not.toHaveBeenCalled();
  });

  it("offers back only the latest removal", async () => {
    vi.useFakeTimers();
    await show();
    await click(named("Remove Planning from this list"));
    await act(() => { vi.advanceTimersByTime(4000); });
    await click(named("Remove Retro from this list"));
    expect(root.querySelectorAll(".creative-undo")).toHaveLength(1);
    // The second removal has its own six seconds.
    await act(() => { vi.advanceTimersByTime(4000); });
    expect(undoNotice()).not.toBeNull();
    await click(named("Undo"));
    expect(room.update).toHaveBeenCalledTimes(1);
    expect(room.update.mock.calls[0][0]).toBe("s2");
  });

  it.each(["unchanged", "new draft", "new draft then blur", "parked after start", "prior draft owns focus"])("does not let an old Undo own newer title focus (%s)", async mode => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let deliver = () => {};
    const held = new Promise<void>(resolve => { deliver = resolve; });
    const apply = room.update.getMockImplementation();
    if (!apply) throw new Error("Missing synthetic restore implementation");
    room.update.mockImplementationOnce(async (id, value) => { await held; return apply(id, value); });
    try {
      await show();
      const original = rows[0].value;
      await click(named("Remove Planning from this list"));
      const restore = named("Undo");
      const titleDraft = root.querySelector<HTMLInputElement>("form.new input");
      if (!restore || !titleDraft) throw new Error("Missing Undo or title draft");
      const writeDraft = () => {
        titleDraft.focus();
        titleDraft.value = "Unrelated new unsent session";
        titleDraft.dispatchEvent(new Event("input", { bubbles: true }));
        titleDraft.setSelectionRange(4, 7);
      };
      if (mode === "prior draft owns focus") await act(writeDraft);
      else restore.focus();
      await click(restore);
      expect(room.update).toHaveBeenCalledExactlyOnceWith("s1", original);
      expect(rows.some(r => r.id === "s1")).toBe(false);
      if (mode === "new draft" || mode === "new draft then blur") {
        await act(() => {
          writeDraft();
          if (mode === "new draft then blur") titleDraft.blur();
        });
      }
      const at = document.activeElement;
      if (mode === "parked after start") vi.spyOn(document, "hasFocus").mockReturnValue(false);
      await act(async () => { deliver(); await held; await Promise.resolve(); await Promise.resolve(); });
      await act(() => { vi.advanceTimersByTime(1); });
      expect(rows.find(r => r.id === "s1")?.value).toBe(original);
      expect(room.update).toHaveBeenCalledTimes(1);
      const row = root.querySelector('[data-session="s1"] .session-open');
      expect(row).toBeTruthy();
      expect(document.activeElement).toBe(mode === "unchanged" ? row : at);
      if (mode.startsWith("new draft") || mode === "prior draft owns focus") {
        expect(titleDraft.value).toBe("Unrelated new unsent session");
        expect([titleDraft.selectionStart, titleDraft.selectionEnd]).toEqual([4, 7]);
      }
    } finally {
      deliver();
      vi.restoreAllMocks();
      vi.useRealTimers();
    }
  });

  it("does not restore over a session that is back already", async () => {
    await show();
    await click(named("Remove Planning from this list"));
    rows.push(session("s1", "Planning again"));
    await click(named("Undo"));
    expect(room.update).not.toHaveBeenCalled();
    expect(undoNotice()).toBeNull();
  });

  it("drops the offer when the room closes", async () => {
    await show();
    await click(named("Remove Planning from this list"));
    room.status = "closed";
    await act(() => room.emit("status", { status: "closed" }));
    expect(undoNotice()).toBeNull();
  });

  it("shows nothing to someone who can only read", async () => {
    await show(true);
    expect(named("Remove Planning from this list")).toBeUndefined();
    expect(undoNotice()).toBeNull();
  });
});

describe("a deleted card", () => {
  const by = { id: "me", name: "Rico" };
  const card = (id: string, text: string): Row => ({ id, value: { t: "card", text, lane: "ideas", by, at: 1 } });
  const vote = (cardId: string, who: { id: string; name: string }): Row => ({ id: voteId(cardId, who.id), value: { t: "vote", card: cardId, by: who, at: 2 } });

  async function open(rows: Row[]) {
    const room = fakeRoom(rows);
    fx.room = room;
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await flush();
    return room;
  }
  const deleteCard = async (text: string) => {
    await click(named(`More for ${text}`));
    await click([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(i => i.textContent?.trim() === "Delete"));
    await flush();
  };
  // Real cards only, not the picture of a deleted card while it fades (cardLeave.ts).
  const cardTexts = () => [...root.querySelectorAll(".card[data-card] .card-text")].map(c => c.textContent);

  it("comes back with the same id, text and votes", async () => {
    const amy = { id: "amy", name: "Amy" };
    const rows = [card("c1", "Hack week"), card("c2", "Customer day"), vote("c1", amy)];
    const room = await open(rows);
    await deleteCard("Hack week");
    expect(cardTexts()).toEqual(["Customer day"]);
    expect(undoNotice()?.textContent).toContain("Card deleted");
    await click(named("Undo"));
    await flush();
    expect(room.batch).toHaveBeenLastCalledWith([
      { op: "set", id: "c1", value: expect.objectContaining({ t: "card", text: "Hack week" }) },
      { op: "set", id: voteId("c1", "amy"), value: expect.objectContaining({ t: "vote", card: "c1" }) },
    ]);
    expect(cardTexts()).toContain("Hack week");
    expect(undoNotice()).toBeNull();
  });

  it("goes away by itself after six seconds", async () => {
    await open([card("c1", "Hack week")]);
    vi.useFakeTimers();
    await deleteCard("Hack week");
    expect(undoNotice()).not.toBeNull();
    await act(() => { vi.advanceTimersByTime(UNDO_MS + 10); });
    expect(undoNotice()).toBeNull();
  });

  it("drops the offer when the person can no longer write", async () => {
    const room = await open([card("c1", "Hack week")]);
    await deleteCard("Hack week");
    room.readOnly = true;
    await act(() => room.emit("access", { readOnly: true }));
    expect(undoNotice()).toBeNull();
  });

  it("drops the offer when the delete fails, and says the error instead", async () => {
    const room = await open([card("c1", "Hack week")]);
    room.batch.mockImplementationOnce(async () => { throw new Error("No network"); });
    await deleteCard("Hack week");
    expect(undoNotice()).toBeNull();
    expect(root.textContent).toContain("The card was not deleted: No network");
  });
});

// Batch 42: the notice leaves with a short exit instead of vanishing. happy-dom lays nothing out, so these give every
// element a box; with no box (as in the tests above) no picture is left at all.
describe("the notice going away", () => {
  const by = { id: "me", name: "Rico" };
  const card = (id: string, text: string): Row => ({ id, value: { t: "card", text, lane: "ideas", by, at: 1 } });
  const exits = () => root.querySelectorAll<HTMLElement>(".creative-notice-exit");
  const box = { top: 10, left: 10, width: 300, height: 48, right: 310, bottom: 58, x: 10, y: 10, toJSON: () => ({}) } as DOMRect;

  async function open(rows: Row[]) {
    const room = fakeRoom(rows);
    fx.room = room;
    await act(async () => { render(<Session opening={{ session: "x1", title: "Offsite ideas", kind: "brainstorm" }} onBack={() => {}} />, root); });
    await flush();
    return room;
  }
  const deleteCard = async (text: string) => {
    await click(named(`More for ${text}`));
    await click([...document.querySelectorAll<HTMLElement>("[role=menuitem]")].find(i => i.textContent?.trim() === "Delete"));
    await flush();
  };
  beforeEach(() => {
    document.documentElement.setAttribute("data-motion", "full");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(box);
  });
  afterEach(() => { vi.restoreAllMocks(); document.documentElement.removeAttribute("data-motion"); });

  it("leaves a still picture that fades as its slot closes when it is dismissed, and the keyboard goes to a card", async () => {
    await open([card("c1", "Hack week"), card("c2", "Customer day")]);
    await deleteCard("Hack week");
    const slot = root.querySelector(".creative-undo-slot")!;
    expect(slot.classList.contains("creative-notice-slot")).toBe(true);
    const dismiss = undoNotice()!.querySelector<HTMLButtonElement>(".mini-banner-dismiss button")!;
    dismiss.focus();
    await click(dismiss);
    await flush();
    expect(undoNotice()).toBeNull();
    expect(exits()).toHaveLength(1);
    const ghost = exits()[0];
    // In the notice's place, a picture only: nothing to press, read out or find as a notice.
    expect(ghost.getAttribute("aria-hidden")).toBe("true");
    expect(ghost.hasAttribute("inert")).toBe(true);
    expect(ghost.textContent).toContain("Card deleted");
    expect(ghost.querySelector("[role], [aria-live], [aria-label], [id]")).toBeNull();
    expect(ghost.querySelector("[class*='creative-']")).toBeNull();
    expect(root.querySelectorAll(".creative-notice")).toHaveLength(0);
    // The keyboard did not go with it: it moved on to the next thing on the page (the kit's dismiss), never into the
    // picture and never onto nothing.
    const at = document.activeElement as HTMLElement;
    expect(at).not.toBe(document.body);
    expect(at.isConnected).toBe(true);
    expect(ghost.contains(at)).toBe(false);
    expect(at.closest("[inert]")).toBeNull();
    // It is gone once its animation ends.
    await act(() => { ghost.dispatchEvent(new Event("animationend")); });
    expect(exits()).toHaveLength(0);
  });

  it("leaves the same exit after Undo, and the card comes back with the keyboard", async () => {
    await open([card("c1", "Hack week"), card("c2", "Customer day")]);
    await deleteCard("Hack week");
    await click(named("Undo"));
    await flush();
    await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
    expect(undoNotice()).toBeNull();
    expect(exits()).toHaveLength(1);
    expect(document.activeElement).toBe(root.querySelector('[data-card="c1"]'));
  });

  it("changes only the words when a second removal replaces the first: one notice, no picture, no new entrance", async () => {
    await open([card("c1", "Hack week"), card("c2", "Customer day"), card("c3", "Lunch talks")]);
    await deleteCard("Hack week");
    const first = root.querySelector(".creative-undo-slot");
    await deleteCard("Customer day");
    expect(root.querySelectorAll(".creative-undo")).toHaveLength(1);
    expect(root.querySelector(".creative-undo-slot")).toBe(first);
    expect(exits()).toHaveLength(0);
  });

  it("drops the picture at once when another notice takes the place in the same moment", async () => {
    const room = await open([card("c1", "Hack week"), card("c2", "Customer day")]);
    room.batch.mockImplementationOnce(async () => { throw new Error("No network"); });
    await deleteCard("Hack week");
    await deleteCard("Customer day");
    // The failed delete's error is the one message now; the Undo notice it replaced leaves no picture behind.
    expect(root.textContent).toContain("The card was not deleted");
    expect(undoNotice()).toBeNull();
    expect(exits()).toHaveLength(0);
  });

  it("leaves no picture under reduced motion", async () => {
    document.documentElement.setAttribute("data-motion", "reduced");
    await open([card("c1", "Hack week"), card("c2", "Customer day")]);
    await deleteCard("Hack week");
    await click(undoNotice()!.querySelector<HTMLButtonElement>(".mini-banner-dismiss button"));
    expect(undoNotice()).toBeNull();
    expect(exits()).toHaveLength(0);
  });
});
