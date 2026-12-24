// History and Bookmarks open beside the tab in front, but never inside its group.
import { beforeEach, expect, it } from "vitest";
import * as browser from "./mini";
import { owners } from "./pages";
import { boot, dispatch, tabs } from "./state";
import { activate, duplicateTab, openTab, openToolTab } from "./tabActions";

beforeEach(async () => {
  localStorage.clear();
  await browser.ready();
  await boot({ wipePrivate: false });
  owners.value = {};
});

const rows = () => tabs.peek().tabs.map((t) => `${t.url.replace(/^mini:\/\/|^https:\/\/|\.example\/$/g, "")}${t.group ? `(${t.group})` : ""}`);

it("opens under the whole group, outside it", async () => {
  const a = await openTab("https://a.example/");
  const b = await openTab("https://b.example/");
  await openTab("https://c.example/");
  await dispatch({ type: "createGroup", id: "g1", name: "Trip", tabId: a }, { type: "setGroup", id: b, group: "g1" });
  await activate(a);
  const id = await openToolTab("mini://history");
  expect(rows()).toEqual(["a(g1)", "b(g1)", "history", "c"]);
  expect(tabs.peek().activeId).toBe(id);
});

it("opens right under a tab that is in no group, in that tab's profile", async () => {
  const a = await openTab("https://a.example/", { profile: "project-x" });
  await openTab("https://b.example/");
  await activate(a);
  const id = await openToolTab("mini://bookmarks");
  expect(rows()).toEqual(["a", "bookmarks", "b"]);
  expect(tabs.peek().tabs.find((t) => t.id === id)?.profile).toBe("project-x");
});

it("leaves a link opened beside a grouped tab, and a copy of one, in the group", async () => {
  const a = await openTab("https://a.example/");
  await dispatch({ type: "createGroup", id: "g1", name: "Trip", tabId: a });
  await openTab("https://link.example/", { after: a });
  await duplicateTab(a);
  expect(rows()).toEqual(["a(g1)", "a(g1)", "link(g1)"]);
});
