// @vitest-environment happy-dom
// History on the working screen: opened from the version in the header, walked with the arrows, one version named and one restored
// with an Undo, and nothing restored while a change runs (docs/design/builder-versions.md).
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppHeader } from "../src/core/app/format";
import { commit, withApp } from "../src/core/app/history";
import { draftOf } from "../src/core/blueprints";
import { Store } from "../src/core/persist";
import type { Draft } from "../src/core/types";
import { App, type Host } from "../src/ui/App";
import { VersionHistory } from "../src/ui/VersionHistory";

const header: AppHeader = { name: "Tally", description: "Count things.", icon: "check", permissions: [] };
const page = (label: string) => `<!doctype html><html lang="en"><head><title>Tally</title></head><body><main><h1>${label}</h1></main></body></html>`;
async function three(): Promise<Draft> {
  let app = await commit(undefined, { html: page("One"), header, ask: "A tally", status: "done", at: 1 });
  app = await commit(app, { html: page("Two"), ask: "Call it two", status: "done", at: 2 });
  app = await commit(app, { html: page("Three"), ask: "Call it three", status: "done", at: 3 });
  return { ...withApp(draftOf("focus"), app), name: "Tally", surfaces: ["main"] };
}
const host = (): Host => ({
  store: new Store(null), fs: null, fsState: Promise.resolve("standalone"), theme: () => "light", onTheme: () => {}, setTitle: () => {},
  model: { complete: async function* () { yield { type: "done" as const }; }, catalog: async () => ({ access: "ready" as const, model: "Qwen" }) },
  smoke: async () => ({ run: { fixture: "Smoke run", passed: true, steps: [] }, problems: [], sample: {} }),
});

let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.appendChild(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });
const wait = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });
async function until(what: string, check: () => unknown) {
  for (let i = 0; i < 80; i += 1) { if (check()) return; await wait(); }
  throw new Error(`Timed out waiting for ${what}`);
}
const dialog = () => document.querySelector<HTMLElement>(".bd-vh");
const button = (label: string, within: ParentNode = document) => [...within.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent?.trim()) === label);
const press = (label: string, within?: ParentNode) => act(async () => { button(label, within)?.click(); });
const rows = () => [...document.querySelectorAll<HTMLElement>("[data-version]")];
const picked = () => rows().find((r) => r.getAttribute("aria-selected") === "true");
const key = (k: string, el: Element = picked()!) => act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })); });
const version = () => root.querySelector(".bd-work-version")?.textContent;

it("opens from the header, walks, names and restores with an Undo", async () => {
  const initial = await three();
  await act(async () => { render(h(App, { initial, host: host() }), root); });
  await until("the header", () => version() === "Version 3");
  await press("Version 3");
  await until("History", dialog);
  expect(rows().map((r) => r.querySelector(".bd-vh-title")?.textContent)).toEqual(["Call it three", "Call it two", "A tally"]);
  expect(button("Restore this version", dialog()!)).toBeUndefined();
  await key("ArrowDown");
  expect(picked()?.getAttribute("aria-label")).toContain("Call it two, Version 2");

  await press("Name this version", dialog()!);
  const field = dialog()!.querySelector<HTMLInputElement>(".bd-vh-naming input")!;
  await act(async () => { field.value = "The good one"; field.dispatchEvent(new Event("input", { bubbles: true })); });
  await press("Save name", dialog()!);
  await until("the name", () => picked()?.textContent?.includes("The good one"));
  await press("Undo", dialog()!);
  expect(picked()?.textContent).not.toContain("The good one");

  await press("Restore this version", dialog()!);
  await until("the restored version", () => version() === "Version 4");
  expect(dialog()).toBeNull();
  const notice = document.querySelector<HTMLElement>('[aria-label="Restored version"]')!;
  expect(notice.textContent).toContain("Version 2 is on screen again");
  await press("Undo", notice);
  await until("the version from before", () => version() === "Version 3");
});

it("compares two, and says why nothing can be restored while a change runs", async () => {
  const draft = await three(), onRestore = vi.fn(async () => {}), onClose = vi.fn();
  await act(async () => { render(h(VersionHistory, { draft, theme: "light", busy: true, onRestore, onName: vi.fn(), onClose }), root); });
  await key("End");
  expect(button("Restore this version")?.disabled).toBe(true);
  expect(dialog()?.textContent).toContain("Builder is making a change. You can restore a version when it is done.");
  await press("Compare");
  expect(dialog()?.querySelectorAll("figure iframe")).toHaveLength(2);
  expect(dialog()?.querySelector(".bd-vh-changes")?.textContent).toContain('Added the heading "Three"');
  for (const f of dialog()!.querySelectorAll("iframe")) expect(f.getAttribute("sandbox")).not.toContain("allow-same-origin");
  await key("Escape");
  expect(onClose).toHaveBeenCalled();
  expect(onRestore).not.toHaveBeenCalled();
});
