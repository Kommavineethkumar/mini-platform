// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { CollabEntry } from "@mini/types";
import type { ScheduleEvent } from "../src/model";
import { standInRoom } from "./standInRoom";

const fx = vi.hoisted(() => ({
  workspace: "team:first", request: vi.fn(), openView: vi.fn(), room: vi.fn(),
  listener: undefined as ((scope: { key: string; kind: string }) => void) | undefined,
}));
vi.mock("@mini/sdk", async load => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get context() { return { account: "fixture", workspace: fx.workspace }; },
    request: fx.request,
    collab: { room: (...asked: unknown[]) => standInRoom(fx.room(...asked)), onScope: (listener: typeof fx.listener) => { fx.listener = listener; return () => { fx.listener = undefined; }; } },
    ui: { setTitle() {}, openView: fx.openView }, activeInterval: () => () => {}, cap: async () => ({}),
  },
}));
vi.mock("@mini/kit", async load => ({
  ...await load<typeof import("@mini/kit")>(),
  useCollabRoom: (room: { entries(): CollabEntry<ScheduleEvent>[] } | null) => ({
    entries: room?.entries() ?? [], peers: [], readOnly: false, status: "connected",
  }),
  CollabStatusPill: () => null,
}));
import { App } from "../src/App";
import { CREATIVE_APP } from "../src/live";
import { dayKey, PRIVATE_ROOM } from "../src/model";

const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v == null) throw new Error(`Missing ${what}`);
  return v;
};

function joinButton(root: Element): HTMLButtonElement {
  const found = [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Join in Mini");
  if (!found) throw new Error("expected the Join in Mini button");
  return found;
}

// The meetings here run for ten minutes from now: close to midnight one would stand on two days of the Agenda, with a Join on each.
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2024, 1, 5, 9, 30)); });
afterEach(() => { vi.useRealTimers(); });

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
    rows: name === PRIVATE_ROOM ? [] : [event(fx.workspace === "team:first" ? "original" : "replacement")], entries() { return this.rows; },
    get(id: string) { return this.entries().find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
  }));
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => joinButton(root);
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
it("shows Opening in Mini only for the Schedule occurrence actually being opened", async () => {
  fx.workspace = "team:first"; fx.request.mockReset(); fx.openView.mockReset(); fx.room.mockReset();
  const found = [{ id: CREATIVE_APP }];
  let finish!: (apps: typeof found) => void;
  const held = new Promise<typeof found>(resolve => { finish = resolve; });
  fx.request.mockReturnValueOnce(held).mockResolvedValue(found);
  const now = Date.now();
  const event = (id: string, title: string): CollabEntry<ScheduleEvent> => ({
    id, seq: 1, by: "author", at: now,
    value: { title, kind: "meeting", start: now - 30_000, end: now + 600_000,
      host: { id: "author", name: "Author" }, attendees: [], live: true },
  });
  const first = event("monthly-review", "Monthly review");
  const second = event("team-check-in", "Team check-in");
  const write = vi.fn();
  fx.room.mockImplementation(async (name: string) => ({
    scope: { key: fx.workspace, kind: name === PRIVATE_ROOM ? "personal" : "workspace", label: { workspace: fx.workspace } },
    status: "live", close() {}, rows: name === PRIVATE_ROOM ? [] : [first, second], entries() { return this.rows; }, update: write, remove: write,
    get(id: string) { return this.entries().find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
  }));
  const root = document.body.appendChild(document.createElement("div"));
  // Agenda shows one join per event: the Up next band stays out of Agenda.
  const joins = (title: string) => [...root.querySelectorAll(".next .card, .agenda .row")].flatMap(row => {
    const label = row.querySelector(".t")?.textContent;
    const button = row.querySelector<HTMLButtonElement>("button.join");
    return label?.startsWith(title) && button ? [button] : [];
  });
  try {
    await act(() => render(<App />, root));
    const agenda = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Agenda");
    await vi.waitFor(() => expect(agenda()).toBeTruthy());
    await act(() => { need(agenda(), "Agenda button").click(); });
    await vi.waitFor(() => expect(joins(first.value.title)).toHaveLength(1));
    expect(joins(second.value.title)).toHaveLength(1);
    expect(root.querySelector(".next")).toBeNull();
    expect(root.querySelector("button.join.primary, a.join.primary")).toBeNull();

    await act(() => { need(joins(first.value.title)[0], "join button").click(); });
    expect(fx.request).toHaveBeenCalledTimes(1);
    expect(joins(first.value.title).map(b => b.textContent?.trim())).toEqual(["Opening in Mini…"]);
    expect(joins(second.value.title).map(b => b.textContent?.trim())).toEqual(["Join in Mini"]);
    expect([...joins(first.value.title), ...joins(second.value.title)].every(b => b.disabled)).toBe(true);
    await act(() => { need(joins(second.value.title)[0], "join button").click(); });
    expect(fx.request).toHaveBeenCalledTimes(1);
    expect(fx.openView).not.toHaveBeenCalled();

    await act(async () => { finish(found); await held; });
    await vi.waitFor(() => expect(need(joins(second.value.title)[0], "join button").disabled).toBe(false));
    expect(fx.openView).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: expect.objectContaining({ session: first.id }) }));
    await act(async () => { need(joins(second.value.title)[0], "join button").click(); });
    expect(fx.openView).toHaveBeenNthCalledWith(2, expect.objectContaining({ params: expect.objectContaining({ session: second.id }) }));
    expect(write).not.toHaveBeenCalled();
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
    status: "connected", close() {}, rows: name === PRIVATE_ROOM ? [personal] : [shared], entries() { return this.rows; },
    get(id: string) { return this.entries().find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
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
    entries() { return name === PRIVATE_ROOM ? [] : [event]; },
    get(id: string) { return this.entries().find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
  }));
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => joinButton(root);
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
    entries() { return name === PRIVATE_ROOM ? [] : [event]; },
    get(id: string) { return this.entries().find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
  }));
  const root = document.body.appendChild(document.createElement("div"));
  const button = () => joinButton(root);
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

