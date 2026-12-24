// @vitest-environment happy-dom
// An app that is already here opens from its own card in Library › Apps; one that is not still says Install.
import { afterEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import type { ShellApp } from "../../api/client";
import * as launcher from "../../state/launcher";
import { CatalogGrid } from "../library";
import type { RichEntry } from "../library/logic";

const entry = (name: string, installed: boolean): RichEntry => ({
  packageId: `dev.test.${name.toLowerCase()}`, version: "1.0.0", name, publisher: "Test", description: `${name} does one thing`, category: "productivity",
  scopeKind: "public", availability: "available", installed, updateAvailable: false, source: "local",
} as RichEntry);
const app = (name: string, o: object = {}): ShellApp => ({
  id: `dev.test.${name.toLowerCase()}`, enabled: true, source: "local", manifest: { name, views: [{ id: "main" }] }, ...o,
} as unknown as ShellApp);

const root = document.body.appendChild(document.createElement("div"));
afterEach(() => { act(() => render(null, root)); vi.restoreAllMocks(); });
const labels = () => [...root.querySelectorAll(".lib-top button:not(.lib-open)")].map((b) => b.getAttribute("aria-label") ?? b.textContent);
const show = (apps: ShellApp[]) => act(() => render(h(CatalogGrid, {
  entries: [entry("Notes", true), entry("Timer", false)], apps, tree: undefined, engines: undefined, selected: undefined,
  onOpen: vi.fn(), onGet: vi.fn(), onUpdate: vi.fn(),
} as never), root));

it("opens an installed app from its card, and offers Install for the rest", () => {
  const opened = vi.spyOn(launcher, "openApp").mockImplementation(() => {});
  const notes = app("Notes");
  show([notes]);
  expect(labels()).toEqual(["Open Notes", "Install Timer"]);
  act(() => { root.querySelector<HTMLButtonElement>('button[aria-label="Open Notes"]')?.click(); });
  expect(opened).toHaveBeenCalledWith(notes);
});

it("just says Installed when there is nothing to open: no screen, or switched off", () => {
  for (const o of [{ enabled: false }, { manifest: { name: "Notes", views: [] } }]) {
    show([app("Notes", o)]);
    expect(labels()).toEqual(["Install Timer"]);
    expect(root.textContent).toContain("Installed");
  }
});
