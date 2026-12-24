// "Save files from this page": the row under More… in the Browser's menu, and the same row in the band's menu, open the panel for the
// tab in front; the line under the page shows how the saving goes.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";

vi.mock("./PageFilesDialog", () => ({ PageFilesDialog: () => null }));
vi.mock("../shell", async (orig) => ({ ...(await orig<typeof import("../shell")>()), postShell: () => {} }));
// No desktop here, so whether the page can be read and saved from is answered for it (pageFiles.test.ts covers the rule).
vi.mock("../pageFiles", async (orig) => ({ ...(await orig<typeof import("../pageFiles")>()), canTakeFiles: (t: { url: string; agent?: boolean } | null) => !!t && !t.agent && t.url.startsWith("https:") }));

import { Main } from "./Main";
import { ready as init, mini } from "../mini";
import { filesTab, saving } from "../pageFiles";
import { boot, dispatch, settings, uid } from "../state";
import { openMenuGroup } from "../test-support/moreMenu";

// biome-ignore lint/suspicious/noExplicitAny: a band command's input and answer are whatever that command takes
const handlers = new Map<string, (input: unknown) => unknown>();
let root: HTMLElement;
let spy: { mockRestore(): void };
const settle = () => new Promise((r) => setTimeout(r, 40));
const open = async (url: string, agent = false) => {
  const id = uid("tab");
  await act(async () => { await dispatch({ type: "open", id, url, private: false, agent, activate: true, now: Date.now() }); await settle(); });
  return id;
};
const pressBand = () => act(async () => { await handlers.get("toolbar.item")?.({ id: "menu:files" }); await settle(); });
const row = (label: string) => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((x) => x.textContent === label);

// With Save what's on this page on (it comes on), that row does this job; these are the page's files for a person who turned it off.
beforeEach(async () => {
  handlers.clear(); filesTab.value = null;
  await init(); await boot({ wipePrivate: false });
  settings.value = { ...settings.peek(), labsCollect: false };
  const handle = mini.handle.bind(mini);
  // biome-ignore lint/suspicious/noExplicitAny: as above
  spy = vi.spyOn(mini, "handle").mockImplementation((name: string, fn: any) => { handlers.set(name, fn); return handle(name, fn); });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(Main, {}), root); await settle(); });
});
afterEach(() => { render(null, root); root.remove(); spy.mockRestore(); filesTab.value = null; saving.value = null; document.body.innerHTML = ""; });

it("waits under More… in the menu, and opens for the tab in front", async () => {
  const id = await open("https://uni.example/course");
  await act(async () => { (document.querySelector('.br-bar button[aria-label="More"]') as HTMLElement).click(); await settle(); });
  expect(row("Save files from this page…")).toBeUndefined();
  await act(async () => { row("More…")?.click(); await settle(); });
  await openMenuGroup("Save from this page");
  await act(async () => { row("Save files from this page…")?.click(); await settle(); });
  expect(filesTab.value).toBe(id);
});

it("opens from the band's menu, never for an agent's tab, and its line opens Downloads", async () => {
  await open("https://uni.example/agent", true);
  await pressBand();
  expect(filesTab.value).toBeNull();
  const id = await open("https://uni.example/course");
  await pressBand();
  expect(filesTab.value).toBe(id);
  await act(async () => { filesTab.value = null; saving.value = { id: 1, tabId: id, private: false, phase: "done", items: [{ file: { id: 0, url: "https://uni.example/a.pdf", name: "a.pdf", words: "", kind: "documents", type: "PDF", own: true }, state: "saved", savedAs: "a.pdf" }] }; await settle(); });
  const show = [...document.querySelectorAll<HTMLElement>(".pf-strip button")].find((b) => b.textContent === "Show downloads");
  await act(async () => { show?.click(); await settle(); });
  expect(document.querySelector('[role="dialog"][aria-label="Downloads"], [aria-label="Downloads"][role]')).toBeTruthy();
});
