// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { CollabEntry } from "@mini/types";
import type { ScheduleEvent } from "../src/model";

const mock = vi.hoisted(() => ({
  change: undefined as ((scope:{key:string; kind:string}) => void) | undefined,
  room: vi.fn(),
  workspace: "team:first",
}));
vi.mock("@mini/sdk", async (load) => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get context() { return { account: "fixture", workspace: mock.workspace }; },
    collab:{ room:mock.room, onScope:(cb:typeof mock.change) => { mock.change = cb; return () => { mock.change = undefined; }; } },
    ui:{ setTitle:vi.fn() },
    activeInterval:() => () => {},
    cap:async () => ({}),
  },
}));
vi.mock("@mini/kit", async (load) => {
  const empty = { peers:[], readOnly:false, status:"connected" };
  return { ...await load<typeof import("@mini/kit")>(),
    useCollabRoom: (room: { entries?: () => CollabEntry<ScheduleEvent>[]; readOnly?: boolean } | null) => ({
      ...empty, entries: room?.entries?.() ?? [], readOnly: room?.readOnly ?? false,
    }),
    CollabStatusPill:() => null };
});
import { App } from "../src/App";
import { PRIVATE_ROOM } from "../src/model";
import { HOUR_PX } from "../src/WeekGrid";

it.each(["same workspace", "switch before retry", "switch during retry"] as const)("recovers a failed Schedule read with exact workspace ownership (%s)", async scenario => {
  mock.workspace = "team:first";
  mock.room.mockReset();
  const host = document.body.appendChild(document.createElement("div"));
  const now = Date.now();
  const write = vi.fn();
  const roomFor = (workspace: string, name: string, title?: string) => ({
    scope: { key: workspace, label: { workspace }, kind: name === PRIVATE_ROOM ? "personal" : "workspace" },
    status: "connected", close: vi.fn(), update: write, remove: write, get: () => undefined, subscribe: () => () => {},
    entries: () => title ? [{
      id: "teammate-event", seq: 1, by: "teammate", at: now,
      value: { title, kind: "meeting", start: now - 60_000, end: now + 540_000, host: { id: "teammate", name: "Teammate" }, attendees: [] },
    } satisfies CollabEntry<ScheduleEvent>] : [],
  });
  const first = roomFor("team:first", "schedule", "First team's confirmed review");
  const next = roomFor("team:second", "schedule", "Second team's confirmed review");
  const oldPersonal = roomFor("team:first", PRIVATE_ROOM);
  const reads: string[] = [];
  let finish!: (room: typeof first) => void;
  const held = new Promise<typeof first>(resolve => { finish = resolve; });
  mock.room.mockImplementation(async (name: string) => {
    const workspace = mock.workspace;
    if (name === PRIVATE_ROOM) return reads.length === 0 ? oldPersonal : roomFor(workspace, name);
    reads.push(workspace);
    if (workspace === "team:second") return next;
    if (reads.length === 1) throw new Error("Fixture schedule read was interrupted.");
    return held;
  });
  const retry = () => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === "Retry opening Schedule");
  try {
    await act(() => render(<App />, host));
    await vi.waitFor(() => expect(host.textContent).toContain("Fixture schedule read was interrupted."));
    expect(oldPersonal.close).toHaveBeenCalledTimes(1);
    const button = retry();
    expect(button, "Schedule must offer a read-only retry after its room fails to open").toBeTruthy();
    if (scenario !== "switch before retry") {
      await act(() => { button?.click(); button?.click(); });
      expect(reads).toEqual(["team:first", "team:first"]);
      expect(retry()).toBeUndefined();
      expect(host.textContent).toContain("Opening the schedule");
    }
    if (scenario === "same workspace") {
      await act(async () => { finish(first); await held; });
      await vi.waitFor(() => expect(host.textContent).toContain("First team's confirmed review"));
      expect(reads).toEqual(["team:first", "team:first"]);
    } else {
      await act(() => { mock.workspace = "team:second"; button?.click(); });
      const before = scenario === "switch before retry" ? ["team:first"] : ["team:first", "team:first"];
      expect(reads).toEqual(before);
      await act(() => mock.change?.({ key: "team:second", kind: "workspace" }));
      await vi.waitFor(() => expect(host.textContent).toContain("Second team's confirmed review"));
      await act(async () => { finish(first); await held; });
      expect(host.textContent).not.toContain("First team's confirmed review");
      expect(reads).toEqual([...before, "team:second"]);
      if (scenario === "switch during retry") expect(first.close).toHaveBeenCalledTimes(1);
    }
    expect(retry()).toBeUndefined();
    expect(host.textContent).not.toContain("Fixture schedule read was interrupted.");
    expect(write).not.toHaveBeenCalled();
  } finally {
    finish(first);
    await act(() => render(null, host));
    host.remove();
    mock.workspace = "team:first";
  }
});

