// @vitest-environment happy-dom
// First visit: the four kinds are start cards, and the form shows only its title (no second kind choice). One press starts
// a session of that kind with the title typed above, else a plain one, through the same path as the form (one start at a
// time, the same notice, the same open), and the cards leave once a session exists, when the form's kind choice returns.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { defaultTitle, KIND_LABEL, KINDS, type Kind, type SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

let root: HTMLDivElement;
beforeEach(() => { localStorage.clear(); root = document.body.appendChild(document.createElement("div")); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

const DAY = Date.UTC(2026, 11, 16, 12);

function show(update: (...a: unknown[]) => Promise<void>, opts: { readOnly?: boolean; entries?: unknown[] } = {}) {
  const onOpen = vi.fn();
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update, remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  const state = { entries: opts.entries ?? [], peers: [], status: "ready", readOnly: !!opts.readOnly } as unknown as CollabRoomState<SessionInfo, unknown>;
  return act(() => render(<Home room={room} state={state} error={null} now={DAY} onOpen={onOpen} />, root)).then(() => onOpen);
}

const card = (k: Kind) => root.querySelector<HTMLButtonElement>(`button.kind-start[data-kind="${k}"]`) as HTMLButtonElement;

it("names a one-click session by its kind and short date", () => {
  expect(defaultTitle("brainstorm", DAY, "en-US")).toBe("Brainstorm · Dec 16");
  expect(defaultTitle("build", DAY, "en-US")).toBe("Build session · Dec 16");
  expect(defaultTitle("meeting", DAY)).toMatch(/^Meeting · \S/);
});

it("starts one session of the chosen kind through the form's path and opens it", async () => {
  const update = vi.fn(async () => {});
  const onOpen = await show(update);
  const cards = KINDS.map(card);
  expect(cards.every((c) => c && c.type === "button" && !c.disabled)).toBe(true);
  expect(card("review").getAttribute("aria-label")).toBe(`Start ${KIND_LABEL.review}`);
  // Still one primary action: the form's.
  expect([...root.querySelectorAll("button")].filter((b) => /primary/.test(b.className)).map((b) => b.textContent?.trim())).toEqual(["Open session"]);
  await act(async () => { card("review").click(); });
  expect(update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ kind: "review", title: defaultTitle("review", Date.now()) }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "review", title: defaultTitle("review", Date.now()) }));
});

it("starts only once on a double press, and the cards wait while it starts", async () => {
  let finish!: () => void;
  const update = vi.fn(() => new Promise<void>((r) => { finish = r; }));
  const onOpen = await show(update);
  await act(() => { card("brainstorm").click(); card("brainstorm").click(); card("meeting").click(); });
  expect(update).toHaveBeenCalledTimes(1);
  expect(KINDS.every((k) => card(k).disabled)).toBe(true);
  await act(async () => { finish(); });
  expect(onOpen).toHaveBeenCalledTimes(1);
});

it("says it could not start when the start fails, as the form does", async () => {
  const update = vi.fn(async () => { throw new Error("Fixture declined to start"); });
  const onOpen = await show(update);
  await act(async () => { card("meeting").click(); });
  expect(root.querySelector('[role="alert"]')?.textContent).toBe("Could not start. Try again.");
  expect(onOpen).not.toHaveBeenCalled();
  expect(card("meeting").disabled).toBe(false);
});

it("hides the cards for a role that cannot start a session, and once any session exists", async () => {
  await show(vi.fn(async () => {}), { readOnly: true });
  expect(root.querySelector("button.kind-start")).toBeNull();
  const entry = { id: "s1", value: { title: "Planning", kind: "meeting", by: { id: "me", name: "Me" }, at: DAY } };
  await show(vi.fn(async () => {}), { entries: [entry] });
  expect(root.textContent).toContain("Planning");
  expect(root.querySelector("button.kind-start")).toBeNull();
});

it("is the one kind choice on an empty list, and uses the title typed above", async () => {
  const update = vi.fn(async () => {});
  const onOpen = await show(update);
  expect(root.querySelector('[role="radiogroup"]')).toBeNull();
  const title = root.querySelector("form.new input") as HTMLInputElement;
  await act(() => { title.value = "Launch plan"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { card("meeting").click(); });
  expect(update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ kind: "meeting", title: "Launch plan" }));
  expect(onOpen).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "meeting", title: "Launch plan" }), "form");
  // Once a session is listed, the form chooses the kind again.
  const entry = { id: "s1", value: { title: "Planning", kind: "meeting", by: { id: "me", name: "Me" }, at: DAY } };
  await show(vi.fn(async () => {}), { entries: [entry] });
  expect(root.querySelector('form.new [role="radiogroup"][aria-label="Kind of session"]')).not.toBeNull();
});
