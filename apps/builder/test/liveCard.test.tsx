// @vitest-environment happy-dom
// Labs, Live cards for websites: "Live card" among the things to make, only while the shell says the lab is on.
import { render, h } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import { MAX_WANT, liveCardTarget, liveCardWord, siteAddress, siteIn } from "../src/core/liveCard";
import { Store } from "../src/core/persist";
import { App, type Host } from "../src/ui/App";

let root: HTMLElement | undefined;
afterEach(() => { if (root) { render(null, root); root.remove(); root = undefined; } });
const button = (label: string) => [...document.body.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const kind = (label: string) => [...document.querySelectorAll<HTMLElement>(".kind")].find((b) => b.textContent?.startsWith(label));
const press = (b: HTMLElement | undefined) => act(async () => { b?.click(); });
const type = (at: number, v: string) => act(async () => { const i = document.querySelectorAll<HTMLInputElement>(".mini-sheet input")[at]; i.value = v; i.dispatchEvent(new Event("input", { bubbles: true })); });

it("reads an address as people type one, and nothing else", () => {
  expect(siteAddress("github.com/mini")).toBe("https://github.com/mini");
  expect(siteAddress(" http://shop.example ")).toBe("http://shop.example/");
  for (const bad of ["", "github", "two words.com", "javascript:alert(1)", "file:///etc/hosts", "mini://settings", "localhost:3000", "127.0.0.1", "https://me:pw@shop.example", "10.0.0.2/x"]) expect(siteAddress(bad), bad).toBeNull();
  expect(siteIn("a card for github.com/mini, with the checks")).toBe("github.com/mini");
  expect(siteIn("the score e.g. now")).toBe("");
});
it("hands over the page and the words, on one short line", () => {
  expect(liveCardTarget("https://shop.example/", " order\n status ")).toEqual({ app: "dev.mini.browser", view: "main", params: { url: "https://shop.example/", liveCard: "order status" } });
  expect(liveCardTarget("https://shop.example/", "x".repeat(900)).params.liveCard).toHaveLength(MAX_WANT);
  expect(liveCardWord({ name: "labs.sitecards", args: { on: true } })).toBe(true);
  expect(liveCardWord({ name: "labs.sitecards", args: {} })).toBe(false);
  expect(liveCardWord({ name: "other", args: { on: true } })).toBeNull();
});
it("is offered while the lab is on, and opens the Browser with what was typed", async () => {
  let tell: (on: boolean) => void = () => {};
  const openView = vi.fn();
  root = document.createElement("div"); document.body.append(root);
  const host: Host = { store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {}, openView, onLiveCards: (f) => { tell = f; return () => {}; } };
  await act(async () => { render(h(App, { initial: draftOf("focus"), host }), root as HTMLElement); });
  await vi.waitFor(() => expect(button("New…")).toBeDefined());
  await press(button("New…"));
  expect(kind("Theme")).toBeDefined();
  expect(kind("Live card")).toBeUndefined();
  await act(async () => tell(true));
  await press(kind("Live card"));
  await press(button("Open the page"));
  expect(document.body.textContent).toContain("Say which website.");
  await type(0, "The score on scores.example");
  await press(button("Open the page"));
  expect(openView).toHaveBeenCalledWith({ app: "dev.mini.browser", view: "main", params: { url: "https://scores.example/", liveCard: "The score on scores.example" } });
  expect(document.body.textContent).not.toContain("What are you making?");
});
