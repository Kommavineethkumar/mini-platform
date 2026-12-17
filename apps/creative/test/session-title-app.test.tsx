// @vitest-environment happy-dom
// From the list to a session and back: the session slides in, a rename is written to the session's row in the list
// against the title it started from, and the new title shows at once on the session screen.
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import { App } from "../src/App";
import { requireFixture } from "./requireFixture";

const fx = vi.hoisted(() => ({ rooms: new Map<string, unknown>() }));
vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: {
  collab: {
    scope: () => ({ kind: "personal", key: "k", label: { workspace: "k" } }),
    onScope: () => () => {},
    room: async (name: string) => fx.rooms.get(name) ?? fx.rooms.get("*"),
  },
  onViewParams: () => () => {},
  activeInterval: () => () => {},
  settings: {}, on: () => () => {},
  ui: { setTitle: () => {} },
} }));

const by = { id: "me", name: "Rico" };
function fakeRoom(initial: { id: string; value: unknown }[]) {
  let entries = [...initial];
  const listeners = new Set<() => void>();
  const room = {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: by }, status: "live", readOnly: false,
    capabilities: { canArrange: true, canRead: true, canWrite: true },
    entries: () => [...entries], arrangement: () => ({}), presence: () => [], setPresence: vi.fn(), arrange: async () => {},
    subscribe: (type: string, fn: () => void) => { if (type === "change") listeners.add(fn); return () => listeners.delete(fn); },
    get: (id: string) => entries.find((e) => e.id === id), close: vi.fn(),
    patch: vi.fn(async (id: string, fields: object) => {
      entries = entries.map((e) => e.id === id ? { ...e, value: { ...(e.value as object), ...fields } } : e);
      for (const fn of listeners) fn();
    }),
    batch: vi.fn(async () => {}), update: vi.fn(async () => {}),
  };
  return room;
}

it("opens a session from the list with a slide, renames it in the list, and goes straight back", async () => {
  const listed = { title: "Offsite ideas", kind: "brainstorm", by, at: 1 };
  const sessions = fakeRoom([{ id: "x1", value: listed }]);
  fx.rooms.set("sessions", sessions);
  fx.rooms.set("*", fakeRoom([]));
  const root = document.body.appendChild(document.createElement("div"));
  try {
    await act(async () => { render(<App />, root); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const row = [...root.querySelectorAll<HTMLButtonElement>(".session-open")].find((b) => b.textContent?.includes("Offsite ideas"));
    await act(async () => { requireFixture(row, "Offsite ideas session row").click(); });
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const main = root.querySelector("main.session");
    expect(main?.classList.contains("slide-in")).toBe(true);

    await act(() => { requireFixture(root.querySelector<HTMLButtonElement>("header.bar .title-button"), "session title button").click(); });
    const input = requireFixture(root.querySelector<HTMLInputElement>("header.bar .title-input"), "title input");
    await act(() => { input.value = "Spring offsite"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(async () => { requireFixture(input.form, "title form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await act(async () => { await Promise.resolve(); });
    expect(sessions.patch).toHaveBeenCalledWith("x1", { title: "Spring offsite" }, { ...listed, title: "Offsite ideas" });
    expect(root.querySelector("header.bar .title-button")?.textContent).toBe("Spring offsite");

    // Back: the list is there in the same step, and the session screen is not.
    await act(() => { requireFixture(root.querySelector<HTMLButtonElement>("header.bar button[aria-label='All sessions']"), "All sessions button").click(); });
    expect(root.querySelector("main.session")).toBeNull();
    expect(root.textContent).toContain("Spring offsite");
    const ghost = document.body.querySelector(".slide-out");
    expect(ghost?.getAttribute("aria-hidden")).toBe("true");
    expect(root.contains(ghost)).toBe(false);
  } finally {
    await act(() => render(null, root));
    root.remove();
    for (const n of document.body.querySelectorAll(".slide-out")) n.remove();
  }
});
