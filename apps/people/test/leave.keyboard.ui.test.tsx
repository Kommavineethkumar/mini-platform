// @vitest-environment happy-dom
// Escape in the picker of "Connected" closes it at once, as it does any small popover. What was typed there comes back with it.
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import worker from "../src/worker";
import { contact, fakeHost } from "./fake-ctx";
import { field, flush, key, mount, press, reset, root, says, store, type } from "./uiHarness";

const id = (n: number) => `c_${String(n).padStart(16, "0")}`;
const OWN = "Or in your own words", SEARCH = "Search people, or type a name";
const start = async () => { root.querySelector<HTMLElement>('main [aria-haspopup="menu"][aria-label="More"]')?.click(); await flush(); await press("Connect someone…"); };
const form = () => document.querySelector(".pp-linked-form");

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 24, 10) });
  const host = fakeHost(worker);
  ["Asha Rao", "Dev Rao"].forEach((name, i) => { host.store.set(`p/${id(i + 1)}`, contact(id(i + 1), name)); });
  store.worker = (action, input) => host.run(action as never, input as never);
  await mount(App, [], { left: { person: id(1), top: 0 } });
});
afterEach(async () => { await reset(); vi.useRealTimers(); });

it("brings back own words that Escape closed on, and saves them", async () => {
  await start();
  await type(SEARCH, "dev");
  await key("Enter", {}, field(SEARCH));
  await type(OWN, "friend of the family");
  await key("Escape", {}, field(OWN));
  expect(form()).toBeNull();
  await start();
  expect(says()).toContain("What is Dev Rao to Asha Rao?");
  expect(field(OWN).value).toBe("friend of the family");
  await key("Enter", {}, field(OWN));
  expect([...root.querySelectorAll(".pp-linked .mini-chip-t")].map((c) => c.textContent)).toEqual(["Dev Rao, friend of the family"]);
  // Saved is not left behind: the next one starts at the search.
  await press("Connect someone else");
  expect(field(SEARCH).value).toBe("");
});

it("starts at the search again when nothing was typed, or the words were taken out", async () => {
  await start();
  await type(SEARCH, "dev");
  await key("Enter", {}, field(SEARCH));
  await key("Escape");
  await start();
  await type(SEARCH, "dev");
  await key("Enter", {}, field(SEARCH));
  await type(OWN, "aunt");
  await type(OWN, "");
  await key("Escape", {}, field(OWN));
  await start();
  expect(field(SEARCH)).toBeTruthy();
});
