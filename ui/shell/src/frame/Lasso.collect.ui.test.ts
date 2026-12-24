// @vitest-environment happy-dom
// "Add to “Laptops”" on the selection card: named after the note Notes says, above "Save to Notes", and one press hands the passage over.
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { collectedWords } from "../state/collected";
import { askCollecting, collectingNote, runCollect } from "../state/collecting";
import { closeLasso, lassoSelection, openLassoWith, type LassoSelection } from "../state/lasso";
import { apps } from "../state/store";
import { Lasso } from "./Lasso";

const sel: LassoSelection = { app: "dev.mini.reader", appName: "Reader", kind: "text", text: "Memory is soldered.", rect: { x: 0, y: 0, w: 10, h: 10 }, item: "r" };
const note = { id: "n_1", title: "Laptops" };
let root: HTMLElement;
beforeEach(() => { root = document.createElement("div"); document.body.append(root); });
afterEach(() => { act(() => render(null, root)); root.remove(); closeLasso(); collectingNote.value = null; apps.value = []; });
const rows = () => [...document.querySelectorAll<HTMLElement>('.ls [role="option"]')].map((r) => r.textContent?.trim());

it("stands right above Save to Notes, only while a note is collected in, and never on words of Notes itself", () => {
  act(() => openLassoWith(sel)); act(() => render(h(Lasso, {}), root));
  expect(rows().filter((r) => r?.startsWith("Add to"))).toEqual([]);
  act(() => { collectingNote.value = note; });
  expect(rows()[rows().indexOf("Save to Notes") - 1]).toBe("Add to “Laptops”");
  act(() => openLassoWith({ ...sel, app: "dev.mini.notes" }));
  expect(rows()).not.toContain("Add to “Laptops”");
});

it("asks Notes only when it can answer, and reads an id and a title", async () => {
  const invoke = vi.fn(async () => ({ status: "ok" as const, output: { note: { ...note, text: "secret" } } }));
  await askCollecting(invoke as never);
  expect(invoke).not.toHaveBeenCalled();
  apps.value = [{ id: "dev.mini.notes", enabled: true, manifest: { id: "dev.mini.notes", name: "Notes", actions: [{ id: "notes.collecting.v1" }] } }] as never;
  await askCollecting(invoke as never);
  expect(collectingNote.value).toEqual(note);
  await askCollecting((async () => ({ status: "denied", error: { message: "no" } })) as never);
  expect(collectingNote.value).toBeNull();
});

it("hands over the words alone with the PDF's page, names the note, and closes the card", async () => {
  const send = vi.fn(async (_s: LassoSelection, _d: Record<string, unknown>) => ({ ok: true })), toast = vi.fn();
  const words = async () => ({ text: "> Memory is soldered.\n\n[Manual, p. 12]", plain: "Memory is soldered.", source: { kind: "document" as const, path: "t14.pdf", page: 12, title: "Manual" } });
  openLassoWith(sel);
  await runCollect(note, { words, send, toast });
  expect(send.mock.calls[0]?.[1]).toEqual({ text: "Memory is soldered.", title: "Manual", sourceTitle: "Manual", app: "Reader", path: "t14.pdf", page: 12, note: "n_1" });
  expect(lassoSelection.value).toBeNull();
  openLassoWith({ ...sel, item: undefined, url: "https://a.example/", title: "A page" });
  await runCollect(note, { words, send, toast });
  expect(send.mock.calls[1]?.[1]).toEqual({ text: "Memory is soldered.", title: "A page", sourceTitle: "A page", url: "https://a.example/", app: "Reader", note: "n_1" });
  expect(toast).not.toHaveBeenCalled();
});

it("says which note it went to, or that it was there", () => {
  expect(collectedWords({ title: "Laptops", added: true })).toBe("Added to “Laptops”.");
  expect(collectedWords({ title: "Laptops", added: false })).toBe("Already in “Laptops”.");
  expect(collectedWords({ title: "Laptops" })).toBeNull();
});
