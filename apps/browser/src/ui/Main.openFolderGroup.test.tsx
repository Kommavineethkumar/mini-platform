// "Open as a group" on the Bookmarks page, as the Browser's own view wires it: the saved folder's pages go to
// tabActions.openFolderAsGroup with the name and the tab the page is shown in, and a private tab is not offered the button.
// The write itself is tested in tabActions.openFolderAsGroup.test.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

const openGroup = vi.hoisted(() => vi.fn());
vi.mock("../tabActions", async (orig) => ({ ...(await orig<typeof import("../tabActions")>()), openFolderAsGroup: openGroup }));

const { Main } = await import("./Main");
const { ready: init } = await import("../mini");
const { boot, tabs, bookmarks } = await import("../state");
const { openTab } = await import("../tabActions");

const wait = (ms = 60) => new Promise((r) => setTimeout(r, ms));
let root: HTMLElement;
const groupBtn = () => [...root.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Open as a group") as HTMLButtonElement | undefined;

beforeEach(async () => {
  openGroup.mockReset();
  await init(); await boot({ wipePrivate: false });
  bookmarks.value = { folders: [{ id: "f1", name: "Trip" }], items: ["a", "b"].map((n, i) => ({ id: n, url: `https://${n}.fixture.invalid/`, title: n, folder: "f1", addedAt: i })) };
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { render(null, root); root.remove(); });

const show = async (opts: { private?: boolean }) => {
  await openTab("mini://bookmarks", opts);
  await act(async () => { render(h(Main, {}), root); await wait(); });
  await act(async () => { ([...root.querySelectorAll("nav button")].find((x) => x.textContent?.includes("Trip")) as HTMLElement | undefined)?.click(); await wait(); });
};

it("sends the folder's name and pages, and the tab the page is shown in, to the group opener", async () => {
  openGroup.mockResolvedValue({ opened: 2, name: "Trip" });
  await show({});
  await act(async () => { groupBtn()?.click(); await wait(); });
  expect(openGroup).toHaveBeenCalledWith({ name: "Trip", urls: ["https://a.fixture.invalid/", "https://b.fixture.invalid/"], viewerId: tabs.value.activeId });
});

it("offers no button in a private tab", async () => {
  await show({ private: true });
  expect(groupBtn()).toBeUndefined();
  expect(openGroup).not.toHaveBeenCalled();
});
