// @vitest-environment happy-dom
// Build an app together (Labs) on the screen: the bench row and its invitation, the steerer's Up next and Send to build, the
// bench person's sheet (nothing goes to Builder without Build it), the mirror of Builder's state into the session, and the stage
// everyone sees. Off by default: nothing at all.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildTogether, TogetherMenuRow } from "../src/BuildTogether";
import { boardOf, type Entry, type Item, type Person } from "../src/model";
import type { Room } from "../src/rooms";

const fx = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  linkState: "up" as "up" | "down",
  stateFns: [] as ((d: unknown) => void)[],
  statusFns: [] as ((s: { link: string; state: "up" | "down" }) => void)[],
  call: undefined as unknown as ReturnType<typeof vi.fn>,
  openView: undefined as unknown as ReturnType<typeof vi.fn>,
}));

vi.mock("@mini/sdk", async (original) => {
  const sdk = await original<typeof import("@mini/sdk")>();
  return {
    ...sdk,
    mini: {
      get settings() { return fx.settings; },
      on: () => () => {},
      request: async () => [{ id: "dev.mini.builder", enabled: true }],
      ui: { get openView() { return fx.openView; } },
      link: {
        consume: () => ({
          get status() { return { link: "work.together.builder", state: fx.linkState }; },
          on: (event: string, fn: (d: never) => void) => {
            if (event === "state") fx.stateFns.push(fn as (d: unknown) => void);
            if (event === "status") fx.statusFns.push(fn as (s: { link: string; state: "up" | "down" }) => void);
            return () => {};
          },
          call: (...a: unknown[]) => fx.call(...a),
          close: () => {},
        }),
      },
    },
  };
});

const ana: Person = { id: "ana", name: "Ana Ruiz" };
const kenji: Person = { id: "kenji", name: "Kenji" };
const TURN = "abcDEF23456789xy";
const card = (id: string, text: string, lane: string, at: number): Entry<Item> => ({ id, value: { t: "card", text, lane, by: ana, at } });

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
  fx.stateFns = [];
  fx.statusFns = [];
  fx.call = vi.fn(async () => ({ ok: true }));
  fx.openView = vi.fn();
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
});

async function show(list: Entry<Item>[], me: Person, peers: Person[] = []) {
  const room = fakeRoom(list);
  const board = boardOf(list, "build", me.id);
  await act(async () => {
    render(
      <>
        <BuildTogether room={room as unknown as Room<Item>} entries={list} board={board} kind="build" me={me} peers={peers} session="s1" title="Spring launch" readOnly={false} />
        <div class="lanes">{list.filter((e) => e.value.t === "card").map((e) => <div key={e.id} class="card" data-card={e.id} />)}</div>
      </>,
      root,
    );
  });
  return room;
}
const text = () => root.querySelector(".tg")?.textContent ?? "";
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);
const press = (name: string) => act(async () => { button(name)?.click(); await Promise.resolve(); await Promise.resolve(); });

