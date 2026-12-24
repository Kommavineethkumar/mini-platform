// @vitest-environment happy-dom
// Name and icon for an app that Mini drew an icon for: the drawing is the first thing to pick, and a symbol or a colour takes its place.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { draftOf } from "../src/core/blueprints";
import type { Draft } from "../src/core/types";
import { NameIcon } from "../src/ui/NameIcon";

const drawn = { hue: 150, layers: [{ role: "back", shapes: '<rect x="8" y="14" width="40" height="40" rx="12" fill="deep"/>' }, { role: "body", shapes: '<rect x="16" y="8" width="42" height="42" rx="12" fill="lit"/>' }] };
const draft = { ...draftOf("focus"), name: "Pots", app: { html: "<h1>Pots</h1>", header: { name: "Pots", description: "", icon: "plant", permissions: [], drawn }, turns: [], snapshots: {}, head: 0 } } as unknown as Draft;
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("offers the drawing first, and keeps it when only the name changes", async () => {
  const onSave = vi.fn();
  await act(async () => { render(<NameIcon draft={draft} name="Pots" inMini={false} busy={false} onSave={onSave} onClose={() => {}} />, root); });
  const by = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) as HTMLButtonElement;
  expect(by("The icon Mini drew").getAttribute("aria-pressed")).toBe("true");
  expect(by("Plant").getAttribute("aria-pressed")).toBe("false");
  expect(by("Save").disabled).toBe(true);
  await act(async () => by("Plant").click());
  expect(by("The icon Mini drew").getAttribute("aria-pressed")).toBe("false");
  await act(async () => by("Save").click());
  expect(onSave).toHaveBeenLastCalledWith({ name: "Pots", icon: { glyph: "plant" } });
  await act(async () => by("The icon Mini drew").click());
  expect(by("Save").disabled).toBe(true);
  const box = document.querySelector("input") as HTMLInputElement;
  await act(async () => { box.value = "My pots"; box.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => by("Save").click());
  expect(onSave).toHaveBeenLastCalledWith({ name: "My pots" });
});
