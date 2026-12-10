// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { expect, it, vi } from "vitest";
import type { CollabEntry } from "@mini/types";
import type { ScheduleEvent } from "../src/model";

const fx = vi.hoisted(() => ({
  workspace: "team:first", request: vi.fn(), openView: vi.fn(), room: vi.fn(),
  listener: undefined as ((scope: { key: string; kind: string }) => void) | undefined,
}));
vi.mock("@mini/sdk", async load => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get context() { return { account: "fixture", workspace: fx.workspace }; },
    request: fx.request,
    collab: { room: fx.room, onScope: (listener: typeof fx.listener) => { fx.listener = listener; return () => { fx.listener = undefined; }; } },
    ui: { setTitle() {}, openView: fx.openView }, activeInterval: () => () => {}, cap: async () => ({}),
  },
}));
vi.mock("@mini/kit", async load => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: (room: { entries: CollabEntry<ScheduleEvent>[] } | null) => ({
    entries: room?.entries ?? [], peers: [], readOnly: false, status: "connected",
  }),
  CollabStatusPill: () => null,
}));
import { App } from "../src/App";
import { CREATIVE_APP } from "../src/live";
import { dayKey, PRIVATE_ROOM } from "../src/model";

const must = <T,>(value: T | null | undefined): T => {
  if (value == null) throw new Error("Expected the element to be on the page.");
  return value;
};

it.each(["stay", "switch"] as const)("joins the intended Schedule occurrence when the workspace will %s", async move => {
  fx.workspace = "team:first"; fx.request.mockReset(); fx.openView.mockReset(); fx.room.mockReset();
  const now = Date.now();
  let finish!: (apps: { id: string }[]) => void;
  const found = [{ id: CREATIVE_APP }];
  const held = new Promise<typeof found>(resolve => { finish = resolve; });
  fx.request.mockReturnValueOnce(held).mockResolvedValue(found);
  const event = (name: string): CollabEntry<ScheduleEvent> => ({
    id: name, seq: 1, by: "author", at: now,
    value: { title: name, kind: "meeting", start: now - 30000, end: now + 600000, host: { id: "author", name: "Author" }, attendees: [], live: true },
  });
  fx.room.mockImplementation(async (name: string) => ({
    scope: { key: fx.workspace, kind: name === PRIVATE_ROOM ? "personal" : "workspace", label: { workspace: fx.workspace } },
    status: "connected", close() {},
    entries: name === PRIVATE_ROOM ? [] : [event(fx.workspace === "team:first" ? "original" : "replacement")],
    get(id: string) { return this.entries.find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
  }));
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Join in Mini")!;
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(button()).toBeTruthy());
    if (move === "stay") {
      await act(() => { button().click(); button().click(); });
      expect(fx.request).toHaveBeenCalledTimes(1);
    } else {
      await act(() => { button().click(); });
      await act(() => { fx.workspace = "team:next"; fx.listener?.({ key: fx.workspace, kind: "workspace" }); });
      await vi.waitFor(() => expect(root.textContent).toContain("replacement"));
    }
    await act(async () => { finish(found); await held; });
    if (move === "stay") expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: expect.objectContaining({ session: "original" }) }));
    else {
      expect(fx.openView).not.toHaveBeenCalled();
      await act(async () => { button().click(); });
      expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: expect.objectContaining({ session: "replacement" }) }));
    }
  } finally {
    finish(found);
    await act(() => render(null, root));
    root.remove();
  }
});
it("keeps an older Only me event out of Creative while preserving its external join link", async () => {
  fx.workspace = "team:first"; fx.request.mockReset().mockResolvedValue([{ id: CREATIVE_APP }]); fx.openView.mockReset(); fx.room.mockReset();
  const now = Date.now();
  const event = (id: string, link?: string): CollabEntry<ScheduleEvent> => ({
    id, seq: 1, by: "author", at: now,
    value: { title: id, kind: "meeting", start: now - 30000, end: now + 600000, host: { id: "author", name: "Author" }, attendees: [], live: true, ...(link ? { link } : {}) },
  });
  const personal = event("Personal fixture", "https://example.test/own-appointment");
  const shared = event("Shared fixture");
  fx.room.mockImplementation(async (name: string) => ({
    scope: { key: fx.workspace, kind: name === PRIVATE_ROOM ? "personal" : "workspace", label: { workspace: fx.workspace } },
    status: "connected", close() {}, entries: name === PRIVATE_ROOM ? [personal] : [shared],
    get(id: string) { return this.entries.find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
  }));
  const root = document.body.appendChild(document.createElement("div"));
  const card = (title: string) => [...root.querySelectorAll("article.card")].find(x => x.querySelector(".t")?.textContent === title);
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(card("Personal fixture")).toBeTruthy());
    const own = card("Personal fixture") as HTMLElement;
    expect(own.textContent).toContain("Only me");
    expect(own.textContent).not.toContain("Live in Mini");
    expect(own.querySelector('a[href="https://example.test/own-appointment"]')).toBeTruthy();
    expect([...own.querySelectorAll("button")].some(b => b.textContent?.trim() === "Join in Mini")).toBe(false);
    expect(fx.openView).not.toHaveBeenCalled();
    const join = [...(card("Shared fixture") as HTMLElement).querySelectorAll("button")].find(b => b.textContent?.trim() === "Join in Mini") as HTMLButtonElement;
    await act(async () => { join.click(); });
    expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: expect.objectContaining({ title: "Shared fixture" }) }));
    expect(personal.value.live).toBe(true);
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});