it.each(["current workspace", "replacement workspace"] as const)("recovers only the failed Only me calendar without reopening the shared Schedule (%s)", async outcome => {
  mock.workspace = "team:first";
  mock.room.mockReset();
  const host = document.body.appendChild(document.createElement("div"));
  const now = Date.now();
  const write = vi.fn();
  const roomFor = (workspace: string, name: string, title: string) => ({
    scope: { key: workspace, label: { workspace }, kind: name === PRIVATE_ROOM ? "personal" : "workspace" },
    status: "connected", close: vi.fn(), update: write, remove: write, get: () => undefined, subscribe: () => () => {},
    entries: () => [{
      id: name, seq: 1, by: "fixture-author", at: now,
      value: { title, kind: "meeting", start: now - 60_000, end: now + 540_000, host: { id: "fixture-author", name: "Test host" }, attendees: [] },
    } satisfies CollabEntry<ScheduleEvent>],
  });
  const shared = roomFor("team:first", "schedule", "First team's shared review");
  const missedPrivate = roomFor("team:first", PRIVATE_ROOM, "Original Only me appointment");
  const next = roomFor("team:second", "schedule", "Second team's shared review");
  const nextPrivate = roomFor("team:second", PRIVATE_ROOM, "Current Only me appointment");
  const reads: { workspace: string; name: string; scope?: string }[] = [];
  let release!: (room: typeof missedPrivate) => void;
  const held = new Promise<typeof missedPrivate>(resolve => { release = resolve; });
  mock.room.mockImplementation(async (name: string, options: { scope?: string }) => {
    const workspace = mock.workspace;
    reads.push({ workspace, name, ...(options.scope ? { scope: options.scope } : {}) });
    if (name !== PRIVATE_ROOM) return workspace === "team:first" ? shared : next;
    if (workspace === "team:second") return nextPrivate;
    if (reads.filter(r => r.name === PRIVATE_ROOM).length === 1) throw new Error("Fixture private calendar read failed.");
    return held;
  });
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  try {
    await act(() => render(<App />, host));
    await vi.waitFor(() => expect(host.textContent).toContain("Fixture private calendar read failed."));
    expect(host.textContent).toContain("First team's shared review");
    const retry = button("Retry opening Only me events");
    expect(retry, "private calendar recovery must not require reopening the team schedule").toBeTruthy();
    await act(() => { retry?.click(); retry?.click(); });
    const firstReads = reads.filter(r => r.workspace === "team:first");
    expect(firstReads.filter(r => r.name === PRIVATE_ROOM).map(r => r.scope)).toEqual(["personal", "personal"]);
    expect(firstReads.filter(r => r.name !== PRIVATE_ROOM)).toHaveLength(1);
    expect(host.textContent).toContain("First team's shared review");
    expect(host.textContent).toContain("Opening your Only me events");
    expect(shared.close).not.toHaveBeenCalled();

    if (outcome === "current workspace") {
      await act(() => button("New event")?.click());
      const field = host.querySelector<HTMLInputElement>('input[placeholder="What is it?"]');
      if (!field) throw new Error("Missing team event draft");
      await act(() => { field.value = "Unsent team review"; field.dispatchEvent(new Event("input", { bubbles: true })); });
      await act(async () => { release(missedPrivate); await held; });
      await vi.waitFor(() => expect(host.textContent).toContain("Original Only me appointment"));
      expect(host.querySelector('input[placeholder="What is it?"]')).toBe(field);
      expect(field.value).toBe("Unsent team review");
      expect(host.querySelector('[aria-label="Who can see it"]')).toBeTruthy();
      expect(reads).toHaveLength(3);
      expect(shared.close).not.toHaveBeenCalled();
    } else {
      await act(() => { mock.workspace = "team:second"; mock.change?.({ key: "team:second", kind: "workspace" }); });
      await vi.waitFor(() => expect(host.textContent).toContain("Current Only me appointment"));
      await act(async () => { release(missedPrivate); await held; });
      expect(missedPrivate.close).toHaveBeenCalledTimes(1);
      expect(host.textContent).not.toContain("Original Only me appointment");
      expect(host.textContent).toContain("Second team's shared review");
      expect(reads).toHaveLength(5);
    }
    expect(button("Retry opening Only me events")).toBeUndefined();
    expect(write).not.toHaveBeenCalled();
  } finally {
    release(missedPrivate);
    await act(() => render(null, host));
    host.remove();
    mock.workspace = "team:first";
  }
});

