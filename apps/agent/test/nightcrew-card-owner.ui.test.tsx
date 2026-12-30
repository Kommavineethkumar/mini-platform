// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BOARD_KEY, emptyBoard, type CrewCard } from "../src/core/nightcrew";
import type { AgentPlatform } from "../src/core/types";
import { NightCrew } from "../src/ui/NightCrew";
import type { NightCrewHost } from "../src/ui/nightCrewDesk";

const task = (id: string, title: string, result: string): CrewCard => ({
  id, title, result, kind: "task", state: "done", member: "ode", createdAt: 1,
});
const review = (id: string, from: string, title: string): CrewCard => ({
  id, from, title, kind: "review", state: "need", member: "ode", createdAt: 2,
});

let root: HTMLElement;
beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
});
afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  vi.unstubAllGlobals();
});

function must<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("Missing Night Crew fixture control");
  return value;
}

const card = (id: string) => root.querySelector(`.nc-card[data-card="${id}"]`);
const button = (id: string, selector: string) => must(card(id)?.querySelector<HTMLButtonElement>(selector));
const result = (id: string) => card(id)?.querySelector(".nc-result")?.textContent;

async function mount() {
  let board = {
    ...emptyBoard(),
    cards: [
      task("task-a", "Draft A", "First fictional result."),
      task("task-b", "Draft B", "Second fictional result."),
      review("review-a", "task-a", "Draft A"),
      review("review-b", "task-b", "Draft B"),
    ],
  };
  const unexpected = vi.fn((kind: unknown): never => { throw new Error(`Unexpected fixture operation: ${String(kind)}`); });
  const fetch = vi.fn(() => unexpected("fetch"));
  vi.stubGlobal("fetch", fetch);
  const get = vi.fn(async (key: string) => key === BOARD_KEY ? structuredClone(board) : unexpected(key));
  const set = vi.fn(async (key: string, next: typeof board) => {
    if (key !== BOARD_KEY) unexpected(key);
    board = structuredClone(next);
  });
  const platform = new Proxy({ store: { get, set } }, {
    get(target, key) {
      if (key !== "store") return unexpected(key);
      return target.store;
    },
  }) as unknown as AgentPlatform;
  const openChat = vi.fn((id: string) => unexpected(id));
  const host: NightCrewHost = {
    platform,
    base: () => unexpected("base"),
    catalog: () => unexpected("catalog"),
    runTurn: () => unexpected("runTurn"),
  };
  await act(() => render(<NightCrew host={host} view={{ openChat }} />, root));
  await vi.waitFor(() => expect(card("review-a")).not.toBeNull());
  expect(card("review-b")).not.toBeNull();
  return async () => {
    await vi.waitFor(() => expect(set).toHaveBeenCalled());
    expect(get.mock.calls).toEqual([[BOARD_KEY], [BOARD_KEY]]); // as it opens, and as it is now before the dismissal is made on it
    expect(set).toHaveBeenCalledTimes(1); // the one deliberate local dismissal
    expect(board.cards.map((c) => c.id)).toEqual(["task-a", "task-b", "review-b"]);
    expect(openChat).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(unexpected).not.toHaveBeenCalled();
  };
}

describe("Night Crew draft disclosure belongs to the review card", () => {
  it("does not reveal the next draft when the opened review ahead of it is dismissed", async () => {
    const verify = await mount();
    await act(() => button("review-a", ".nc-more").click());
    expect(result("review-a")).toBe("First fictional result.");
    expect(result("review-b")).toBeUndefined();

    await act(() => button("review-a", `[aria-label='Dismiss "Draft A"']`).click());
    expect(card("review-a")).toBeNull();
    expect(card("task-a")?.closest("section")?.getAttribute("aria-label")).toBe("Done");
    expect(button("review-b", ".nc-more").getAttribute("aria-expanded")).toBe("false");
    expect(result("review-b")).toBeUndefined();
    await act(() => button("review-b", ".nc-more").click());
    expect(result("review-b")).toBe("Second fictional result.");
    await verify();
  });

  it("keeps a draft open when a different review ahead of it is dismissed", async () => {
    const verify = await mount();
    await act(() => button("review-b", ".nc-more").click());
    expect(result("review-b")).toBe("Second fictional result.");

    await act(() => button("review-a", `[aria-label='Dismiss "Draft A"']`).click());
    expect(card("review-a")).toBeNull();
    expect(button("review-b", ".nc-more").getAttribute("aria-expanded")).toBe("true");
    expect(result("review-b")).toBe("Second fictional result.");
    await verify();
  });
});
