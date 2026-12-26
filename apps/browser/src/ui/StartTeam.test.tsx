// The new tab page's lines from the team: what can be joined now, and what is new.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";

const fx = await vi.hoisted(async () => {
  const { signal } = await import("@preact/signals");
  return { join: vi.fn(async () => {}), on: signal(false), pages: signal<unknown[]>([]), added: signal<unknown[]>([]) };
});
vi.mock("./walkthroughState", () => ({ joinWalkthrough: fx.join, walkthroughOn: () => fx.on.value, walkItem: { value: null, peek: () => null } }));
vi.mock("../teamGroups", () => ({ newTeamGroups: signal([]), teamGroupUntold: fx.added }));
vi.mock("../teamPassages", async () => { const { computed } = await import("@preact/signals"); return { teamNews: computed(() => ({ pages: fx.pages.value, passages: [], replies: [] })) }; });
const { StartWalks, teamNewsLine } = await import("./StartTeam");
const { teamWalks } = await import("../teamPages");

const walk = (over: object = {}) => ({ v: 1 as const, id: "w:u1", room: "walkthrough-abc", title: "Harbour tour", at: Date.now(), by: { id: "u1", name: "Asha" }, ...over });
let root: HTMLDivElement;
beforeEach(() => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] }); fx.on.value = false; fx.pages.value = []; fx.added.value = []; root = document.createElement("div"); document.body.append(root); });
afterEach(() => { render(null, root); root.remove(); teamWalks.value = []; fx.join.mockClear(); vi.useRealTimers(); });
const show = () => act(() => render(<StartWalks />, root));

it("says who is showing pages now, and joins with one press", async () => {
  teamWalks.value = [walk()];
  await show();
  expect(root.textContent).toContain("Asha is showing pages live: “Harbour tour”");
  await act(async () => root.querySelector("button")?.click());
  expect(fx.join).toHaveBeenCalledExactlyOnceWith({ room: "walkthrough-abc", presenter: "u1" });
});

it("drops one whose presenter is gone without a word, and shows none while the person is in one", async () => {
  teamWalks.value = [walk()];
  await show();
  await act(async () => { vi.advanceTimersByTime(6 * 60_000); });
  expect(root.textContent).toBe("");
  await act(async () => { teamWalks.value = [walk()]; });
  expect(root.textContent).toContain("Asha");
  await act(async () => { fx.on.value = true; });
  expect(root.textContent).toBe("");
});

it("says what is new in one line, with or without a walkthrough", async () => {
  expect(teamNewsLine()).toBeNull();
  fx.pages.value = [{}, {}];
  await show();
  expect(root.querySelector(".start-walks")).toBeNull();
  expect(teamNewsLine()).toBe("2 new pages on the team reading list");
});

it("adds what came to shared groups to the other news, and names the group while that is all", () => {
  const ben = { id: "u2", name: "Ben" };
  fx.added.value = [{ row: { name: "Ferries" }, pages: [{ by: ben }, { by: ben }] }];
  expect(teamNewsLine()).toBe("Ben added 2 pages to “Ferries”");
  fx.pages.value = [{}];
  expect(teamNewsLine()).toBe("1 new page on the team reading list, and 2 more in shared tab groups");
});
