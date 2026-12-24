// @vitest-environment happy-dom
// Capital from the keyboard alone: focus goes on to what comes next when a row, a form or a section goes, and back to the
// opener when a dialog closes.
import { render } from "preact";
import { act } from "preact/test-utils";
import { applyMotion } from "@mini/kit";
import { afterEach, expect, it, vi } from "vitest";

const today = vi.hoisted(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; });
const db = vi.hoisted(() => ({ hours: [] as Record<string, unknown>[], backlog: [] as Record<string, unknown>[], tasks: [] as Record<string, unknown>[] }));
vi.mock("@mini/sdk", async (orig) => ({ ...(await orig<typeof import("@mini/sdk")>()), mini: {
  context: { workspace: "local:one" }, settings: {}, on: () => () => {}, ui: { setTitle() {}, openView() {} }, activeInterval: () => () => {},
  call: async (name: string, input: { id?: string }) => {
    if (name === "capital.backlog.complete.v1") db.backlog = db.backlog.filter((b) => b.id !== input.id);
    if (name === "capital.hour.close.v1") db.hours = db.hours.map((h) => (h.id === input.id ? { ...h, status: "completed" } : h));
    return name === "capital.hour.list.v1" ? { hours: db.hours } : name === "capital.backlog.list.v1" ? { backlog: db.backlog } : name === "capital.task.list.v1" ? { tasks: db.tasks } : {};
  },
} }));
import { App } from "../src/App";

const host = document.body.appendChild(document.createElement("div"));
// Outside `act`, which holds back drawing: here a draw comes before the next frame, as it does in the app.
const settle = () => new Promise((r) => setTimeout(r, 60));
const button = (text: string, from: ParentNode = document) => { const b = [...from.querySelectorAll<HTMLElement>("button")].find((x) => (x.getAttribute("aria-label") ?? x.textContent ?? "").startsWith(text)); if (!b) throw new Error(`Missing ${text}`); return b; };
const press = async (b: HTMLElement) => { act(() => b.focus()); await act(async () => b.click()); await settle(); };
const open = async (tab: string) => { await act(async () => render(<App />, host)); await settle(); await press(button(tab)); };
const item = (id: string) => ({ id, title: id, minutes: 30, energy: "Low", category: "Building", status: "open", createdAt: new Date().toISOString() });
const hour = (id: string, startTime: string) => ({ id, intention: id, date: today, startTime, status: "planned", category: "Building" });

afterEach(() => { render(null, host); db.hours = []; db.backlog = []; db.tasks = []; });

it("goes to the row that took its place when a backlog item is marked complete, then to the form", async () => {
  db.backlog = [item("one"), item("two")];
  await open("Backlog");
  const first = host.querySelector("article strong")?.textContent ?? "";
  const other = first === "one" ? "two" : "one";
  await press(button(`More for ${first}`));
  await press(button("Mark complete"));
  expect(host.querySelectorAll("article")).toHaveLength(1);
  expect(document.activeElement?.closest("article")?.textContent).toContain(other);
  await press(button(`More for ${other}`));
  await press(button("Mark complete"));
  expect(document.activeElement).toBe(host.querySelector("form input"));
});

it("never goes to the picture of the row that is fading out", async () => {
  const proto = HTMLElement.prototype as unknown as { animate?: unknown };
  proto.animate = () => ({ cancel() {} });
  const box = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ left: 0, top: 10, right: 100, bottom: 50, width: 100, height: 40, x: 0, y: 10, toJSON: () => ({}) } as DOMRect);
  applyMotion("full");
  try {
    db.backlog = [item("one"), item("two")];
    await open("Backlog");
    const last = [...host.querySelectorAll("article strong")].at(-1)?.textContent ?? "";
    await press(button(`More for ${last}`));
    await press(button("Mark complete"));
    expect(host.querySelector("article[inert]")).not.toBeNull();
    expect(document.activeElement?.closest("article")?.textContent).toContain(last === "one" ? "two" : "one");
  } finally { applyMotion("system"); box.mockRestore(); delete proto.animate; }
});

it("goes to the intention when an item is planned, and to the next hour to close after a close-out", async () => {
  db.backlog = [item("one")];
  await open("Backlog");
  await press(button("Plan this hour"));
  expect(document.activeElement?.id).toBe("intention");
  db.hours = [hour("early", "09:00"), hour("late", "10:00")];
  render(null, host);
  await open("Today");
  for (const next of ["row", "form"]) {
    await press(button("Close out"));
    expect(document.activeElement?.id).toBe("close-activity");
    const save = button("Save close-out");
    act(() => save.focus());
    await act(async () => { save.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await settle();
    if (next === "row") expect(document.activeElement?.textContent).toBe("Close out");
    else expect(document.activeElement?.id).toBe("intention");
  }
});

it("goes to the search when Show all brings the agent queue back", async () => {
  db.tasks = [{ id: "t", title: "Task", status: "queued" }];
  await open("Agent queue");
  const search = host.querySelector<HTMLInputElement>('input[type="search"]');
  if (!search) throw new Error("Missing search");
  await act(async () => { search.value = "zzz"; search.dispatchEvent(new Event("input", { bubbles: true })); });
  await press(button("Show all"));
  expect(document.activeElement).toBe(search);
});

it("closes the share dialog and the shortcuts sheet before giving focus back to where it was", async () => {
  // As in a browser: while a modal dialog is open, nothing outside it takes focus.
  const focus = HTMLElement.prototype.focus;
  const inert = vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement) {
    const modal = document.querySelector("dialog[open]");
    if (!modal || modal.contains(this)) focus.call(this);
  });
  try {
    db.backlog = [item("one")];
    await open("Backlog");
    await press(button("More for one"));
    await press(button("Share to Board…"));
    await press(button("Cancel", document.querySelector("dialog") ?? document));
    expect(document.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(button("More for one"));
    await act(async () => { document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "?", shiftKey: true, bubbles: true, cancelable: true })); });
    await settle();
    await press(button("Done"));
    expect(document.activeElement).toBe(button("More for one"));
  } finally { inert.mockRestore(); }
});
