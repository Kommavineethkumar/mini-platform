// The Browser's bar is calm at rest and its More menu shows the daily rows first; everything that left the bar or the
// first screen of More stays one press away (docs/dev/SIMPLE_FIRST.md).
import { afterEach, beforeEach, expect, it } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { Main } from "./Main";
import { ready as init } from "../mini";
import { boot } from "../state";

let root: HTMLElement;
function must<T>(value: T | null | undefined, what: string): T {
  if (value == null) throw new Error(`expected ${what} to be present`);
  return value;
}
const bar = () => must(root.querySelector(".br-bar"), "the toolbar");
const moreButton = () => must(root.querySelector<HTMLButtonElement>('.br-bar button[aria-label="More"]'), "the More button");
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[aria-label="More"] [role="menuitem"]')];
const row = (text: string) => must(rows().find((el) => el.textContent?.includes(text)), `the "${text}" row`);
const names = () => rows().map((el) => el.querySelector(".t")?.textContent ?? el.textContent?.trim());
const openMore = () => act(() => moreButton().click());
const unfold = () => act(() => row("More…").click());

beforeEach(async () => {
  await init(); await boot({ wipePrivate: false });
  root = document.body.appendChild(document.createElement("div"));
  await act(async () => { render(h(Main, {}), root); await new Promise((r) => setTimeout(r, 50)); });
});
afterEach(() => { render(null, root); root.remove(); document.body.innerHTML = ""; });

it("keeps the bar calm at rest, with More as the last control", () => {
  const labels = [...bar().querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
  expect(labels).toEqual(expect.arrayContaining(["Back", "Forward", "More"]));
  expect(labels.at(-1)).toBe("More");
  expect(bar().querySelector(".id-chip"), "a Personal profile chip").toBeNull();
  expect(bar().querySelector(".eng-chip"), "an idle single-engine chip").toBeNull();
  expect(labels).not.toContain("Reader mode");
  expect(labels.some((l) => l?.startsWith("Downloads"))).toBe(false);
});

it("shows the daily rows first and folds the rest behind More…", async () => {
  await openMore();
  const daily = names();
  expect(daily.slice(0, 6)).toEqual(["New tab", "New private tab", "History", "Bookmarks", "Read later", "Downloads"]);
  expect(daily).toContain("Find in page");
  expect(daily).toContain("More…");
  for (const folded of ["Close tab", "Reopen closed tab", "Reader mode", "Profile…", "Send a pack of pages…", "Open in system browser"]) {
    expect(daily).not.toContain(folded);
  }

  await unfold();
  const all = names();
  expect(all).not.toContain("More…");
  // (Share and the packs need the shell, so a standalone run does not list them.)
  for (const revealed of ["Close tab", "Reopen closed tab", "Reader mode", "Profile…", "Open in system browser", "Tonight", "Next week"]) {
    expect(all).toContain(revealed);
  }
  // Focus lands on the first row the fold revealed, so a keyboard user carries on from where they were.
  expect(document.activeElement?.textContent).toContain("Close tab");
});

it("does not treat a held Enter after revealing More as a new choice", async () => {
  await openMore();
  await unfold();
  const close = row("Close tab");
  expect(document.activeElement).toBe(close);
  const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
  close.dispatchEvent(held);
  expect(held.defaultPrevented).toBe(true);
  expect(document.activeElement).toBe(close);
  const fresh = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  close.dispatchEvent(fresh);
  expect(fresh.defaultPrevented).toBe(false);
});

it("starts folded again every time More opens", async () => {
  await openMore();
  await unfold();
  expect(names()).toContain("Close tab");
  await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });
  expect(rows()).toHaveLength(0);
  await openMore();
  expect(names()).toContain("More…");
  expect(names()).not.toContain("Close tab");
});

it("opens Downloads and the profile panel from More, anchored under More now that their bar controls rest", async () => {
  await openMore();
  await act(() => row("Downloads").click());
  expect(document.querySelector('[aria-label="Downloads"]:not(button)')).not.toBeNull();
  await act(() => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); });

  await openMore();
  await unfold();
  await act(async () => { row("Profile…").click(); await new Promise((r) => setTimeout(r, 30)); });
  expect(document.querySelector('[role="listbox"][aria-label="Profile for new tabs"]')).not.toBeNull();
});

// Everyday basics: Save page as PDF sits behind More…, and only where the page's engine says it can (printPage.ts `canSavePdf`).
// This run has the built-in engine, whose row carries no print flag, so the row is hidden, not greyed out.
it("does not offer Save page as PDF where the page's engine cannot print", async () => {
  await openMore();
  expect(names()).not.toContain("Save page as PDF");
  await unfold();
  expect(names()).not.toContain("Save page as PDF");
});

it("offers Add to project… for a web page in front, after Read page later, and only while Mini offers it", async () => {
  const { setCanAddToProject } = await import("@mini/kit"), { openTab } = await import("../tabActions");
  await act(async () => { await openTab("https://a.example/tram"); await new Promise((r) => setTimeout(r, 30)); });
  await openMore();
  expect(names()).not.toContain("Add to project…");
  await act(async () => { setCanAddToProject(true); });
  expect(names().indexOf("Add to project…")).toBe(names().findIndex((n) => n?.startsWith("Read page later")) + 1);
  const real = Object.getOwnPropertyDescriptor(window, "parent"), said: unknown[] = [];
  Object.defineProperty(window, "parent", { configurable: true, value: { postMessage: (m: unknown) => said.push(m) } });
  await act(() => row("Add to project…").click());
  if (real) Object.defineProperty(window, "parent", real);
  const id = (await import("../state")).tabs.peek().activeId;
  expect(said).toContainEqual(expect.objectContaining({ type: "project.pick", items: [expect.objectContaining({ id })] }));
  expect(rows()).toEqual([]);
  await act(async () => { await openTab("https://a.example/", { private: true }); await new Promise((r) => setTimeout(r, 30)); });
  await openMore();
  expect(names()).not.toContain("Add to project…");
  await act(async () => { setCanAddToProject(false); });
});