it("closes the old schedule editor before the replacement workspace is ready", async () => {
  const root = document.createElement("div");
  document.body.append(root);
  let acknowledge!: () => void;
  const firstUpdate = vi.fn(() => new Promise<void>(resolve => { acknowledge = resolve; }));
  const secondUpdate = vi.fn(async () => {});
  const makeRoom = (key:string, workspace:string, update:typeof secondUpdate | typeof firstUpdate) => ({
    scope:{ key, label:{ workspace }, kind:"workspace" }, status:"connected", close:vi.fn(), get:() => undefined, subscribe: () => () => {}, entries: () => [], update,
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
    status: "connected", close: vi.fn(), get: () => undefined, subscribe: () => () => {}, entries: () => [], update,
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

it("does not send event creation to the first workspace after the shell changes context", async () => {
  mock.workspace = "team:first";
  const root = document.body.appendChild(document.createElement("div"));
  const first = vi.fn(async () => {}), second = vi.fn(async () => {});
  mock.room.mockImplementation(async (room: string) => {
    const workspace = mock.workspace;
    return {
      scope: { key: workspace, kind: room === PRIVATE_ROOM ? "personal" : "workspace", label: { workspace } },
      status: "connected", close() {}, get: () => undefined, subscribe: () => () => {}, entries: () => [], update: workspace === "team:first" ? first : second,
    };
  });
  const button = (text: string) => {
    const found = [...root.querySelectorAll("button")].find(element => element.textContent?.trim() === text);
    if (!found) throw new Error(`Missing ${text}`);
    return found;
  };
  const draft = async (title: string) => {
    await act(() => button("New event").click());
    const field = root.querySelector<HTMLInputElement>('input[placeholder="What is it?"]');
    if (!field) throw new Error("Missing event title");
    await act(() => { field.value = title; field.dispatchEvent(new Event("input", { bubbles: true })); });
  };
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(button("New event")).toBeDefined());
    await draft("Draft for old team");
    const oldCreate = button("Create event");
    await act(() => {
      // The shell sets mini.context before the collab.scope notification opens the new room.
      mock.workspace = "team:second";
      oldCreate.click();
    });
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    await act(() => mock.change?.({ key: "team:second", kind: "workspace" }));
    await vi.waitFor(() => expect(button("New event")).toBeDefined());
    await draft("Fresh event for second team");
    await act(() => button("Create event").click());
    expect(second).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title: "Fresh event for second team" }), { ifSeq: 0 });
  } finally {
    await act(() => render(null, root));
    root.remove();
    mock.workspace = "team:first";
  }
});

it.each([true, false])("retires a Schedule grid draft when team write access changes during the drag (private writable: %s)", async privateWritable => {
  mock.workspace = "team:first";
  mock.room.mockReset();
  const host = document.body.appendChild(document.createElement("div"));
  const makeRoom = (name: string, readOnly: boolean) => ({
    scope: { key: name, label: { workspace: "Fixture" }, kind: name === PRIVATE_ROOM ? "personal" : "workspace" },
    status: "live", close: vi.fn(), readOnly, update: vi.fn(async () => {}), get: () => undefined, subscribe: () => () => {}, entries: () => [],
  });
  const shared = makeRoom("schedule", false), personal = makeRoom(PRIVATE_ROOM, !privateWritable);
  mock.room.mockImplementation(async (name: string) => name === PRIVATE_ROOM ? personal : shared);
  const fire = (target: EventTarget, type: string, y: number, pointerId = 41) => {
    target.dispatchEvent(new PointerEvent(type, { pointerId, button: 0, clientX: 20, clientY: y * HOUR_PX, bubbles: true }));
  };
  const draw = async (pointerId: number) => {
    const columns = host.querySelector(".cols"), first = host.querySelector(".col");
    if (!columns || !first) throw new Error("Missing Schedule grid");
    columns.getBoundingClientRect = () => new DOMRect(0, 0, 700, 24 * HOUR_PX);
    await act(() => fire(first, "pointerdown", 9, pointerId));
    await act(() => fire(window, "pointermove", 10, pointerId));
    expect(host.querySelector(".ev.ghost")).not.toBeNull();
  };
  const button = (label: string) => [...host.querySelectorAll("button")].find(b => b.textContent?.trim() === label);
  const title = () => host.querySelector<HTMLInputElement>('input[placeholder="What is it?"]');
  try {
    await act(() => render(<App />, host));
    await vi.waitFor(() => expect(host.querySelector(".cols")).not.toBeNull());
    await draw(41);
    shared.readOnly = true;
    await act(() => render(<App />, host));
    const ghostAfterAccessChange = host.querySelector(".ev.ghost");
    await act(() => fire(window, "pointerup", 10));
    expect(title(), "the old drag did not review the current audience").toBeNull();
    expect(ghostAfterAccessChange).toBeNull();
    expect(shared.update).not.toHaveBeenCalled();
    expect(personal.update).not.toHaveBeenCalled();

    if (!privateWritable) {
      expect(button("New event")?.disabled).toBe(true);
      shared.readOnly = false;
      await act(() => render(<App />, host));
    }
    await draw(42);
    await act(() => fire(window, "pointerup", 10, 42));
    const input = title();
    if (!input) throw new Error("Fresh drag did not open the editor");
    expect(host.querySelector(".audience")?.textContent).toContain(privateWritable ? "Only you, on this device" : "Everyone in Fixture");
    await act(() => { input.value = "Reviewed time block"; input.dispatchEvent(new Event("input", { bubbles: true })); });
    await act(() => button("Create event")?.click());
    const exact = privateWritable ? personal : shared, other = privateWritable ? shared : personal;
    expect(exact.update).toHaveBeenCalledExactlyOnceWith(expect.any(String), expect.objectContaining({ title: "Reviewed time block" }), { ifSeq: 0 });
    expect(other.update).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, host));
    host.remove();
  }
});
