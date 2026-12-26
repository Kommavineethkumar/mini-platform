// @vitest-environment happy-dom
// In one column the list is away while something else is open: Escape brings it back with the keyboard on what opened it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("../src/ui/TogetherSection", () => ({ TogetherSection: () => null }));
vi.mock("@mini/sdk", async () => ({ mini: (await import("./uiHarness")).mini }));
import { App } from "../src/ui/App";
import { flush, key, mount, person, press, reset, root } from "./uiHarness";

const here = () => (document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? "").trim();
beforeEach(async () => { await mount(App, [person("Asha Rao"), person("Dev Rao")], { slot: "sidebar-panel" }); });
afterEach(async () => { await reset(); });

it.each<[opener: string, back: string, row?: string]>([["Add someone", "Add someone"], ["More", "More", "Find cards to complete…"]])("comes back to “%s”", async (opener, back, row) => {
  [...root.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === opener)?.focus();
  await press(opener);
  if (row) { document.querySelector<HTMLElement>("[role=menu] [role=menuitem]:last-child")?.focus(); await press(row); }
  expect(root.querySelector(".pp-side")).toBeNull();
  await key("Escape");
  await flush();
  expect(here()).toBe(back);
});