it.each([
  { change: "replaced link", surface: "Up next", activation: "click" },
  { change: "skipped occurrence", surface: "Agenda", activation: "auxclick" },
  { change: "switched workspace", surface: "Up next", activation: "click" },
] as const)("does not follow an old external Join link from $surface after a $change", async ({ change, surface, activation }) => {
  fx.workspace = "team:first"; fx.request.mockReset(); fx.openView.mockReset(); fx.room.mockReset();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2024, 1, 5, 9, 30));
  const now = Date.now();
  const oldHref = "https://example.test/previous-meeting";
  const nextHref = "https://example.test/current-meeting";
  const event: CollabEntry<ScheduleEvent> = {
    id: "meeting", seq: 1, by: "author", at: now,
    value: { title: "Team meeting", kind: "meeting", start: now - 30000, end: now + 600000, host: { id: "author", name: "Author" }, attendees: [],
      link: oldHref, ...(change === "skipped occurrence" ? { repeat: "daily" as const } : {}) },
  };
  let original = event;
  const revised = { ...event, seq: 2, value: { ...event.value, link: nextHref } };
  const write = vi.fn();
  fx.room.mockImplementation(async (name: string) => ({
    scope: { key: fx.workspace, kind: name === PRIVATE_ROOM ? "personal" : "workspace", label: { workspace: fx.workspace } },
    status: "connected", close() {}, update: write, remove: write,
    entries() { return name === PRIVATE_ROOM ? [] : [fx.workspace === "team:first" ? original : revised]; },
    get(id: string) { return this.entries().find((item: CollabEntry<ScheduleEvent>) => item.id === id); },
  }));
  const root = document.body.appendChild(document.createElement("div"));
  const selector = surface === "Agenda" ? ".agenda .row a.join" : ".next a.join";
  const joinLink = () => root.querySelector<HTMLAnchorElement>(selector);
  const wouldFollow = async (link: HTMLAnchorElement) => {
    let allowed: boolean | undefined;
    // Observe the application handler first, then prevent every real navigation from the synthetic event.
    root.addEventListener(activation, e => { allowed = !e.defaultPrevented; e.preventDefault(); }, { once: true });
    await act(() => { link.dispatchEvent(new MouseEvent(activation, { bubbles: true, cancelable: true, button: activation === "auxclick" ? 1 : 0 })); });
    return allowed;
  };
  try {
    await act(() => render(<App />, root));
    if (surface === "Agenda") {
      const agenda = () => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === "Agenda");
      await vi.waitFor(() => expect(agenda()).toBeTruthy());
      await act(() => agenda()?.click());
    }
    await vi.waitFor(() => expect(joinLink()?.href).toBe(oldHref));
    expect(root.querySelector("button.join.primary, a.join.primary")).toBeNull();
    const old = need(joinLink(), "join link");
    if (change === "switched workspace") fx.workspace = "team:next";
    else original = change === "skipped occurrence"
      ? { ...event, seq: 2, value: { ...event.value, skipped: [dayKey(event.value.start)] } }
      : revised;
    expect(await wouldFollow(old), "the outdated external link must be blocked before navigation").toBe(false);
    await vi.waitFor(() => expect(root.textContent).toContain("This event changed. Review it before joining."));

    if (change === "switched workspace") {
      await act(() => fx.listener?.({ key: fx.workspace, kind: "workspace" }));
    } else {
      original = { ...revised, seq: 3 };
      await act(() => render(<App />, root));
    }
    await vi.waitFor(() => expect(joinLink()?.href).toBe(nextHref));
    expect(await wouldFollow(need(joinLink(), "join link"))).toBe(true);
    expect(fx.openView).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  } finally {
    await act(() => render(null, root));
    root.remove();
    vi.useRealTimers();
  }
});
