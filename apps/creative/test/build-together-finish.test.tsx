// @vitest-environment happy-dom
// Build an app together (Labs), made together: the credits line once a turn is built, Finish for the bench person or the
// steerer, the finish moment everyone sees and how it settles, Keep building, and the credit that goes to Builder only on the
// bench person's own press and only when their Builder offers it (work.together 1.1).
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildTogether } from "../src/BuildTogether";
import { boardOf, type Entry, type Item, type Person } from "../src/model";
import type { Room } from "../src/rooms";

const fx = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  linkState: "up" as "up" | "down",
  features: ["build", "stop", "credit"] as string[],
  call: undefined as unknown as ReturnType<typeof vi.fn>,
}));

vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      get settings() { return fx.settings; },
      on: () => () => {},
      request: async () => [{ id: "dev.mini.builder", enabled: true }],
      ui: { openView: () => {} },
      link: {
        consume: () => ({
          get status() { return { link: "work.together.builder", state: fx.linkState, peer: { appId: "dev.mini.builder", version: "1.1.0", features: fx.features } }; },
          on: () => () => {},
          call: (...a: unknown[]) => fx.call(...a),
          close: () => {},
        }),
      },
    },
  };
});

const ana: Person = { id: "ana", name: "Ana Ruiz" };
const kenji: Person = { id: "kenji", name: "Kenji" };
const jun: Person = { id: "jun", name: "Jun" };
const TURN = "abcDEF23456789xy";

const built: Entry<Item>[] = [
  { id: "tg:bench", value: { t: "tg:bench", by: ana, app: "Packing list", at: 1 } },
  { id: "tg:wheel", value: { t: "tg:wheel", who: kenji, by: ana, at: 1, turns: 1 } },
  { id: "c1", value: { t: "card", text: "A packing list", lane: "done", by: jun, at: 2 } },
  { id: "c2", value: { t: "card", text: "Add a search box", lane: "todo", by: jun, at: 3 } },
  { id: "v:c1:kenji", value: { t: "vote", card: "c1", by: kenji, at: 4 } },
  { id: "v:c2:ana", value: { t: "vote", card: "c2", by: ana, at: 5 } },
  { id: "tg:live", value: { t: "tg:live", phase: "done", turn: TURN, app: "Packing list", steps: ["Lay out", "Add items"], step: 1, screen: [{ k: "heading", t: "Packing list" }, { k: "button", t: "Add item" }], by: ana, at: 9 } as unknown as Item },
  { id: "tg:log", value: { t: "tg:log", turns: [{ turn: TURN, text: "A packing list", who: kenji, card: "c1", at: 8 }], by: ana, at: 8 } },
];
const doneEntry = (by: Person, at = 20): Entry<Item> => ({ id: "tg:done", value: { t: "tg:done", turn: TURN, by, at } });

function fakeRoom(list: Entry<Item>[]) {
  return {
    readOnly: false,
    get: (id: string) => list.find((e) => e.id === id),
    update: vi.fn(async (_id: string, _v: unknown) => ({})),
    patch: vi.fn(async (_id: string, _f: unknown, _b: unknown) => ({})),
    batch: vi.fn(async (_ops: unknown) => {}),
  };
}

let root: HTMLElement;
beforeEach(() => {
  root = document.body.appendChild(document.createElement("main"));
  fx.settings = { labsTogether: true };
  fx.linkState = "up";
  fx.features = ["build", "stop", "credit"];
  fx.call = vi.fn(async () => ({ ok: true }));
});
afterEach(async () => {
  vi.useRealTimers();
  await act(() => render(null, root));
  root.remove();
});

async function show(list: Entry<Item>[], me: Person, peers: Person[] = [], readOnly = false) {
  const room = fakeRoom(list);
  const board = boardOf(list, "build", me.id);
  await act(async () => {
    render(
      <>
        <BuildTogether room={room as unknown as Room<Item>} entries={list} board={board} kind="build" me={me} peers={peers} session="s1" title="Spring launch" readOnly={readOnly} />
        <div class="lanes">{list.filter((e) => e.value.t === "card").map((e) => <div key={e.id} class="card" data-card={e.id} />)}</div>
      </>,
      root,
    );
  });
  return room;
}
const text = () => root.querySelector(".tg")?.textContent ?? "";
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = (name: string) => act(async () => { button(name)?.click(); for (let i = 0; i < 4; i++) await Promise.resolve(); });

