// @vitest-environment happy-dom
// Build an app together (Labs) by keyboard: the steerer's choices take the keyboard when they open and give it back.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BuildTogether } from "../src/BuildTogether";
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
const button = (name: string) => [...root.querySelectorAll("button")].find((b) => b.textContent?.trim() === name);

const press = async (name: string) => {
  const b = button(name);
  b?.focus();
  expect(document.activeElement).toBe(b);
  await act(async () => { b?.click(); });
};
const steered = (cards: Entry<Item>[]): Entry<Item>[] => [
  { id: "tg:bench", value: { t: "tg:bench", by: ana, at: 1 } },
  { id: "tg:wheel", value: { t: "tg:wheel", who: kenji, by: ana, at: 1, turns: 0 } },
  ...cards,
];

describe("the steerer's line by keyboard", () => {
  it("goes to the first card on Choose another, and back on Cancel", async () => {
    await show(steered([card("c1", "Older card", "todo", 1), card("c2", "Newer card", "todo", 2)]), kenji, [ana]);
    await press("Choose another");
    expect(document.activeElement).toBe(root.querySelector('input[name="tg-pick"]'));
    await press("Cancel");
    expect(document.activeElement).toBe(button("Choose another"));
  });
  it("goes to the words on Write it, when there is no card to choose", async () => {
    await show(steered([]), kenji, [ana]);
    await press("Write it");
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
  });
});
