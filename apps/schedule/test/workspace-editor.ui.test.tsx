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
    scope:{ key, label:{ workspace }, kind:"workspace" }, status:"connected", close:vi.fn(), update,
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
    expect(firstUpdate).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title:"Reviewed in first team" }));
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