describe("made together", () => {
  it("says who made the app once a turn is built, every name in its label", async () => {
    await show(built, jun, [ana, kenji]);
    const line = root.querySelector(".tg-credit");
    // Jun wrote the built card at 2, Kenji voted on it at 4 and steered it, Ana lent her Builder at 1. Ana's vote at 5 was on a
    // card not built.
    expect(line?.textContent).toBe("Made together by Ana, Jun and Kenji");
    expect(line?.getAttribute("title")).toBe("Made together by Ana, Jun and Kenji");
    // Jun neither builds nor steers: no Finish.
    expect(button("Finish")).toBeUndefined();
  });

  it("says five names and a count past them, every name for a screen reader and in the title", async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}`, name: `Person${i}` }));
    const list: Entry<Item>[] = [
      ...built.filter((e) => e.id !== "tg:log"),
      { id: "tg:log", value: { t: "tg:log", turns: many.map((p, i) => ({ turn: `turn${String(i).padStart(6, "0")}`, text: "x", who: p, at: 10 + i })), by: ana, at: 30 } },
    ];
    await show(list, jun, [ana]);
    const line = root.querySelector(".tg-credit");
    const all = "Made together by Ana, Person0, Person1, Person2, Person3, Person4, Person5 and Person6";
    expect(line?.getAttribute("title")).toBe(all);
    expect(line?.querySelector('[aria-hidden="true"]')?.textContent).toBe("Made together by Ana, Person0, Person1, Person2, Person3 and 3 more");
    expect(line?.querySelector(".sr-only")?.textContent).toBe(all);
  });

  it("shows no credits and no Finish before a turn is built", async () => {
    const list = built.filter((e) => e.id !== "tg:log");
    await show(list, kenji, [ana]);
    expect(root.querySelector(".tg-credit")).toBeNull();
    expect(button("Finish")).toBeUndefined();
  });

  it("offers Finish to the steerer, and their press writes the finish only: no card moves, no credit goes", async () => {
    const room = await show(built, kenji, [ana, jun]);
    expect(button("Finish")).toBeDefined();
    await press("Finish");
    expect(room.update.mock.calls.map(([id]) => id)).toEqual(["tg:done"]);
    expect(room.update.mock.calls[0]?.[1]).toMatchObject({ t: "tg:done", turn: TURN, by: kenji });
    expect(room.patch).not.toHaveBeenCalled();
    expect(fx.call).not.toHaveBeenCalled();
  });

  it("view only sees the credits but cannot finish", async () => {
    await show(built, kenji, [ana], true);
    expect(root.querySelector(".tg-credit")).not.toBeNull();
    expect(button("Finish")).toBeUndefined();
  });

  it("sends the credit to Builder on the bench person's own press, when Builder offers it", async () => {
    const room = await show(built, ana, [kenji, jun]);
    await press("Finish");
    expect(room.update.mock.calls[0]?.[0]).toBe("tg:done");
    expect(fx.call).toHaveBeenCalledTimes(1);
    expect(fx.call.mock.calls[0]?.slice(0, 2)).toEqual(["credit", { turn: TURN, names: ["Ana", "Jun", "Kenji"] }]);
    expect(text()).toContain("The app in your Builder now says who made it.");
  });

  it("sends no credit to a 1.0 Builder, or when Builder is not open", async () => {
    fx.features = ["build", "stop"];
    let room = await show(built, ana, [kenji]);
    await press("Finish");
    expect(room.update.mock.calls[0]?.[0]).toBe("tg:done");
    expect(fx.call).not.toHaveBeenCalled();
    await act(() => render(null, root));
    fx.features = ["build", "stop", "credit"];
    fx.linkState = "down";
    room = await show(built, ana, [kenji]);
    await press("Finish");
    expect(room.update.mock.calls[0]?.[0]).toBe("tg:done");
    expect(fx.call).not.toHaveBeenCalled();
  });

  it("plays the finish moment when the app is finished, then settles to Finished with Keep building", async () => {
    vi.useFakeTimers();
    await show(built, ana, [kenji, jun]);
    expect(root.querySelector(".tg-finish")).toBeNull();
    const room = await show([...built, doneEntry(kenji)], ana, [kenji, jun]);
    const moment = root.querySelector(".tg-finish");
    expect(moment).not.toBeNull();
    expect(moment?.querySelector(".tg-finish-app")?.textContent).toBe("Packing list");
    expect([...(moment?.querySelectorAll(".tg-finish-part") ?? [])].map((p) => p.textContent)).toEqual(["Packing list", "Add item"]);
    const faces = [...(moment?.querySelectorAll(".tg-finish-face") ?? [])];
    expect(faces.map((f) => f.getAttribute("title"))).toEqual(["Ana Ruiz", "Jun", "Kenji"]);
    // Each face arrives one beat after the one before.
    expect(faces.map((f) => (f as HTMLElement).style.getPropertyValue("--i"))).toEqual(["0", "1", "2"]);
    expect(moment?.querySelector(".tg-finish-credit")?.textContent).toBe("Made together by Ana, Jun and Kenji");
    expect(moment?.querySelector(".tg-finish-bench")?.textContent).toBe("Built on your Builder");
    expect(moment?.querySelector('[role="status"]')?.textContent).toBe("Finished: Packing list. Made together by Ana, Jun and Kenji. Built on your Builder.");
    // Nothing to steer while it is finished, and the built card keeps its mark.
    expect(button("Send to build")).toBeUndefined();
    expect(root.querySelector<HTMLElement>('.card[data-card="c2"]')?.dataset.tg).toBeUndefined();
    expect(root.querySelector<HTMLElement>('.card[data-card="c1"]')?.dataset.tg).toBe("Built together");
    await act(async () => { vi.advanceTimersByTime(6000); });
    expect(root.querySelector(".tg-finish")).toBeNull();
    expect(root.querySelector(".tg-finished-mark")?.textContent).toBe("Finished");
    expect(root.querySelector(".tg-credit")?.textContent).toBe("Made together by Ana, Jun and Kenji");
    await press("Keep building");
    expect(room.batch).toHaveBeenCalledWith([{ op: "del", id: "tg:done" }]);
    expect(room.update).not.toHaveBeenCalled();
  });

  it("shows a session already finished when it opened as Finished, without the moment; view only cannot reopen it", async () => {
    await show([...built, doneEntry(kenji)], jun, [ana, kenji], true);
    expect(root.querySelector(".tg-finish")).toBeNull();
    expect(text()).toContain("Finished");
    expect(button("Keep building")).toBeUndefined();
    await act(() => render(null, root));
    await show([...built, doneEntry(kenji)], jun, [ana, kenji]);
    // Jun can write but neither builds nor steers.
    expect(button("Keep building")).toBeUndefined();
    await act(() => render(null, root));
    await show([...built, doneEntry(kenji)], kenji, [ana, jun]);
    expect(button("Keep building")).toBeDefined();
  });

  it("does not count a finish at an older turn: a later build reopened the app", async () => {
    const later = built.map((e) => (e.id === "tg:log"
      ? { id: "tg:log", value: { t: "tg:log", turns: [{ turn: TURN, text: "A packing list", who: kenji, card: "c1", at: 8 }, { turn: "zyxWVU98765432ab", text: "More", who: jun, at: 30 }], by: ana, at: 30 } } as Entry<Item>
      : e));
    await show([...later, doneEntry(kenji)], kenji, [ana, jun]);
    expect(root.querySelector(".tg-finished-mark")).toBeNull();
    expect(button("Finish")).toBeDefined();
  });
});
