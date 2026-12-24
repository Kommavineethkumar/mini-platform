// @vitest-environment happy-dom
// The list of sessions when it changes: a removed row fades where it was, Undo brings it back with the arrival, a row
// put back or come back to is brought into view, and the form is ready for the next session. Under reduced motion
// nothing moves.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import type { SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

type Row = { id: string; value: unknown };
const session = (id: string, title: string, at = 1_700_000_000_000): Row => ({
  id, value: { title, kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at } satisfies SessionInfo,
});

function fakeRoom(rows: Row[]) {
  const room = {
    scope: { kind: "personal", key: "k", label: { workspace: "k" }, self: { id: "me", name: "Rico" } },
    status: "live", readOnly: false,
    get: (id: string) => rows.find(e => e.id === id),
    update: vi.fn(async (id: string, value: unknown) => { rows.push({ id, value }); room.changed(); }),
    remove: vi.fn(async (id: string) => { const i = rows.findIndex(e => e.id === id); if (i >= 0) rows.splice(i, 1); room.changed(); }),
    changed: () => {},
  };
  return room;
}

let root: HTMLDivElement;
let rows: Row[];
let room: ReturnType<typeof fakeRoom>;
let scroll: ReturnType<typeof vi.fn>;
const onOpen = vi.fn();

function show(back?: string) {
  const state = { entries: [...rows], peers: [], status: "live", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  return act(() => render(<Home room={room as unknown as Room<SessionInfo>} state={state} error={null} now={Date.now()} onOpen={onOpen} back={back} />, root));
}
/** Something in a row's own menu: "Rename", "Remove from this list". */
const inRowMenu = async (title: string, item: string) => {
  await act(async () => { [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.getAttribute("aria-label") === `More for ${title}`)?.click(); });
  await act(async () => { [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.startsWith(item))?.click(); });
};
const named = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find(b => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);
const rowOf = (id: string) => root.querySelector<HTMLElement>(`.sessions [data-session="${id}"]`);
const ghosts = () => root.querySelectorAll<HTMLElement>(".session-row.leave");
const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

beforeEach(() => {
  document.documentElement.setAttribute("data-motion", "full");
  rows = [session("s1", "Planning", 1_700_000_002_000), session("s2", "Retro", 1_700_000_001_000), session("s3", "Review")];
  room = fakeRoom(rows);
  room.changed = () => { void show(); };
  root = document.body.appendChild(document.createElement("div"));
  scroll = vi.fn();
  HTMLElement.prototype.scrollIntoView = scroll as unknown as HTMLElement["scrollIntoView"];
  // happy-dom lays nothing out: give every element a box so a row has somewhere to fade.
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({ top: 10, left: 10, width: 300, height: 48, right: 310, bottom: 58, x: 10, y: 10, toJSON: () => ({}) } as DOMRect);
});
afterEach(async () => {
  vi.restoreAllMocks();
  onOpen.mockReset();
  await act(() => render(null, root));
  root.remove();
  document.documentElement.removeAttribute("data-motion");
});

it("fades a removed row out where it was, as a still picture that cannot be pressed or read out", async () => {
  await show();
  await inRowMenu("Planning", "Remove");
  expect(room.remove).toHaveBeenCalledWith("s1");
  expect(rowOf("s1")).toBeNull();
  const [ghost] = ghosts();
  expect(ghosts()).toHaveLength(1);
  expect(ghost.textContent).toContain("Planning");
  expect(ghost.getAttribute("aria-hidden")).toBe("true");
  expect(ghost.hasAttribute("inert")).toBe(true);
  expect(ghost.hasAttribute("data-session")).toBe(false);
  expect(ghost.classList.contains("arrive")).toBe(false);
  expect(ghost.querySelector("[aria-label]")).toBeNull();
  // The picture rides with the lists (a notice easing in above pushes both down together), in its own layer that holds
  // the row's place and clips it there, so it never slides over the heading above it.
  const layer = ghost.parentElement!;
  expect(layer.classList.contains("row-ghost")).toBe(true);
  expect(layer.parentElement?.classList.contains("session-lists")).toBe(true);
  expect(layer.getAttribute("aria-hidden")).toBe("true");
  expect([layer.style.top, layer.style.left, layer.style.width, layer.style.height]).toEqual(["0px", "0px", "300px", "48px"]);
  // It is outside every section and list, so the rows that stay are the only ones a person can reach.
  expect(ghost.closest(".sessions")).toBeNull();
  expect(ghost.closest("ul")).toBeNull();
});

it("clips the row's picture to its place in the lists, and gives the lists the frame it is placed in", () => {
  expect(css).toContain(".creative-app .session-lists { position: relative; }");
  expect(css).toContain(".creative-app .row-ghost { position: absolute; overflow: clip; pointer-events: none; }");
});

it("leaves no picture under reduced motion", async () => {
  document.documentElement.setAttribute("data-motion", "reduced");
  await show();
  await inRowMenu("Planning", "Remove");
  expect(rowOf("s1")).toBeNull();
  expect(ghosts()).toHaveLength(0);
});

it("puts a row back with the arrival and brings it into view", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "Date"] });
  try {
    vi.setSystemTime(1_800_000_000_000);
    await show();
    vi.setSystemTime(1_800_000_005_000);
    await show();
    expect(rowOf("s1")?.classList.contains("arrive")).toBe(false);
    await inRowMenu("Planning", "Remove");
    scroll.mockClear();
    await act(async () => { named("Undo")?.click(); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(rowOf("s1")?.classList.contains("arrive")).toBe(true);
    expect(scroll).toHaveBeenCalledWith({ block: "nearest", behavior: "smooth" });
    expect(document.activeElement).toBe(rowOf("s1")?.querySelector(".session-open"));
  } finally { vi.useRealTimers(); }
});

