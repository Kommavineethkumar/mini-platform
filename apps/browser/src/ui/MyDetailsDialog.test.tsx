// @vitest-environment happy-dom
// "Fill in with my details", the dialog: the first use, the list with its ticks, what is refused, Undo, and deleting the details.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";

const m = vi.hoisted(() => ({ loadDetails: vi.fn(), readForm: vi.fn(), fillRows: vi.fn(), saveDetails: vi.fn(), undoFill: vi.fn(), lastFillOn: vi.fn(), current: { value: true }, pressed: (_: { name: string; args: unknown }) => {} }));
vi.mock("../myDetails", () => ({ ...m, preferSet: () => {}, preferredSet: (d: { sets: unknown[] }) => d.sets[0] }));
vi.mock("../integrations", async () => { const { signal } = await import("@preact/signals"); m.current = signal(true); return { capturePageActionSource: () => ({}), isCurrentPageActionSource: () => m.current.value }; });
vi.mock("../mini", async () => { const { signal } = await import("@preact/signals"); const toasts = signal<unknown[]>([]); return { toasts, mini: { on: (_: string, fn: unknown) => { m.pressed = fn as typeof m.pressed; return () => {}; }, ui: { toast: (text: string, action?: string) => { toasts.value = [...toasts.value, { text, action }]; } } } }; });
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../state", async () => { const { signal } = await import("@preact/signals"); return { activeTab: signal({ id: "t" }), uid: () => `set_${Math.random()}` }; });

import * as faked from "../mini";
import { MyDetailsDialog } from "./MyDetailsDialog";
import { newSet, type DetailSet } from "../core/formDetails";
import { detailsDialog } from "../detailsDialog";
import { activeTab } from "../state";

const toasts = (faked as unknown as { toasts: { value: Toast[] } }).toasts;
const undoToast = () => m.pressed({ name: "toast.action", args: { action: toasts.value.at(-1)?.action } });
type Toast = { text: string; action?: string };
const ann: DetailSet = { ...newSet("a", "Home"), given: "Ann", family: "Lee", email: "ann@example.com", city: "Leeds" };
const work: DetailSet = { ...newSet("w", "Work"), given: "Ann", email: "ann@work.example" };
const f = (label: string, over: object = {}) => ({ key: label, tag: "input", type: "text", autocomplete: "", name: "", id: "", label, placeholder: "", max: 0, filled: false, seen: true, off: false, form: 0, options: [], preset: -1, ...over });
const ready = (...fields: unknown[]) => ({ state: "ready", source: { tabId: "t", url: "https://shop.example/pay" }, form: { url: "https://shop.example/pay", lang: "en", at: -1, fields } });
let root: HTMLElement;
const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });
const show = async (tabId: string | null = "t") => { await act(async () => { detailsDialog.value = { tabId }; render(<MyDetailsDialog />, root); }); await flush(); };
const button = (text: string) => [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === text || b.getAttribute("aria-label") === text);
const press = async (text: string) => { const b = button(text); if (!b) throw new Error(`no button ${text}`); await act(async () => { b.click(); }); await flush(); };
const box = (label: string) => [...document.querySelectorAll("label")].find((l) => l.textContent?.startsWith(label))?.querySelector("input") as HTMLInputElement;
const type = async (label: string, text: string) => {
  const l = [...document.querySelectorAll("label")].find((x) => x.textContent === label);
  const input = document.getElementById(l?.getAttribute("for") ?? "") as HTMLInputElement;
  await act(async () => { input.value = text; input.dispatchEvent(new Event("input", { bubbles: true })); });
};
const front = (id: string) => { (activeTab as unknown as { value: { id: string } }).value = { id }; };
const said = () => document.body.textContent ?? "";

beforeEach(() => {
  vi.clearAllMocks(); toasts.value = []; m.current.value = true; front("t");
  m.loadDetails.mockResolvedValue({ v: 1, sets: [ann] });
  m.readForm.mockResolvedValue(ready(f("Email"), f("City"), f("Company")));
  m.saveDetails.mockImplementation(async (sets: DetailSet[]) => ({ v: 1, sets }));
  m.fillRows.mockResolvedValue({ state: "filled", count: 1, missed: 0, held: false, fill: { items: [{}] } });
  m.undoFill.mockResolvedValue({ state: "emptied", emptied: 1, left: 0 });
  m.lastFillOn.mockReturnValue(null);
  root = document.createElement("div"); document.body.appendChild(root);
});
afterEach(() => { render(null, root); root.remove(); detailsDialog.value = null; document.body.innerHTML = ""; });

it("lists each field with what goes in, fills the ones left ticked, and offers one Undo", async () => {
  await show();
  expect(box("Email").closest("label")?.textContent).toBe("Emailann@example.com");
  expect(said()).toContain("Not in your details, or not offered by the page: Company.");
  expect(said()).toContain("On shop.example, which can read what you fill in here. Mini doesn't send the form for you.");
  expect(m.fillRows).not.toHaveBeenCalled();
  await act(async () => { box("City").click(); });
  await press("Fill in 1 field");
  expect(m.fillRows.mock.calls[0]?.[1].map((r: { label: string }) => r.label)).toEqual(["Email"]);
  expect(detailsDialog.value).toBeNull();
  await vi.waitFor(() => expect(toasts.value).toHaveLength(1));
  const t = toasts.value[0] as Toast;
  expect(t.text).toBe("Filled in 1 field. Mini didn't send the form.");
  expect(t.action).toBe("Undo filling in");
  undoToast();
  await flush();
  expect(m.undoFill).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(toasts.value).toHaveLength(2));
  expect((toasts.value[1]).text).toBe("Emptied 1 field.");
});

