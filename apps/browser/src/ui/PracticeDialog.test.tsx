import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { h, render } from "preact";
import { act } from "preact/test-utils";
import { signal } from "@preact/signals";
import { practicePage, type PracticePage } from "../core/practice";

const practiceCopy = signal<PracticePage | null>(null), practiceOn = signal(true);
const save = vi.hoisted(() => vi.fn(async (_title: string, _steps: unknown[]) => {}));
const toasts = vi.hoisted(() => ({ quiet: vi.fn(), error: vi.fn() }));
vi.mock("../practice", () => ({ practiceCopy, practiceOn, closePractice: () => { practiceCopy.value = null; }, savePractice: save }));
vi.mock("../tabActions", () => ({ useOcclusion: () => {} }));
vi.mock("../live", () => ({ quietToast: toasts.quiet }));
vi.mock("../mini", () => ({ mini: { ui: { toastError: toasts.error } } }));
const { PracticeDialog, tellPracticeOutcome } = await import("./PracticeDialog");

let root: HTMLDivElement;
const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
const button = (name: string) => [...dialog().querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name) as HTMLButtonElement;
const type = (label: string, value: string) => act(async () => {
  const input = [...dialog().querySelectorAll("label")].find((l) => l.textContent?.includes(label))?.querySelector("input") ?? dialog().querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`no field ${label}`);
  input.value = value; input.dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (name: string) => act(async () => { expect(button(name)).toBeTruthy(); button(name).click(); });

beforeEach(async () => {
  vi.clearAllMocks(); practiceOn.value = true;
  practiceCopy.value = practicePage({ url: "https://desk.example/new", title: "", nodes: [{ ref: "1", role: "textbox", name: "Subject" }, { ref: "2", role: "button", name: "Create ticket" }] });
  root = document.createElement("div"); document.body.appendChild(root);
  await act(async () => { render(h(PracticeDialog, {}), root); });
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

it("builds steps from what is used, shows how it would go, and saves on the press", async () => {
  expect(dialog().textContent).toContain("Nothing you do here reaches the site");
  expect(button("Save as recipe").disabled).toBe(true);
  await type("Subject", "Hello"); await press("Create ticket");
  expect(dialog().textContent).toContain("1. Fill in Subject with “Hello”");
  await type("What the page says then", "Ticket created");
  expect(dialog().querySelector('[role="status"]')?.textContent).toContain("“Ticket created”");
  await type("Name", "New ticket"); await press("Save as recipe");
  expect(save).toHaveBeenCalledWith("New ticket", [expect.objectContaining({ kind: "fill", ask: true }), expect.objectContaining({ kind: "press", ask: true })]);
  expect(toasts.quiet).toHaveBeenCalledWith("Saved “New ticket” in Recipes");
  expect(dialog()).toBeNull();
});

it("keeps the work when saving fails, and goes away with the lab", async () => {
  save.mockRejectedValueOnce(new Error("Recipes is off."));
  await press("Create ticket"); await type("Name", "N"); await press("Save as recipe");
  expect(dialog().textContent).toContain("Recipes is off.");
  expect(dialog().textContent).toContain("1. Press Create ticket");
  await act(async () => { practiceOn.value = false; });
  expect(dialog()).toBeNull();
});

it("says why a page could not be copied", () => {
  tellPracticeOutcome("unavailable"); tellPracticeOutcome("empty"); tellPracticeOutcome("open");
  expect(toasts.error).toHaveBeenCalledTimes(1); expect(toasts.quiet).toHaveBeenCalledTimes(1);
});
