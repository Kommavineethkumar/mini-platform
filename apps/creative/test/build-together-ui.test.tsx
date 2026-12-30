// @vitest-environment happy-dom
// Build an app together (Labs) on the screen: the bench row and its invitation, the steerer's Up next and Send to build, the
// bench person's sheet (nothing goes to Builder without Build it), the mirror of Builder's state into the session, and the stage
// everyone sees. Off by default: nothing at all.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildTogether, TogetherMenuRow } from "../src/BuildTogether";
import { boardOf, type CardAbout, type Entry, type Item, type Person } from "../src/model";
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
const JUN: Person = { id: "jun", name: "Jun" };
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

async function show(list: Entry<Item>[], me: Person, peers: Person[] = [], o: { onPart?: (a: CardAbout) => void; pointing?: CardAbout; readOnly?: boolean; title?: string } = {}) {
  const room = fakeRoom(list);
  const board = boardOf(list, "build", me.id);
  await act(async () => {
    render(
      <>
        <BuildTogether room={room as unknown as Room<Item>} entries={list} board={board} kind="build" me={me} peers={peers} session="s1" title={o.title ?? "Spring launch"} readOnly={o.readOnly ?? false}
          {...(o.onPart ? { onPart: o.onPart } : {})} {...(o.pointing ? { pointing: o.pointing } : {})} />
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
    // Vera came after Kenji, but she can only look: the wheel goes past her, to someone who can use it.
    const room = await show(list, ana, [kenji, { id: "vera", name: "Vera", role: "viewer" } as Person]);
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

  it.each([
    { title: "Spring launch", app: undefined, fresh: false, words: "Ask Builder to start a new draft." },
    { title: "Neighbourhood kit", app: "Previous sketch", fresh: true, words: "Ask Builder to continue the last draft it built together, or start a new one if that draft is unavailable." },
  ])("names the session and current build mode before approval in $title", async ({ title, app, fresh, words }) => {
    const list: Entry<Item>[] = [
      { id: "tg:bench", value: { t: "tg:bench", by: ana, ...(app ? { app } : {}), at: 1 } },
      // The ask can have an older fresh flag. Build it uses the current bench.
      { id: "tg:ask", value: { t: "tg:ask", turn: TURN, text: "A packing list", fresh, by: kenji, at: 5, state: "sent" } },
    ];
    const room = await show(list, ana, [kenji], { title });
    const sheet = root.querySelector(".tg-sheet");
    const contextId = sheet?.getAttribute("aria-describedby");
    const context = contextId && document.getElementById(contextId);
    expect(context).toBeInstanceOf(HTMLElement);
    expect(context && context.textContent?.trim()).toBe(`In ${title}. ${words}`);
    expect(sheet?.textContent).not.toContain("Previous sketch");
    expect(button("Build it")).toBeTruthy();
    expect(button("Not this one")).toBeTruthy();
    expect(fx.call).not.toHaveBeenCalled();
    expect(fx.openView).not.toHaveBeenCalled();
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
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
    expect([...root.querySelectorAll(".tg-part")].map((p) => p.className)).toEqual(["tg-part heading same", "tg-part field same now"]);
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

describe("build an app together: point at a part to change it", () => {
  const SAVE: CardAbout = { k: "button", t: "Save" };
  const screen = [{ k: "heading", t: "Packing list" }, { k: "field", t: "Item" }, { k: "button", t: "Save" }] as const;
  const staged = (o: { phase?: string; doing?: string; ask?: Record<string, unknown> | null; log?: Record<string, unknown>; screen?: readonly CardAbout[] } = {}): Entry<Item>[] => [
    { id: "tg:bench", value: { t: "tg:bench", by: ana, app: "Packing list", at: 1 } },
    { id: "tg:wheel", value: { t: "tg:wheel", who: kenji, by: ana, at: 1, turns: 0 } },
    { id: "tg:live", value: { t: "tg:live", phase: o.phase ?? "done", turn: TURN, app: "Packing list", ...(o.doing ? { doing: o.doing } : {}), screen: (o.screen ?? screen).map((p) => ({ ...p })), by: ana, at: 9 } as unknown as Item },
    ...(o.ask ? [{ id: "tg:ask", value: o.ask as unknown as Item }] : []),
    ...(o.log ? [{ id: "tg:log", value: o.log as unknown as Item }] : []),
  ];
  const withAbout = (id: string, lane: string, about: CardAbout, at = 2): Entry<Item> => ({ id, value: { t: "card", text: `Card ${id}`, lane, by: ana, at, about } });
  const part = (words: string) => [...root.querySelectorAll<HTMLElement>(".tg-slot")].find((s) => s.querySelector(".tg-part")?.textContent?.includes(words));

  it("makes each part of the stage a button that starts a card about it", async () => {
    const onPart = vi.fn();
    await show(staged(), kenji, [ana], { onPart });
    const labels = [...root.querySelectorAll<HTMLButtonElement>("button.tg-part")].map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(["Write a card about the heading “Packing list”", "Write a card about the field “Item”", "Write a card about the button “Save”"]);
    await act(() => { root.querySelector<HTMLButtonElement>('button.tg-part[aria-label="Write a card about the button “Save”"]')?.click(); });
    expect(onPart).toHaveBeenCalledWith(SAVE);
    expect(Object.keys(onPart.mock.calls[0]?.[0] as object).sort()).toEqual(["k", "t"]);
  });

  it("explains shared feedback on both repeated buttons without moving their pin or changing the target", async () => {
    const field: CardAbout = { k: "field", t: "Save" };
    const onPart = vi.fn();
    const list = [...staged({ screen: [SAVE, field, SAVE] }), withAbout("c1", "todo", SAVE)];
    const room = await show(list, kenji, [ana], { onPart });
    const sketch = root.querySelector(".tg-sketch");
    const grouped = sketch?.getAttribute("aria-describedby");
    expect(grouped && document.getElementById(grouped)?.textContent).toBe("Feedback is grouped when parts have the same type and label.");
    const parts = [...root.querySelectorAll<HTMLButtonElement>(".tg-sketch button.tg-part")];
    expect(parts.map((button) => button.getAttribute("aria-describedby"))).toEqual([grouped, null, grouped]);
    expect(parts.map((button) => button.parentElement?.querySelector(".tg-pin")?.textContent ?? null)).toEqual(["1, 1 card about this", null, null]);
    await act(async () => { parts[0]?.click(); parts[2]?.click(); });
    expect(onPart.mock.calls).toEqual([[SAVE], [SAVE]]);
    expect(room.update).not.toHaveBeenCalled();
    expect(room.patch).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
    expect(fx.call).not.toHaveBeenCalled();

    await show(staged({ screen: [SAVE, field] }), kenji, [ana], { onPart });
    expect(root.querySelector(".tg-sketch")?.hasAttribute("aria-describedby")).toBe(false);
    expect(root.querySelector(".tg-sketch button[aria-describedby]")).toBeNull();
    expect(grouped && document.getElementById(grouped)).toBeNull();
  });

  it("outlines the part a card is being written about", async () => {
    await show(staged(), kenji, [ana], { onPart: () => {}, pointing: SAVE });
    expect(part("Save")?.querySelector(".tg-part")?.classList.contains("pointed")).toBe(true);
    expect(part("Item")?.querySelector(".tg-part")?.classList.contains("pointed")).toBe(false);
  });

  it("pins each part with how many cards still to build are about it, never Done's", async () => {
    const list = [...staged(), withAbout("c1", "todo", SAVE), withAbout("c2", "doing", SAVE), withAbout("c3", "done", SAVE), withAbout("c4", "todo", { k: "field", t: "Item" })];
    await show(list, kenji, [ana], { onPart: () => {} });
    expect(part("Save")?.querySelector(".tg-pin [aria-hidden]")?.textContent).toBe("2");
    expect(part("Save")?.querySelector(".tg-pin .sr-only")?.textContent).toBe(", 2 cards about this");
    expect(part("Item")?.querySelector(".tg-pin [aria-hidden]")?.textContent).toBe("1");
    expect(part("Packing list")?.querySelector(".tg-pin")).toBeNull();
    // The pin sits beside the part, never inside the button it is about.
    expect(root.querySelector("button.tg-part .tg-pin")).toBeNull();
  });

  it("view only: the parts are a picture, and the pins still show", async () => {
    const list = [...staged(), withAbout("c1", "todo", SAVE)];
    await show(list, kenji, [ana], { onPart: () => {}, readOnly: true });
    expect(root.querySelectorAll("button.tg-part")).toHaveLength(0);
    expect(root.querySelector(".tg-sketch button")).toBeNull();
    expect(part("Save")?.querySelector(".tg-pin [aria-hidden]")?.textContent).toBe("1");
    await act(async () => render(null, root));
    await show(list, kenji, [ana]);
    expect(root.querySelectorAll("button.tg-part")).toHaveLength(0);
  });

  it("sends a card about a part with its part, shows its chip on the stage, and tells Builder which part first", async () => {
    const list: Entry<Item>[] = [
      { id: "tg:bench", value: { t: "tg:bench", by: ana, app: "Packing list", at: 1 } },
      { id: "tg:wheel", value: { t: "tg:wheel", who: kenji, by: ana, at: 1, turns: 0 } },
      withAbout("c1", "todo", SAVE),
    ];
    const room = await show(list, kenji, [ana]);
    expect(root.querySelector(".tg-steer-line .about-chip")?.textContent).toBe("About: Button “Save”");
    await press("Send to build");
    const v = room.update.mock.calls.find(([id]) => id === "tg:ask")?.[1];
    expect(v).toMatchObject({ card: "c1", text: "Card c1", about: SAVE, state: "sent" });

    // On the stage, for everyone: the ask and its part.
    await act(async () => render(null, root));
    const ask = { ...(v as object), turn: TURN };
    await show([...staged({ phase: "writing", ask: { ...ask, state: "building" } }), withAbout("c1", "doing", SAVE)], JUN, [ana, kenji]);
    expect(root.querySelector(".tg-stage .about-chip")?.textContent).toBe("About: Button “Save”");

    // On the bench: the sheet shows the part, and Builder hears "On “Save”: …".
    await act(async () => render(null, root));
    await show([...staged({ ask }), withAbout("c1", "doing", SAVE)], ana, [kenji]);
    expect(root.querySelector(".tg-sheet .about-chip")?.textContent).toBe("About: Button “Save”");
    await press("Build it");
    expect(fx.call.mock.calls[0]?.slice(0, 2)).toEqual(["build", { turn: TURN, ask: "On “Save”: Card c1", session: "Spring launch", by: "Kenji", fresh: false }]);
  });

  it("keeps the part in the log once built, and rings that part once on the stage", async () => {
    const ask = { t: "tg:ask", turn: TURN, card: "c1", about: SAVE, text: "Bigger", fresh: false, by: kenji, at: 5, state: "building" };
    const room = await show([...staged({ phase: "writing", ask }), withAbout("c1", "doing", SAVE)], ana, [kenji]);
    await act(async () => { for (const f of fx.stateFns) f({ v: 1, phase: "done", turn: TURN, app: "Packing list", at: 10 }); });
    expect(room.update.mock.calls.find(([id]) => id === "tg:log")?.[1]).toMatchObject({ turns: [{ turn: TURN, card: "c1", about: SAVE }] });

    await act(async () => render(null, root));
    await show(staged({ log: { t: "tg:log", turns: [{ turn: TURN, text: "Bigger", who: kenji, card: "c1", about: SAVE, at: 10 }], by: ana, at: 10 } }), kenji, [ana]);
    expect(part("Save")?.querySelector(".tg-part")?.classList.contains("changed")).toBe(true);
    expect(part("Item")?.querySelector(".tg-part")?.classList.contains("changed")).toBe(false);
  });

  it("gives the part Builder is changing now its own ring, apart from its pin", async () => {
    const ask = { t: "tg:ask", turn: TURN, text: "Bigger", fresh: false, by: kenji, at: 5, state: "building" };
    await show([...staged({ phase: "writing", doing: "Changing the button “Save”", ask }), withAbout("c1", "todo", SAVE)], kenji, [ana]);
    const save = part("Save");
    expect(save?.querySelector(".tg-part")?.classList.contains("now")).toBe(true);
    expect(save?.querySelector(".tg-pin")?.classList.contains("now")).toBe(false);
    expect(part("Item")?.querySelector(".tg-part")?.classList.contains("now")).toBe(false);
  });
});