it("does not open a Schedule session that a teammate stopped during the lookup", async () => {
  fx.workspace = "team:first"; fx.request.mockReset(); fx.openView.mockReset(); fx.room.mockReset();
  const now = Date.now();
  const found = [{ id: CREATIVE_APP }];
  let finish!: (apps: typeof found) => void;
  const held = new Promise<typeof found>(resolve => { finish = resolve; });
  fx.request.mockReturnValueOnce(held).mockResolvedValue(found);
  let event: CollabEntry<ScheduleEvent> = {
    id: "meeting", seq: 1, by: "author", at: now,
    value: { title: "Team meeting", kind: "meeting", start: now - 30000, end: now + 600000, host: { id: "author", name: "Author" }, attendees: [], live: true },
  };
  fx.room.mockImplementation(async (name: string) => ({
    scope: { key: fx.workspace, kind: name === PRIVATE_ROOM ? "personal" : "workspace", label: { workspace: fx.workspace } },
    status: "connected", close() {},
    get entries() { return name === PRIVATE_ROOM ? [] : [event]; },
    get(id: string) { return this.entries.find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
  }));
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Join in Mini"));
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(button()).toBeTruthy());
    await act(() => button().click());
    expect(fx.request).toHaveBeenCalledTimes(1);
    event = { ...event, seq: 2, value: { ...event.value, live: false } };
    await act(async () => { finish(found); await held; });
    expect(fx.openView).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(root.textContent).toContain("This event changed. Review it before joining."));
    event = { ...event, seq: 3, value: { ...event.value, title: "Updated meeting", live: true } };
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(root.textContent).toContain("Updated meeting"));
    await act(async () => { button().click(); });
    expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: expect.objectContaining({ session: "meeting", title: "Updated meeting" }) }));
  } finally {
    finish(found);
    await act(() => render(null, root));
    root.remove();
  }
});

it.each(["rescheduled", "skipped"] as const)("refuses a stale Join button for a %s occurrence", async change => {
  fx.workspace = "team:first"; fx.request.mockReset(); fx.openView.mockReset(); fx.room.mockReset();
  const now = Date.now();
  fx.request.mockResolvedValue([{ id: CREATIVE_APP }]);
  let event: CollabEntry<ScheduleEvent> = {
    id: "meeting", seq: 1, by: "author", at: now,
    value: { title: "Team meeting", kind: "meeting", start: now - 30000, end: now + 600000, host: { id: "author", name: "Author" }, attendees: [], live: true, ...(change === "skipped" ? { repeat: "daily" as const } : {}) },
  };
  fx.room.mockImplementation(async (name: string) => ({
    scope: { key: fx.workspace, kind: name === PRIVATE_ROOM ? "personal" : "workspace", label: { workspace: fx.workspace } },
    status: "connected", close() {},
    get entries() { return name === PRIVATE_ROOM ? [] : [event]; },
    get(id: string) { return this.entries.find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
  }));
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => must([...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Join in Mini"));
  try {
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(button()).toBeTruthy());
    const old = button();
    event = { ...event, seq: 2, value: { ...event.value, ...(change === "skipped"
      ? { skipped: [dayKey(event.value.start)] }
      : { title: "Updated meeting", start: now - 15000, end: now + 700000 }) } };
    await act(() => old.click());
    expect(fx.request).not.toHaveBeenCalled();
    expect(fx.openView).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(root.textContent).toContain("This event changed. Review it before joining."));
    if (change === "rescheduled") {
      await act(() => render(<App />, root));
      await vi.waitFor(() => expect(root.textContent).toContain("Updated meeting"));
      await act(async () => { button().click(); });
      expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        params: expect.objectContaining({ session: "meeting", title: "Updated meeting", starts: now - 15000, ends: now + 700000 }),
      }));
    }
  } finally {
    await act(() => render(null, root));
    root.remove();
  }
});
