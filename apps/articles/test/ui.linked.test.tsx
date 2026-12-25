// @vitest-environment happy-dom
// "Linked items" for a page the person saved: Mini is told which one is open, and a link from another app opens one.
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
vi.mock("@mini/sdk", async () => (await import("./ui.setup")).sdk);
import { withHighlights } from "../lab/marked";
import { all, host, key, must, press, root, row, settle, start, stop, type } from "./ui.setup";

type Item = { key: string; title: string } | null;
let linkable: Item[], shown: Item[], open: ((key: string) => void) | undefined;
afterEach(stop);
const begin = async (o: Parameters<typeof start>[0] = {}) => {
  linkable = []; shown = []; open = undefined;
  await start({ ...o, host: (f) => { f.mini.shared = { linkable: (i: Item) => { linkable.push(i); }, show: (i: Item) => { shown.push(i); }, onOpen: (cb: (key: string) => void) => { open = cb; return () => {}; } }; } });
};
const link = async (to: string) => { await act(async () => { open?.(to); }); await settle(5); };
const title = () => document.querySelector("h1")?.textContent;

it("opens the page a link names, tells Mini that it can be linked, and tells the team nothing", async () => {
  await begin();
  expect(linkable).toEqual([null]);
  await link("mine:bread");
  const page = host.now.data.saved.find((p) => p.id === "bread");
  expect(title()).toBe(page?.title);
  expect(linkable.at(-1)).toEqual({ key: "mine:bread", title: page?.title });
  expect(shown.filter(Boolean)).toEqual([]);
  await key("Escape");
  expect(linkable.at(-1)).toBeNull();
});
it("finds a page that was saved since, and says so when one is gone", async () => {
  await begin();
  const first = host.now.data.saved.find((p) => p.id === "bread");
  if (!first) throw new Error("bread is not saved");
  host.now.data.saved = [...host.now.data.saved, { ...first, id: "since", title: "Saved since" }];
  host.now.data.savedBlocks.since = host.now.data.savedBlocks[first.id] ?? [];
  await link("mine:since");
  expect(title()).toBe("Saved since");
  await link("mine:nope");
  expect(document.body.textContent).toContain("This article is not here any more.");
  expect(title()).toBe("Saved since");
});
it("names a post only once it is saved, and does not take a team's key for a page of the person's own", async () => {
  await begin();
  await press(row("post:tidepoolnotes:limpet"));
  expect(linkable.at(-1)).toBeNull();
  await key("s");
  await settle(5);
  expect(linkable.at(-1)?.key).toMatch(/^mine:/);
  await press(root.querySelector<HTMLElement>("[data-row]") ?? root);
  await link("bread");
  expect(title()).not.toBe(host.now.data.saved.find((p) => p.id === "bread")?.title);
});
const BUSY = "Finish or close what is open in Articles first.";
it("takes no half-written note away, and opens the page once that is closed", async () => {
  await begin({ change: withHighlights });
  await press(row("post:tidepoolnotes:limpet")); await settle(30);
  await press(must(all(".mark-stop")[0]));
  await press(must(all('[role="menuitem"]').find((m) => m.textContent === "Add a note")));
  const note = () => document.querySelector<HTMLTextAreaElement>('[role="dialog"] textarea');
  await act(async () => { const box = must(note()); box.value = "For Mira"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await link("mine:bread");
  expect(document.body.textContent).toContain(BUSY);
  expect([note()?.value, title()]).toEqual(["For Mira", "The limpet that goes home"]);
  await press("Save note"); await settle(30);
  await link("mine:bread");
  expect(title()).toBe(host.now.data.saved.find((p) => p.id === "bread")?.title);
});
it("takes no word away that was typed under Your words", async () => {
  await begin({ params: { words: true } });
  await type("A word to watch for", "tides");
  await link("mine:bread");
  expect(document.body.textContent).toContain(BUSY);
  expect(document.querySelector<HTMLInputElement>(".words-add input")?.value).toBe("tides");
});
