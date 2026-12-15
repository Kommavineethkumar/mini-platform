// @vitest-environment happy-dom
// The calm list of sessions: one kind control, one message at a time, quiet rows, long sections capped.
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabRoomState } from "@mini/kit";
import { Home } from "../src/Home";
import { KIND_LABEL, KINDS, type SessionInfo } from "../src/model";
import type { Room } from "../src/rooms";

vi.mock("@mini/sdk", async original => ({ ...(await original<object>()), mini: { ui: {} } }));

const REFUSED = "The session you were sent to could not be opened: its link is not one Creative understands.";
const entries = Array.from({ length: 11 }, (_, i) => ({
  id: `s${String(i).padStart(2, "0")}`,
  value: { title: `Session ${i}`, kind: "meeting", by: { id: "amy", name: "Amy Lee" }, at: 1_700_000_000_000 + i } satisfies SessionInfo,
}));

let root: HTMLDivElement;
let update: ReturnType<typeof vi.fn>;
beforeEach(() => { root = document.body.appendChild(document.createElement("div")); update = vi.fn(async () => {}); });
afterEach(async () => { await act(() => render(null, root)); root.remove(); });

function show(props: { error?: string | null; refused?: boolean; rows?: typeof entries } = {}) {
  const room = { scope: { kind: "personal", key: "k", label: { workspace: "k" } }, status: "ready", update, remove: vi.fn(async () => {}) } as unknown as Room<SessionInfo>;
  const state = { entries: props.rows ?? entries, peers: [], status: "ready", readOnly: false } as unknown as CollabRoomState<SessionInfo, unknown>;
  return act(() => render(<Home room={room} state={state} error={props.error ?? null} now={Date.now()} refused={props.refused} onOpen={() => {}} />, root));
}

const earlier = () => root.querySelector('section[aria-label="Earlier"]') as HTMLElement;
const button = (name: string) => [...root.querySelectorAll<HTMLElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent ?? "").trim() === name);

it("chooses the kind of session with one select", async () => {
  await show();
  const form = root.querySelector("form") as HTMLFormElement;
  const select = form.querySelector("select") as HTMLSelectElement;
  expect(select).not.toBeNull();
  expect(form.querySelector(`label[for="${select.id}"]`)?.textContent).toBe("Kind");
  expect([...select.options].map((o) => o.textContent)).toEqual(KINDS.map((k) => KIND_LABEL[k]));
  expect(select.value).toBe("brainstorm");
  expect(root.querySelector("[role=tab]")).toBeNull();
});

it("starts a session of the kind chosen", async () => {
  await show();
  const title = root.querySelector('input[placeholder="What is it about?"]') as HTMLInputElement;
  const select = root.querySelector("form select") as HTMLSelectElement;
  await act(() => { title.value = "Design crit"; title.dispatchEvent(new Event("input", { bubbles: true })); });
  await act(() => { select.value = "review"; select.dispatchEvent(new Event("change", { bubbles: true })); });
  await act(async () => { (root.querySelector("form") as HTMLFormElement).dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
  expect(update).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ kind: "review", title: "Design crit" }));
});

it("shows the first eight rows of a long section and the rest on request", async () => {
  await show();
  expect(earlier().querySelectorAll(".session-open")).toHaveLength(8);
  const more = button("Show 3 more");
  expect(more).toBeTruthy();
  await act(() => { more?.click(); });
  expect(earlier().querySelectorAll(".session-open")).toHaveLength(11);
  expect(button("Show 3 more")).toBeUndefined();
});

it("keeps each row quiet: the author in the tooltip, remove in the row's tools", async () => {
  await show();
  const row = earlier().querySelector(".session-row") as HTMLElement;
  const open = row.querySelector(".session-open") as HTMLElement;
  expect(open.getAttribute("title")).toBe("Started by Amy Lee");
  expect(row.querySelector(".session-meta")?.textContent).not.toContain("Amy Lee");
  expect(row.querySelector(".session-title svg")).toBeNull();
  const remove = row.querySelector(".row-tools button") as HTMLElement;
  expect(remove.getAttribute("aria-label")).toBe(`Remove ${open.querySelector(".t")?.textContent} from this list`);
});

it("says one thing at a time, and still says a refused link when it is the only news", async () => {
  await show({ error: "Room failed", refused: true });
  expect(root.textContent).toContain("Room failed");
  expect(root.textContent).not.toContain(REFUSED);
  await show({ refused: true });
  expect(root.textContent?.split(REFUSED)).toHaveLength(2);
});