describe("build an app together", () => {
  it("shows nothing with the lab off, or outside a build session", async () => {
    fx.settings = {};
    await show([], ana);
    expect(root.querySelector(".tg")).toBeNull();
    fx.settings = { labsTogether: true };
    const room = fakeRoom([]);
    await act(async () => { render(<BuildTogether room={room as unknown as Room<Item>} entries={[]} board={boardOf([], "meeting", "ana")} kind="meeting" me={ana} peers={[]} session="s1" title="T" readOnly={false} />, root); });
    expect(root.querySelector(".tg")).toBeNull();
  });

  it("offers the More menu row only with the lab on in a build session", async () => {
    await act(async () => { render(<TogetherMenuRow kind="build" onPick={() => {}} />, root); });
    expect(root.textContent).toContain("Build an app together");
    await act(async () => { render(<TogetherMenuRow kind="review" onPick={() => {}} />, root); });
    expect(root.textContent).toBe("");
  });

  it("invites someone to take the bench, which also gives them the wheel", async () => {
    const room = await show([card("c1", "A packing list", "todo", 1)], ana);
    expect(text()).toContain("Build an app together");
    await press("Build on my Builder");
    const writes = room.update.mock.calls.map(([id, v]) => [id, (v as { t: string }).t]);
    expect(writes).toEqual([["tg:bench", "tg:bench"], ["tg:wheel", "tg:wheel"]]);
    expect(room.update.mock.calls[1]?.[1]).toMatchObject({ who: ana, turns: 0 });
  });

  it("shows the steerer Up next, ribbons that card, and sends it to build", async () => {
    const list: Entry<Item>[] = [
      { id: "tg:bench", value: { t: "tg:bench", by: ana, at: 1 } },
      { id: "tg:wheel", value: { t: "tg:wheel", who: kenji, by: ana, at: 1, turns: 0 } },
      card("c1", "Older card", "todo", 1), card("c2", "Voted card", "todo", 2),
      { id: "v:c2:ana", value: { t: "vote", card: "c2", by: ana, at: 3 } },
    ];
    const room = await show(list, kenji, [ana]);
    expect(text()).toContain("Builds on Ana's Builder");
    expect(text()).toContain("You're steering");
    expect(text()).toContain("Up next: Voted card");
    expect(root.querySelector<HTMLElement>('.card[data-card="c2"]')?.dataset.tg).toBe("Up next");
    expect(root.querySelector<HTMLElement>('.card[data-card="c1"]')?.dataset.tg).toBeUndefined();
    await press("Send to build");
    const [id, v] = room.update.mock.calls[0] ?? [];
    expect(id).toBe("tg:ask");
    expect(v).toMatchObject({ t: "tg:ask", card: "c2", text: "Voted card", fresh: true, by: kenji, state: "sent" });
    expect(room.patch.mock.calls[0]?.slice(0, 2)).toEqual(["c2", { lane: "doing" }]);
    expect(fx.call).not.toHaveBeenCalled();
  });

  it("says the bench person left, and lets someone else take it", async () => {
    const list: Entry<Item>[] = [{ id: "tg:bench", value: { t: "tg:bench", by: ana, at: 1 } }];
    await show(list, kenji, []);
    expect(text()).toContain("Ana's Builder left");
    expect(button("Build on my Builder")).toBeTruthy();
  });

  it("asks the bench person first, builds only on Build it, then mirrors Builder and closes the turn", async () => {
    const ask = { t: "tg:ask", turn: TURN, card: "c1", text: "A packing list", fresh: true, by: kenji, at: 5, state: "sent" } as const;
    const list: Entry<Item>[] = [
      { id: "tg:bench", value: { t: "tg:bench", by: ana, at: 1 } },
      { id: "tg:wheel", value: { t: "tg:wheel", who: kenji, by: ana, at: 1, turns: 0 } },
      { id: "tg:ask", value: ask },
      card("c1", "A packing list", "doing", 1),
    ];
    const room = await show(list, ana, [kenji]);
    const sheet = root.querySelector(".tg-sheet");
    expect(sheet?.textContent).toContain("Kenji sends: A packing list");
    expect(fx.call).not.toHaveBeenCalled();
    await press("Build it");
    expect(fx.call).toHaveBeenCalledTimes(1);
    expect(fx.call.mock.calls[0]?.slice(0, 2)).toEqual(["build", { turn: TURN, ask: "A packing list", session: "Spring launch", by: "Kenji", fresh: true }]);
    expect(room.update.mock.calls.find(([id]) => id === "tg:ask")?.[1]).toMatchObject({ state: "building" });

    room.update.mockClear();
    await act(async () => { for (const f of fx.stateFns) f({ v: 1, phase: "writing", turn: TURN, app: "Packing list", steps: ["Lay out", "Check"], step: 0, at: 9 }); });
    const writes = room.update.mock.calls.map(([id]) => id);
    expect(writes).toContain("tg:live");
    expect(writes).toContain("tg:bench");
    expect(room.update.mock.calls.find(([id]) => id === "tg:bench")?.[1]).toMatchObject({ app: "Packing list" });

    room.update.mockClear();
    await act(async () => { for (const f of fx.stateFns) f({ v: 1, phase: "done", turn: TURN, app: "Packing list", at: 10 }); });
    const done = new Map(room.update.mock.calls.map(([id, v]) => [id, v]));
    expect(done.get("tg:live")).toMatchObject({ phase: "done" });
    expect(done.get("tg:log")).toMatchObject({ turns: [{ turn: TURN, text: "A packing list", who: kenji, card: "c1" }] });
    expect(done.get("tg:wheel")).toMatchObject({ who: { id: "ana" }, turns: 1 });
    expect(room.patch.mock.calls.find(([id]) => id === "c1")?.[1]).toEqual({ lane: "done" });
    expect(room.batch.mock.calls[0]?.[0]).toEqual([{ op: "del", id: "tg:ask" }]);
  });

  it("puts a card back with Not this one, and offers to open Builder when it is not there", async () => {
    fx.linkState = "down";
    const ask = { t: "tg:ask", turn: TURN, card: "c1", text: "A packing list", fresh: true, by: kenji, at: 5, state: "sent" } as const;
    const list: Entry<Item>[] = [{ id: "tg:bench", value: { t: "tg:bench", by: ana, at: 1 } }, { id: "tg:ask", value: ask }, card("c1", "A packing list", "doing", 1)];
    const room = await show(list, ana, [kenji]);
    await press("Build it");
    expect(fx.call).not.toHaveBeenCalled();
    expect(button("Open Builder beside")).toBeTruthy();
    await act(async () => { button("Open Builder beside")?.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(fx.openView).toHaveBeenCalledWith(expect.objectContaining({ app: "dev.mini.builder", slot: "pane" }));
    await press("Not this one");
    expect(room.update.mock.calls.find(([id]) => id === "tg:ask")?.[1]).toMatchObject({ state: "declined" });
    expect(room.patch.mock.calls[0]?.slice(0, 2)).toEqual(["c1", { lane: "todo" }]);
  });

  it("draws the stage for everyone from what the bench mirrored", async () => {
    const list: Entry<Item>[] = [
      { id: "tg:bench", value: { t: "tg:bench", by: ana, app: "Packing list", at: 1 } },
      { id: "tg:wheel", value: { t: "tg:wheel", who: ana, by: ana, at: 1, turns: 0 } },
      { id: "tg:ask", value: { t: "tg:ask", turn: TURN, text: "Add a search box", fresh: false, by: ana, at: 5, state: "building" } },
      { id: "tg:live", value: { t: "tg:live", phase: "writing", turn: TURN, app: "Packing list", steps: ["Lay out", "Add search"], step: 1, doing: "Adding the field “Search”", screen: [{ k: "heading", t: "Packing list" }, { k: "field", t: "Search" }], by: ana, at: 9 } },
    ];
    await show(list, kenji, [ana]);
    const stage = root.querySelector(".tg-stage");
    expect(stage?.textContent).toContain("Writing");
    expect(stage?.textContent).toContain("Adding the field “Search”");
    expect([...root.querySelectorAll(".tg-ticket")].map((t) => t.classList.contains("now"))).toEqual([false, true]);
    expect([...root.querySelectorAll(".tg-part")].map((p) => p.className)).toEqual(["tg-part heading same", "tg-part field same"]);
    expect(button("Stop")).toBeUndefined();
    expect(text()).toContain("Ana is steering");

    // Only the bench person can stop, and only while Builder builds.
    await act(async () => render(null, root));
    await show(list, ana, [kenji]);
    await press("Stop");
    expect(fx.call).toHaveBeenCalledWith("stop", { turn: TURN }, expect.any(Number));
  });

  it("puts the invitation away with Not now, and the More menu row brings it back", async () => {
    await show([], ana);
    await press("Not now");
    expect(root.querySelector(".tg")).toBeNull();
    await act(async () => { render(<><TogetherMenuRow kind="build" onPick={() => {}} /><BuildTogether room={fakeRoom([]) as unknown as Room<Item>} entries={[]} board={boardOf([], "build", "ana")} kind="build" me={ana} peers={[]} session="s1" title="T" readOnly={false} /></>, root); });
    expect(root.querySelector(".tg")).toBeNull();
    await act(async () => { [...root.querySelectorAll<HTMLElement>('[role="menuitem"]')][0]?.click(); });
    expect(root.querySelector(".tg")).not.toBeNull();
    localStorage.clear();
  });
});
