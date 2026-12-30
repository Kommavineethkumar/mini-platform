// @vitest-environment happy-dom
// The viewer's local shrink control only, with no picks, winner, game advance or live timer.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GameStage } from "../src/GameStage";
import { newGame, type Game } from "../src/games";
import { boardOf, type Entry, type Item } from "../src/model";
import type { Room } from "../src/rooms";

const viewer = { id: "fixture-viewer", name: "Viewer" };
const author = { id: "fixture-author", name: "Author" };
const ids = ["c1", "c2", "c3", "c4"];
const entries: Entry<Item>[] = ids.map((id, at) => ({
  id, value: { t: "card", text: `Visible fixture card ${id}`, lane: "ideas", by: author, at: at + 1 },
}));
const board = boardOf(entries, "brainstorm", viewer.id);
const initial = () => newGame("bracket", ids, author, 1000);
const fakeRoom = () => ({ update: vi.fn(), batch: vi.fn() });
const track = <T,>(p: Promise<T>) => p;

let root: HTMLDivElement;
let first: ReturnType<typeof fakeRoom>;
let replacement: ReturnType<typeof fakeRoom>;
const onChooser = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  root = document.body.appendChild(document.createElement("div"));
  first = fakeRoom();
  replacement = fakeRoom();
  onChooser.mockClear();
});
afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.useRealTimers();
});
const show = (game: Game | null, room = first, me = viewer) => act(() => {
  render(<GameStage room={room as unknown as Room<Item>} game={game} entries={entries} board={board} me={me}
    peers={[]} here={[me.id]} canRun={false} readOnly veiled={false} chooser={false} onChooser={onChooser}
    track={track} failed={() => () => { throw new Error("Unexpected game operation"); }} said={() => {}} />, root);
});
const stage = () => root.querySelector(".game-stage");
const strip = () => root.querySelector(".game-strip");
const shrink = () => {
  const button = root.querySelector<HTMLButtonElement>('button[aria-label="Make the game smaller"]');
  expect(button).not.toBeNull();
  act(() => { button?.click(); });
  expect(strip()).not.toBeNull();
  expect(stage()).toBeNull();
};
const expectNoWrites = () => {
  for (const room of [first, replacement]) {
    expect(room.update).not.toHaveBeenCalled();
    expect(room.batch).not.toHaveBeenCalled();
  }
  expect(onChooser).not.toHaveBeenCalled();
};

describe("the game viewer's local shrink control", () => {
  it.each(["replacement game", "replacement room", "viewer", "unavailable and back"] as const)("opens the stage afresh after a %s change", (change) => {
    const game = initial();
    show(game);
    expect(stage()?.getAttribute("aria-label")).toBe("Bracket");
    shrink();

    if (change === "replacement game") show(newGame("bracket", ids, author, 2000));
    else if (change === "replacement room") show(game, replacement);
    else if (change === "viewer") show(game, first, { id: "fixture-other-viewer", name: "Other viewer" });
    else {
      show(null);
      expect(stage()).toBeNull();
      expect(strip()).toBeNull();
      show(game);
    }

    expect(strip()).toBeNull();
    expect(stage()?.getAttribute("aria-label")).toBe("Bracket");
    expect(root.querySelector(".game-bracket")).not.toBeNull();
    expectNoWrites();
  });

  it("keeps the current game small on an equivalent redraw and opens it on request", () => {
    const game = initial();
    show(game);
    shrink();
    show({ ...game, cards: [...game.cards] });
    expect(strip()).not.toBeNull();
    expect(stage()).toBeNull();

    const back = [...root.querySelectorAll<HTMLButtonElement>(".game-strip button")].find((b) => b.textContent?.trim() === "Back to the game");
    expect(back).toBeDefined();
    act(() => { back?.click(); });
    expect(stage()?.getAttribute("aria-label")).toBe("Bracket");
    expect(strip()).toBeNull();
    expectNoWrites();
  });
});