it("opens on the details the first time, saves them, and goes on to the page", async () => {
  m.loadDetails.mockResolvedValue({ v: 1, sets: [] });
  await show();
  expect(said()).toContain("Save your details once, and Mini can put them into forms on web pages when you ask.");
  await press("Save details");
  expect(document.querySelector('[role="alert"]')?.textContent).toBe("Type at least one detail to save.");
  await type("Email", "ann");
  await press("Save details");
  expect(m.saveDetails).not.toHaveBeenCalled();
  expect(said()).toContain("Type an email address such as ann@example.com.");
  await type("Email", "ann@example.com");
  await press("Save details");
  expect(m.saveDetails.mock.calls[0]?.[0]).toHaveLength(1);
  expect(button("Fill in 1 field")).toBeTruthy();
});

it("says why a page without a secure connection is refused, before asking for any details", async () => {
  m.loadDetails.mockResolvedValue({ v: 1, sets: [] });
  m.readForm.mockResolvedValue({ state: "insecure" });
  await show();
  expect(said()).toContain("Mini doesn't fill in this page");
  expect(said()).toContain("Its connection is not secure");
  expect([...document.querySelectorAll("button")].some((b) => /^Fill in/.test(b.textContent ?? ""))).toBe(false);
});

it("names what it never fills in and says when a page hides fields", async () => {
  m.readForm.mockResolvedValue(ready(f("Email"), f("Card number"), f("City", { seen: false }), f("Name", { filled: true })));
  await show();
  expect(said()).toContain("Mini never fills in: Card number.");
  expect(said()).toContain("One field on this page can't be seen. Mini leaves it empty.");
  expect(said()).toContain("Already filled in, so left as they are: Name.");
  expect(button("Fill in 1 field")).toBeTruthy();
});

it("lets the person choose which set, and shows a page's own markup as words", async () => {
  m.loadDetails.mockResolvedValue({ v: 1, sets: [ann, work] });
  m.readForm.mockResolvedValue(ready(f("Email"), f("<img src=x onerror=alert(1)> City")));
  await show();
  expect(document.querySelector("img")).toBeNull();
  await press("Work");
  expect(box("Email").closest("label")?.textContent).toBe("Emailann@work.example");
});

it("offers nothing from a page that has moved on, and closes when another tab comes to the front", async () => {
  await show();
  await act(async () => { m.current.value = false; });
  await flush();
  expect(said()).toContain("This page has changed");
  expect(button("Fill in 2 fields")).toBeUndefined();
  await act(async () => { front("other"); });
  await flush();
  expect(detailsDialog.value).toBeNull();
});

it("says so when nothing could be filled in, and looks again", async () => {
  m.fillRows.mockResolvedValue({ state: "changed" });
  await show();
  await press("Fill in 2 fields");
  expect(detailsDialog.value).not.toBeNull();
  expect(m.readForm).toHaveBeenCalledTimes(2);
  expect(toasts.value).toEqual([]);
});

it("offers to empty what it filled in on this page before", async () => {
  m.lastFillOn.mockReturnValue({ items: [{}, {}] });
  m.readForm.mockResolvedValue(ready(f("Email", { filled: true }), f("City", { filled: true })));
  await show();
  expect(said()).toContain("Mini filled in 2 fields here.");
  await press("Empty them");
  expect(m.undoFill).toHaveBeenCalledTimes(1);
});

it("deletes the details in one press, with a way back", async () => {
  await show(null);
  expect(m.readForm).not.toHaveBeenCalled();
  expect(said()).toContain("Not synced.");
  await press("Delete my details");
  expect(m.saveDetails.mock.calls[0]?.[0]).toEqual([]);
  expect(detailsDialog.value).toBeNull();
  undoToast();
  await flush();
  expect(m.saveDetails.mock.calls[1]?.[0]).toEqual([ann]);
});

it("adds a second set and names both", async () => {
  await show(null);
  await press("Add another set");
  expect(button("Work")?.getAttribute("aria-checked")).toBe("true");
  await type("Email", "ann@work.example");
  await press("Save details");
  expect(m.saveDetails.mock.calls[0]?.[0].map((s: DetailSet) => [s.label, s.email])).toEqual([["Home", "ann@example.com"], ["Work", "ann@work.example"]]);
});

it("does not throw away typed changes without asking", async () => {
  await show(null);
  await type("City", "York");
  await press("Close");
  expect(said()).toContain("Your changes are not saved.");
  await press("Keep editing");
  await press("Close");
  await press("Discard changes");
  expect(detailsDialog.value).toBeNull();
  expect(m.saveDetails).not.toHaveBeenCalled();
});
