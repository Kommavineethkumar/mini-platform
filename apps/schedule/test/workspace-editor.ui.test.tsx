// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";

const mock = vi.hoisted(() => ({
  change: undefined as ((scope:{key:string; kind:string}) => void) | undefined,
  room: vi.fn(),
}));
vi.mock("@mini/sdk", async (load) => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    context:{ account:"fixture", workspace:"team:first" },
    collab:{ room:mock.room, onScope:(cb:typeof mock.change) => { mock.change = cb; return () => { mock.change = undefined; }; } },
    ui:{ setTitle:vi.fn() },
    activeInterval:() => () => {},
    cap:async () => ({}),
  },
}));
vi.mock("@mini/kit", async (load) => {
  const empty = { entries:[], peers:[], readOnly:false, status:"connected" };
  return { ...await load<typeof import("@mini/kit")>(), useCollabRoom:() => empty, CollabStatusPill:() => null };
});
import { App } from "../src/App";
import { PRIVATE_ROOM } from "../src/model";

it("closes the old schedule editor before the replacement workspace is ready", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  let acknowledge!: () => void;
  const firstUpdate = vi.fn(() => new Promise<void>(resolve => { acknowledge = resolve; }));
  const secondUpdate = vi.fn(async () => {});
  const makeRoom = (key:string, workspace:string, update:typeof secondUpdate | typeof firstUpdate) => ({
    scope:{ key, label:{ workspace }, kind:"workspace" }, status:"connected", close:vi.fn(), get:() => undefined, update,
  });
  const old = makeRoom("one", "First team", firstUpdate);
  const next = makeRoom("two", "Second team", secondUpdate);
  let openNext!: (room:typeof next) => void;
  const opening = new Promise<typeof next>(resolve => { openNext = resolve; });
  let switched = false;
  mock.room.mockImplementation(async (name:string) => name === PRIVATE_ROOM ? makeRoom("private","Private",vi.fn(async () => {})) : switched ? opening : old);
  const button = (label:string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === label)!;
  const fill = (value:string) => act(() => {
    const input = root.querySelector<HTMLInputElement>('input[placeholder="What is it?"]')!;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles:true }));
  });
  try {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(button("New event")).toBeTruthy());
    await act(() => button("New event").click());
    await fill("Reviewed in first team");
    await act(() => button("Create event").click());
    expect(firstUpdate).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title:"Reviewed in first team" }), { ifSeq:0 });
    switched = true;
    await act(() => mock.change?.({ key:"two", kind:"workspace" }));
    expect(root.querySelector(".event-form")).toBeNull();
    expect(root.textContent).toContain("Opening the schedule");
    await act(async () => { openNext(next); });
    await vi.waitFor(() => expect(button("New event")).toBeTruthy());
    await act(() => button("New event").click());
    await fill("Draft for second team");
    await act(async () => { acknowledge(); });
    expect(secondUpdate).not.toHaveBeenCalled();
    expect(root.querySelector<HTMLInputElement>('input[placeholder="What is it?"]')?.value).toBe("Draft for second team");
  } finally {
    openNext(next);
    acknowledge?.();
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["Day", "Week"])("counts every quick navigation action in %s view", async (view) => {
  const root = document.createElement("div");
  document.body.append(root);
  const update = vi.fn(async () => {});
  mock.room.mockImplementation(async (name: string) => ({
    scope: { key: name, kind: "workspace", label: { workspace: "Test team" } },
    status: "connected", close: vi.fn(), update,
  }));
  const button = (label: string) => {
    const found = [...root.querySelectorAll("button")].find(node =>
      (node.getAttribute("aria-label") ?? node.textContent?.trim()) === label);
    if (!found) throw new Error(`Missing ${label} button`);
    return found;
  };
  const range = () => root.querySelector("h1.range")?.textContent;
  try {
    await act(async () => render(<App />, root));
    await vi.waitFor(() => expect(range()).toBeTruthy());
    await act(() => button(view).click());
    const next = button(`Next ${view.toLowerCase()}`);
    const previous = button(`Previous ${view.toLowerCase()}`);
    const first = range();
    await act(() => next.click());
    const second = range();
    expect(second).not.toBe(first);
    await act(() => next.click());
    const third = range();
    expect(third).not.toBe(second);
    await act(() => { previous.click(); previous.click(); });
    expect(range()).toBe(first);
    await act(() => { next.click(); next.click(); });
    expect(range()).toBe(third);
    await act(() => { previous.click(); next.click(); });
    expect(range()).toBe(third);
    await act(() => button("Today").click());
    expect(range()).toBe(first);
    expect(update).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