it("brings the session the person came back from into view: smoothly, or at once under reduced motion", async () => {
  await show("s3");
  expect(scroll).toHaveBeenCalledTimes(1);
  expect(scroll.mock.contexts[0]).toBe(rowOf("s3"));
  expect(scroll).toHaveBeenCalledWith({ block: "nearest", behavior: "smooth" });
  await act(() => render(null, root));
  scroll.mockClear();
  document.documentElement.setAttribute("data-motion", "reduced");
  await show("s2");
  expect(scroll.mock.contexts[0]).toBe(rowOf("s2"));
  expect(scroll).toHaveBeenCalledWith({ block: "nearest", behavior: "auto" });
});

it("empties the title and keeps the keyboard in it after a session starts", async () => {
  await show();
  const title = root.querySelector<HTMLInputElement>('form.new input') as HTMLInputElement;
  title.focus();
  await act(() => { title.value = "Launch plan"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(async () => { root.querySelector("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); await Promise.resolve(); });
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ title: "Launch plan" }), "form");
  expect(title.value).toBe("");
  expect(document.activeElement).toBe(title);
  // The new session is in the list, arriving.
  expect([...root.querySelectorAll(".session-row.arrive .t")].map(t => t.textContent)).toContain("Launch plan");
});

it("keeps every new list moment still under both reduced-motion switches", () => {
  const css = readFileSync(resolve(__dirname, "../src/styles.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const media = css.split("@media (prefers-reduced-motion: reduce)").slice(1).join(" ");
  for (const sel of [".creative-app .session-row.leave", ".creative-app .session-row.arrive"]) {
    expect(media, sel).toContain(sel);
    expect(css, sel).toContain(`:root[data-motion="reduced"] ${sel}`);
  }
  expect(css).toMatch(/\.session-row\.leave \{[^}]*animation: creative-row-out var\(--dur-exit\)/);
  expect(css).toMatch(/@keyframes creative-row-out \{ from \{ opacity: 1; transform: none; \} to \{ opacity: 0; transform: scale\(\.97\); \} \}/);
});
