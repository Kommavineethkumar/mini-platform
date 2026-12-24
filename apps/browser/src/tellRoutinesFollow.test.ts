// Recipes is told what the person did in the Browser, never from a private tab, an agent's or one a recipe opened.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ready as init, mini } from "./mini";
import { boot, dispatch, tabs } from "./state";
import { bookmarkPage } from "./bookmarkActions";
import { saveLinkForLater, saveTabForLater } from "./readLater";

vi.mock("./mini", async (orig) => ({ ...(await orig<typeof import("./mini")>()), standalone: false }));

const TELL = "recipes.trigger.event.v1";
let installed: string[], told: { event: string; payload: Record<string, string> }[];
let spies: { mockRestore(): void }[];
const originalUi = mini.ui;

beforeEach(async () => {
  await init(); await boot({ wipePrivate: false });
  await dispatch(...tabs.peek().tabs.map((t) => ({ type: "close", id: t.id }) as const));
  installed = [TELL]; told = [];
  const real = mini.cap.bind(mini);
  spies = [vi.spyOn(mini, "cap").mockImplementation((async (cap: string, op: string, args: never) =>
    cap === "actions.invoke" && op === "list" ? { actions: installed.map((id) => ({ id })) } : real(cap as never, op as never, args)) as never),
  vi.spyOn(mini, "call").mockImplementation((async (action: string, input: never) => { if (action === TELL) told.push(input); return {}; }) as never)];
  Object.defineProperty(mini, "ui", { configurable: true, value: { ...originalUi, toast: vi.fn(), toastError: vi.fn() } });
});
afterEach(() => { spies.forEach((s) => { s.mockRestore(); }); Object.defineProperty(mini, "ui", { configurable: true, value: originalUi }); });

const open = (id: string, extra: Record<string, unknown> = {}) => dispatch({ type: "open", id, url: `https://${id}.example/story`, title: `Story ${id}`, now: Date.now(), ...extra } as Parameters<typeof dispatch>[0]);
const settled = () => new Promise((r) => setTimeout(r, 20));

it("tells of a new bookmark once, and not of one that was there", async () => {
  const page = { url: `https://new-${Date.now()}.example/`, title: "New" };
  await bookmarkPage(page); await bookmarkPage(page); await settled();
  expect(told).toEqual([{ event: "browser.bookmarked", payload: page }]);
});

it("sends nothing when Recipes is not here", async () => {
  installed = [];
  await bookmarkPage({ url: "https://quiet.example/", title: "Quiet" }); await settled();
  expect(told).toEqual([]);
});

it("tells of pages saved to Read later, not of ones waiting there already", async () => {
  await open("a");
  await saveTabForLater("a"); await saveTabForLater("a");
  await saveLinkForLater("https://link.example/x", { private: false, agent: false } as never); await settled();
  expect(told.map((t) => t.payload.url)).toEqual(["https://a.example/story", "https://link.example/x"]);
});

it("nothing from a private tab is ever told", async () => {
  await open("p", { private: true });
  await bookmarkPage({ url: "https://p.example/story", title: "Secret", private: true });
  await saveTabForLater("p");
  await saveLinkForLater("https://secret.example/x", { private: true, agent: false } as never);
  await settled();
  expect(told).toEqual([]);
});
