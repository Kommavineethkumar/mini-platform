// Tabs opened behind the one in front carry a title this computer already knows, without loading their page.
import { beforeEach, expect, it } from "vitest";
import * as browser from "./mini";
import { owners, pages } from "./pages";
import { bookmarks, boot, history, tabs } from "./state";
import { openFolderAsGroup, openTab } from "./tabActions";

const A = "https://food.example/soup", B = "https://food.example/bread", C = "https://food.example/new";

beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
  owners.value = {};
  history.value = [{ url: A, title: "Soup of the day", visitedAt: 1, by: "you" }];
  bookmarks.value = { folders: [], items: [{ id: "b1", url: B, title: "Good bread", folder: null, addedAt: 1 }] };
});

const titles = () => tabs.peek().tabs.slice(1).map((t) => t.title);

it("names a tab opened in the background from History or Bookmarks, and leaves its page unloaded", async () => {
  const front = await openTab("https://front.example/");
  for (const u of [A, B, C]) await openTab(u, { activate: false });
  expect(titles()).toEqual(["Soup of the day", "Good bread", ""]);
  expect(tabs.peek().activeId).toBe(front);
  for (const t of tabs.peek().tabs.slice(1)) expect(pages.peek()[t.id]).toBeUndefined();
});

it("names the tabs of a folder opened as a group", async () => {
  await openTab("https://front.example/");
  await openFolderAsGroup({ name: "Food", urls: [A, B, C] });
  expect(titles()).toEqual(["Soup of the day", "Good bread", ""]);
});

it("leaves a private tab without one", async () => {
  await openTab("https://front.example/");
  await openTab(A, { activate: false, private: true });
  expect(tabs.peek().tabs.find((t) => t.private)?.title).toBe("");
});
