// @vitest-environment happy-dom
import { render } from "preact";
import { act } from "preact/test-utils";
import { afterEach, expect, it, vi } from "vitest";
import { capabilitiesFor, collabScopeKey } from "@mini/types";
import { createCollabRoom } from "@mini/sdk";
import type { CollabDriver, CollabDriverEvent, CollabHost, CollabRoom, CollabRoomOptions, MiniCollab } from "@mini/sdk";
import { fakeCollab, fakeKv, relay, teamScope } from "../../canvas/test/teamNet";
import { App } from "../src/App";
import { HOUR_PX } from "../src/WeekGrid";
import { clock, rangeLabel, PRIVATE_ROOM, SCHEDULE_ROOM, validEvent, type ScheduleEvent, type Span } from "../src/model";

const fx = vi.hoisted(() => ({
  collab: undefined as MiniCollab | undefined,
  request: vi.fn(), openView: vi.fn(),
}));
vi.mock("@mini/sdk", async load => ({
  ...await load<typeof import("@mini/sdk")>(),
  mini: {
    get collab() { return fx.collab; },
    context: { account: "acc_1", org: "org_1", workspace: "ws_1", project: "prj_1" },
    on: () => () => {}, onActive: () => () => {},
    request: fx.request, ui: { setTitle() {}, openView: fx.openView }, activeInterval: () => () => {}, cap: async () => ({}),
  },
}));

const root = document.createElement("div");
const draft = () => root.querySelector<HTMLTextAreaElement>("textarea")!;
const section = () => root.querySelector('[aria-label="Saved timing changes"]');
const times = () => [...(section()?.querySelectorAll("time") ?? [])].map(t => t.dateTime);
const button = (text: string) => [...root.querySelectorAll("button")].find(b => b.textContent?.trim() === text)!;
const local = (day: number, hour: number, minute: number) => +new Date(2030, 2, day, hour, minute);
const played: { close(): void }[] = [];

afterEach(async () => {
  await act(() => render(null, root));
  root.remove();
  for (const peer of played.splice(0)) peer.close();
  vi.useRealTimers();
  vi.resetAllMocks();
});

async function setup(span?: Span & { repeat?: ScheduleEvent["repeat"] }, queueFirst = false) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(local(9, 8, 0));
  const net = relay(SCHEDULE_ROOM);
  const transport = net.driver;
  const queuedSends = vi.fn(), roomLoads = vi.fn();
  let flush = async () => {};
  if (queueFirst) net.driver = ctx => {
    const real = transport(ctx);
    if (ctx.scope.self?.id !== "a") return real;
    let listener: ((event: CollabDriverEvent) => void) | undefined;
    let queued: Parameters<CollabDriver["send"]>[0] | undefined;
    flush = async () => {
      if (!queued || !listener) throw new Error("No queued fixture edit");
      const ops = queued;
      queued = undefined;
      listener({ k:"flushed", ops, result:await real.send(ops) });
    };
    return { ...real,
      load: since => { roomLoads(); return real.load(since); },
      listen(cb) { listener = cb; return real.listen(cb); },
      async send(ops) {
        queuedSends(ops);
        if (queued) throw new Error("Fixture edit unexpectedly sent again");
        queued = ops;
        return { head:0, applied:[], rejected:[], queued:true };
      },
    };
  };
  const scope = teamScope("member", { id: "a", name: "A" });
  const project = { ...scope, kind: "project" as const, projectId: "prj_1" };
  project.key = collabScopeKey("project", project);
  const a = fakeCollab(project, net);
  const b = fakeCollab({ ...project, self: { id: "b", name: "B" } }, net);
  const peer = await b.collab.room<ScheduleEvent, never>(SCHEDULE_ROOM, { validate: validEvent, presenceMs: 0 });
  played.push(peer);
  let source!: CollabRoom<ScheduleEvent, never>;
  fx.collab = { ...a.collab, room: (async (name, opts) => {
    const opened = await a.collab.room<ScheduleEvent, never>(name, { ...opts, presenceMs: 0 });
    if (name === SCHEDULE_ROOM) source = opened;
    return opened;
  }) as MiniCollab["room"] };
  fx.request.mockResolvedValue([]);
  const original: ScheduleEvent = { title: "Design review", kind: "meeting", start: local(9, 10, 0), end: local(9, 10, 30), ...span,
    host: { id: "b", name: "B" }, attendees: [] };
  const moved = { ...original, start: local(10, 23, 30), end: local(11, 0, 30) };
  const saved = await peer.update("first", original);
  await peer.update("decoy", { ...original, start: local(9, 11, 0), end: local(9, 11, 30) });
  document.body.appendChild(root);
  await act(() => render(<App />, root));
  const entry = () => {
    const time = rangeLabel(original.start, original.end, new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true);
    return [...root.querySelectorAll<HTMLButtonElement>('.ev-body[aria-label^="Design review,"]')]
      .find(el => el.getAttribute("aria-label")?.includes(time));
  };
  await vi.waitFor(() => expect(entry()).toBeTruthy());
  await act(() => entry()!.click());
  await act(() => {
    const el = draft();
    el.value = "A’s unsent agenda";
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return { a, project, net, peer, source: () => source, original, moved, saved, flush, queuedSends, roomLoads };
}

async function recurringFixture(role: "member" | "viewer",
  details: Partial<Pick<ScheduleEvent, "skipped" | "until" | "repeat" | "start" | "end">> = {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(local(9, 8, 0));
  const net = relay(SCHEDULE_ROOM);
  const driver = net.driver;
  const sent = vi.fn<(ops: Parameters<CollabDriver["send"]>[0]) => void>();
  net.driver = ctx => {
    const real = driver(ctx);
    return ctx.scope.self?.id === "a" && ctx.room === SCHEDULE_ROOM
      ? { ...real, send: ops => { sent(ops); return real.send(ops); } } : real;
  };
  const project = { ...teamScope(role, { id: "a", name: "A" }), kind: "project" as const,
    projectId: "prj_1", capabilities: capabilitiesFor(role, "project") };
  project.key = collabScopeKey("project", project);
  const a = fakeCollab(project, net);
  const b = fakeCollab({ ...project, role: "member", self: { id: "b", name: "B" },
    capabilities: capabilitiesFor("member", "project") }, net);
  fx.collab = a.collab;
  fx.request.mockResolvedValue([]);
  const peer = await b.collab.room<ScheduleEvent, never>(SCHEDULE_ROOM, { validate: validEvent, presenceMs: 0 });
  played.push(peer);
  const original: ScheduleEvent = { title: "Evening design review", kind: "meeting", repeat: "weekly",
    start: local(2, 23, 30), end: local(3, 3, 30), host: { id: "b", name: "B" }, attendees: [], ...details };
  const saved = await peer.update("series", original);
  await peer.update("decoy", { ...original, repeat: "none", start: local(9, 10, 0), end: local(9, 10, 30) });
  document.body.appendChild(root);
  await act(() => render(<App />, root));
  const selectOccurrence = async (day: number) => {
    const time = rangeLabel(local(day, 23, 30), local(day + 1, 3, 30),
      new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true);
    const exactDay = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(local(day, 23, 30));
    const entry = () => [...root.querySelectorAll<HTMLButtonElement>('.ev-body[aria-label^="Evening design review,"]')]
      .find(el => el.getAttribute("aria-label")?.includes(`${exactDay}, ${time}`));
    await vi.waitFor(() => expect(entry()).toBeTruthy());
    await act(() => entry()!.click());
  };
  return { net, peer, saved, original, selectOccurrence, sent };
}

const selectedOccurrence = () => root.querySelector('[aria-label="Selected occurrence"]');
const occurrenceTimes = () => [...(selectedOccurrence()?.querySelectorAll("time") ?? [])].map(node => node.dateTime);
const occurrencePair = (day: number) => [local(day, 23, 30), local(day + 1, 3, 30)].map(value => new Date(value).toISOString());

it("shows a viewer the selected recurring occurrence, retires a skipped date, and confirms a fresh selection", async () => {
  const { net, peer, saved, original, selectOccurrence } = await recurringFixture("viewer");
  await selectOccurrence(9);
  expect(occurrenceTimes()).toEqual(occurrencePair(9));
  expect(selectedOccurrence()?.textContent).toContain("Selected occurrence:");
  const start = root.querySelector<HTMLInputElement>('.event-form input[type="date"]')!;
  expect(start.value).toBe("2030-03-02");
  expect(start.labels?.[0]?.textContent).toContain("Series starts");
  expect(button("Save")).toBeUndefined();
  const requests = fx.request.mock.calls.length;
  await act(async () => { await peer.update("series", { ...original, skipped: ["2030-03-09"] }, { ifSeq: saved.seq }); });
  await vi.waitFor(() => expect(selectedOccurrence()?.textContent).toContain("can’t be confirmed"));
  expect(occurrenceTimes()).toEqual([]);
  expect(start.value).toBe("2030-03-02");
  await act(() => button("Close").click());
  await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Next week"]')!.click());
  await selectOccurrence(16);
  expect(occurrenceTimes()).toEqual(occurrencePair(16));
  await act(() => { net.replace(); });
  await vi.waitFor(() => expect(occurrenceTimes()).toEqual([]));
  expect(fx.request).toHaveBeenCalledTimes(requests);
  expect(fx.openView).not.toHaveBeenCalled();
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
});

// #2605 source-rendered slice: reopen a local fixture profile with a new SDK client, not a Host process or Portal invite.
it("keeps exactly one cancelled occurrence absent when a viewer reopens their synthetic profile", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(local(9, 8, 0));
  const net = relay(SCHEDULE_ROOM);
  const transport = net.driver;
  const viewerLoads: string[] = [];
  const viewerCloses = new Set<string>();
  const sends = vi.fn<(actor: string, ops: Parameters<CollabDriver["send"]>[0]) => void>();
  net.driver = ctx => {
    const actual = transport(ctx);
    if (ctx.room !== SCHEDULE_ROOM) return actual;
    const actor = ctx.scope.self?.id ?? "";
    return {
      ...actual,
      load: since => {
        if (actor === "viewer") viewerLoads.push(ctx.session);
        return actual.load(since);
      },
      send: ops => { sends(actor, ops); return actual.send(ops); },
      close: () => { if (actor === "viewer") viewerCloses.add(ctx.session); actual.close?.(); },
    };
  };

  const client = (id: "viewer" | "organizer", profile: ReturnType<typeof fakeKv>): MiniCollab => {
    const role = id === "viewer" ? "viewer" : "member";
    const scope = { ...teamScope(role, { id, name: id }), kind: "project" as const, projectId: "prj_1",
      capabilities: capabilitiesFor(role, "project") };
    scope.key = collabScopeKey("project", scope);
    const host: CollabHost = {
      scope: () => scope, onScope: () => () => {}, kv: profile as CollabHost["kv"], appId: () => "dev.mini.schedule",
    };
    return { scope: host.scope, onScope: host.onScope, setMode: vi.fn(),
      room: ((name: string, opts: CollabRoomOptions<ScheduleEvent>) => createCollabRoom(host, name, {
        ...opts, presenceMs: 0, ...(opts.scope !== "personal" ? { driver: net.driver } : {}),
      })) as MiniCollab["room"],
    };
  };
  const viewerProfile = fakeKv(), organizerProfile = fakeKv();
  const organizer = client("organizer", organizerProfile);
  const viewerInitial = client("viewer", viewerProfile);
  const span = (d: number, h: number, m: number, end: number) => ({ start:local(d, h, m), end:local(d, h, end) });
  const original: ScheduleEvent = { title: "Release sync", kind: "meeting", repeat: "weekly", ...span(2, 9, 10, 55),
    host: { id: "organizer", name: "Organizer" }, attendees: [], notes: "Shared review agenda" };
  const decoy: ScheduleEvent = { ...original, repeat: "none", ...span(9, 11, 5, 35) };
  const privateEvent: ScheduleEvent = { ...decoy, ...span(8, 13, 0, 20), title: "Viewer private fixture" };
  const seed = await organizer.room<ScheduleEvent, never>(SCHEDULE_ROOM, { validate: validEvent });
  played.push(seed);
  const opening = await seed.update("review-series", original);
  const sibling = await seed.update("same-title-one-off", decoy);
  const localRoom = await viewerInitial.room<ScheduleEvent, never>(PRIVATE_ROOM, { scope: "personal", validate: validEvent });
  played.push(localRoom);
  await localRoom.update("viewer-local", privateEvent);
  localRoom.close();

  document.body.appendChild(root);
  fx.request.mockResolvedValue([]);
  const mount = async (collab: MiniCollab) => {
    fx.collab = collab;
    await act(() => render(<App />, root));
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Week"]')).not.toBeNull());
  };
  const quit = () => act(() => render(null, root));
  const hour12 = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true;
  const when = (p: Span) => rangeLabel(p.start, p.end, hour12);
  const target = span(9, 9, 10, 55), next = span(16, 9, 10, 55);
  const weekEvent = (p: Span) => [...root.querySelectorAll<HTMLButtonElement>('.ev-body[aria-label^="Release sync,"]')]
    .find(el => el.getAttribute("aria-label")?.includes(when(p)));
  const agendaTimes = () => [...root.querySelectorAll(".agenda .row-open")]
    .filter(row => row.querySelector(".row-title .t")?.textContent === "Release sync")
    .map(row => row.querySelector(".row-time")?.textContent);
  const showAgenda = () => act(() => button("Agenda").click());
  const viewerSends = () => sends.mock.calls.filter(([actor]) => actor === "viewer");

  await mount(viewerInitial);
  await vi.waitFor(() => {
    expect(weekEvent(target)).toBeDefined();
    expect(weekEvent(decoy)).toBeDefined();
    expect(root.querySelector('.ev-body[aria-label^="Viewer private fixture,"]')).not.toBeNull();
  });
  await showAgenda();
  expect(agendaTimes()).toEqual([when(target), when(decoy)]);
  const firstSession = viewerLoads[0]!;
  expect(firstSession).toBeTruthy();
  await quit();
  expect(viewerCloses.has(firstSession)).toBe(true);

  await mount(organizer);
  expect(root.querySelector('.ev-body[aria-label^="Viewer private fixture,"]')).toBeNull();
  await vi.waitFor(() => expect(weekEvent(target)).toBeDefined());
  await act(() => weekEvent(target)!.click());
  await act(() => button("Delete").click());
  const beforeWrites = sends.mock.calls.length;
  const beforeLog = net.log.length;
  await act(() => button("This one").click());
  const skipped = { ...original, skipped: ["2030-03-09"] };
  await vi.waitFor(() => expect(seed.get("review-series")?.value).toEqual(skipped));
  await vi.waitFor(() => expect(root.querySelector(".event-form")).toBeNull());
  expect(sends.mock.calls.slice(beforeWrites)).toEqual([["organizer", [expect.objectContaining({
    op: "set", id: "review-series", ifSeq: opening.seq, value: skipped,
  })]]]);
  expect(net.log.slice(beforeLog)).toEqual([expect.objectContaining({
    op: "set", id: "review-series", by: "organizer", seq: sibling.seq + 1, value: skipped,
  })]);
  expect(seed.get("same-title-one-off")).toEqual(sibling);
  await quit();

  await mount(client("viewer", viewerProfile));
  await vi.waitFor(() => {
    expect(weekEvent(decoy)).toBeDefined();
    expect(root.querySelector('.ev-body[aria-label^="Viewer private fixture,"]')).not.toBeNull();
  });
  expect(new Set(viewerLoads).size).toBe(2);
  expect(viewerLoads.at(-1)).not.toBe(firstSession);
  expect(weekEvent(target)).toBeUndefined();
  await showAgenda();
  expect(agendaTimes()).toEqual([when(decoy)]);

  await act(() => button("Week").click());
  await act(() => root.querySelector<HTMLButtonElement>('button[aria-label="Next week"]')!.click());
  await vi.waitFor(() => expect(weekEvent(next)).toBeDefined());
  await showAgenda();
  expect(agendaTimes()).toEqual([when(next)]);
  await act(() => root.querySelector<HTMLButtonElement>(".agenda .row-open")!.click());
  expect(occurrenceTimes()).toEqual([new Date(next.start).toISOString(), new Date(next.end).toISOString()]);
  expect(root.querySelector<HTMLTextAreaElement>(".event-form textarea")?.value).toBe(original.notes);
  expect(button("Save")).toBeUndefined();
  expect(button("Delete")).toBeUndefined();
  expect(viewerSends()).toEqual([]);
  expect(net.log).toHaveLength(beforeLog + 1);
  expect(fx.request).not.toHaveBeenCalled();
  expect(fx.openView).not.toHaveBeenCalled();
});

it("leaves the shared recurring event editor on its original series fields", async () => {
  const { net, selectOccurrence } = await recurringFixture("member");
  await selectOccurrence(9);
  expect(selectedOccurrence()).toBeNull();
  const start = root.querySelector<HTMLInputElement>('.event-form input[type="date"]')!;
  expect(start.value).toBe("2030-03-02");
  expect(start.labels?.[0]?.textContent).toContain("Date");
  expect(button("Save")).toBeTruthy();
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
});

it.each([
  { scenario:"one cancellation in the opening weekly series", skipped:["2030-03-16"], warns:true },
  { scenario:"cancellations outside its bounds or weekday", skipped:["2030-02-23", "2030-03-17", "2030-04-06"], warns:false },
])("explains unchanged cancellations after changing a weekday only for $scenario", async ({ skipped, warns }) => {
  const { net, peer, original, saved, selectOccurrence } = await recurringFixture("member", { skipped, until:"2030-03-30" });
  await selectOccurrence(9);
  const warning = () => root.querySelector('[aria-label="Weekly cancellations"]');
  const decoy = peer.get("decoy");
  const requests = fx.request.mock.calls.length;
  const agenda = draft();
  expect(warning()).toBeNull();
  await act(() => {
    agenda.value = "A’s unsent weekly agenda";
    agenda.dispatchEvent(new Event("input", { bubbles:true }));
  });
  await setTimeField("Date", "2030-03-10");
  if (warns) expect(warning()?.textContent ?? "").toContain("Previously skipped dates stay on their original dates");
  else expect(warning()).toBeNull();
  expect(draft()).toBe(agenda);
  expect(agenda.value).toBe("A’s unsent weekly agenda");
  expect(peer.get("series")?.value).toEqual(original);
  expect(net.log.filter(op => op.by === "a")).toEqual([]);

  await setTimeField("Date", "2030-03-09");
  expect(warning()).toBeNull();
  if (warns) {
    await setTimeField("Date", "2030-03-10");
    await act(() => button("Only me").click());
    expect(warning()).toBeNull();
    await act(() => button("Everyone here").click());
    expect(warning()).not.toBeNull();
    expect(net.log.filter(op => op.by === "a")).toEqual([]);
    await act(() => button("Save").click());
    await vi.waitFor(() => expect(draft()).toBeNull());
    const updated = peer.get("series");
    expect(updated?.seq).toBeGreaterThan(saved.seq);
    expect(updated?.value).toEqual({ ...original, start:local(10, 23, 30), end:local(11, 3, 30), notes:"A’s unsent weekly agenda" });
    expect(net.log.filter(op => op.by === "a")).toEqual([expect.objectContaining({ id:"series", value:updated?.value })]);
  }
  expect(peer.get("decoy")).toEqual(decoy);
  expect(fx.request).toHaveBeenCalledTimes(requests);
});

it.each([
  ["daily", "day"],
  ["weekdays", "weekday"],
] as const)("explains a same-clock day move without changing a teammate’s %s series", async (repeat, cadence) => {
  const { net, peer, saved, original, sent } = await recurringFixture("member", {
    repeat, start:local(1, 10, 0), end:local(1, 10, 30),
  });
  const day = new Intl.DateTimeFormat(undefined, { weekday:"long", month:"long", day:"numeric" }).format(local(8, 10, 0));
  const findOccurrence = () => [...root.querySelectorAll<HTMLButtonElement>('.ev-body[aria-label^="Evening design review,"]')]
    .find(el => el.getAttribute("aria-label")?.includes(day) && el.getAttribute("aria-label")?.includes(`Repeats every ${cadence}`));
  await vi.waitFor(() => expect(findOccurrence()).toBeTruthy());
  const before = peer.get("series");
  const decoy = peer.get("decoy");
  const nudge = (key: "ArrowRight" | "ArrowDown") => act(() => {
    findOccurrence()!.dispatchEvent(new KeyboardEvent("keydown", { key, altKey:true, bubbles:true, cancelable:true }));
  });

  const status = () => root.querySelector('.notice [aria-live="polite"] .mini-banner-body');
  await nudge("ArrowRight");
  expect(sent).not.toHaveBeenCalled();
  expect(peer.get("series")).toEqual(before);
  await vi.waitFor(() => expect(status()?.textContent).toBeTruthy());
  expect.soft(status()?.textContent).toContain(
    `This event repeats every ${cadence}. Moving it to another day without changing its time didn’t change the schedule.`,
  );

  await nudge("ArrowDown");
  const moved = { ...original, start:local(1, 10, 15), end:local(1, 10, 45) };
  await vi.waitFor(() => expect(peer.get("series")?.value).toEqual(moved));
  expect(sent).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ op:"set", id:"series", ifSeq:saved.seq, value:moved })]);
  expect(net.log.filter(op => op.by === "a")).toEqual([expect.objectContaining({ id:"series", value:moved })]);
  expect(peer.get("decoy")).toEqual(decoy);
  expect(status()).toBeNull();
});

const nudgeOneOffDay = async (span: Span, key: "ArrowLeft" | "ArrowRight") => {
  const date = new Intl.DateTimeFormat(undefined, { weekday:"long", month:"long", day:"numeric" }).format(span.start);
  const time = rangeLabel(span.start, span.end,
    new Intl.DateTimeFormat(undefined, { hour:"numeric" }).resolvedOptions().hour12 ?? true);
  const field = () => [...root.querySelectorAll<HTMLButtonElement>('.ev-body[aria-label^="Evening design review,"]')]
    .find(el => el.getAttribute("aria-label")?.includes(`${date}, ${time}`));
  await vi.waitFor(() => expect(field()).toBeTruthy());
  await act(async () => {
    field()!.dispatchEvent(new KeyboardEvent("keydown", { key, altKey:true, bubbles:true, cancelable:true }));
  });
};

it.each([
  ["ArrowLeft", 7],
  ["ArrowRight", 9],
] as const)("preserves the exact shared one-off event clock and duration on %s", async (key, nextDay) => {
  const start = local(8, 10, 7) + 21_123;
  const end = local(8, 10, 39) + 45_678;
  const { net, peer, saved, original, sent } = await recurringFixture("member", { repeat:"none", start, end });
  const neighbor = peer.get("decoy");
  const requests = fx.request.mock.calls.length;
  await nudgeOneOffDay(original, key);
  const nextStart = local(nextDay, 10, 7) + 21_123;
  const value = { ...original, start:nextStart, end:nextStart + (end - start) };
  expect(sent).toHaveBeenCalledExactlyOnceWith([
    expect.objectContaining({ op:"set", id:"series", ifSeq:saved.seq, value }),
  ]);
  await vi.waitFor(() => expect(peer.get("series")?.value).toEqual(value));
  expect(net.log.filter(op => op.by === "a")).toEqual([expect.objectContaining({ id:"series", value })]);
  expect(peer.get("decoy")).toEqual(neighbor);
  expect(fx.request).toHaveBeenCalledTimes(requests);
});

it("explains why a shared one-off event was not moved into a nonexistent local clock time", async () => {
  const prior = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    expect(new Date(local(10, 2, 7)).getHours()).toBe(3);
    const { net, peer, original, sent } = await recurringFixture("member", {
      repeat:"none", start:local(9, 2, 7) + 21_123, end:local(9, 2, 39) + 45_678,
    });
    const before = peer.get("series"), decoy = peer.get("decoy");
    const requests = fx.request.mock.calls.length;
    await nudgeOneOffDay(original, "ArrowRight");
    expect(sent).not.toHaveBeenCalled();
    expect(net.log.filter(op => op.by === "a")).toEqual([]);
    expect(peer.get("series")).toEqual(before);
    expect(root.textContent).toContain("That clock time doesn’t exist on the target date. Your move wasn’t applied.");
    expect(fx.request).toHaveBeenCalledTimes(requests);

    await nudgeOneOffDay(original, "ArrowLeft");
    const value = { ...original, start:local(8, 2, 7) + 21_123, end:local(8, 2, 39) + 45_678 };
    expect(sent).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ op:"set", id:"series", ifSeq:before?.seq, value })]);
    await vi.waitFor(() => expect(peer.get("series")?.value).toEqual(value));
    expect(peer.get("decoy")).toEqual(decoy);
    expect(root.textContent).not.toContain("Your move wasn’t applied.");
    expect(fx.request).toHaveBeenCalledTimes(requests);
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});

it("does not nudge a shared one-off event as a viewer", async () => {
  const { peer, original, sent } = await recurringFixture("viewer", {
    repeat:"none", start:local(8, 10, 7) + 21_123, end:local(8, 10, 39) + 45_678,
  });
  const before = peer.get("series");
  await nudgeOneOffDay(original, "ArrowRight");
  expect(sent).not.toHaveBeenCalled();
  expect(peer.get("series")).toEqual(before);
  expect(root.textContent).not.toContain("Your move wasn’t applied.");
});

const expectTimes = (original: ScheduleEvent, moved: ScheduleEvent) => expect(times())
  .toEqual([original.start, original.end, moved.start, moved.end].map(t => new Date(t).toISOString()));

it("shows the exact teammate reschedule while preserving the Schedule draft and its old save fence", async () => {
  const { net, peer, original, moved, saved } = await setup();
  const note = draft();
  const requests = fx.request.mock.calls.length;
  expect(section()).toBeNull();
  await act(async () => { await peer.update("first", moved, { ifSeq: saved.seq }); });
  await vi.waitFor(() => expectTimes(original, moved));
  expect(section()?.textContent).toContain("When opened:");
  expect(section()?.textContent).toContain("Latest seen in Schedule:");
  expect(draft()).toBe(note);
  expect(draft().value).toBe("A’s unsent agenda");

  await act(() => button("Save").click());
  await vi.waitFor(() => expect(root.textContent).toContain("Someone else changed this event"));
  expect(draft()).toBe(note);
  expect(draft().value).toBe("A’s unsent agenda");
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
  expect(fx.request).toHaveBeenCalledTimes(requests);
  expect(fx.openView).not.toHaveBeenCalled();
  expect(peer.get("decoy")?.value.start).toBe(local(9, 11, 0));
  await act(() => button("Only me").click());
  expect(section()).toBeNull();
  expect(draft()).toBe(note);
  expect(draft().value).toBe("A’s unsent agenda");
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
});

const multiday = (): Span => ({ start:local(8, 10, 0) + 23_456, end:local(11, 15, 30) + 42_321 });
const timeField = (label: string) => [...root.querySelectorAll<HTMLInputElement>(".when-row input")]
  .find(input => [...(input.labels ?? [])].some(l => l.textContent?.trim() === label))!;
const setTimeField = (label: string, value: string) => act(() => {
  const field = timeField(label);
  field.value = value;
  field.dispatchEvent(new Event("input", { bubbles:true }));
});
const endHint = () => root.querySelector(".when-row")?.textContent;

it.each(["Starts", "Ends", "Date"] as const)("keeps the shared multi-day span when editing %s", async field => {
  const { net, peer, source, original, saved } = await setup(multiday());
  const update = vi.spyOn(source(), "update");
  const requests = fx.request.mock.calls.length;
  const neighbor = peer.get("decoy");
  const expected = field === "Starts" ? { start:local(8, 9, 15), end:original.end }
    : field === "Ends" ? { start:original.start, end:local(11, 16, 5) }
    : { start:local(15, 10, 0) + 23_456, end:local(18, 15, 30) + 42_321 };
  await setTimeField(field, field === "Starts" ? "09:15" : field === "Ends" ? "16:05" : "2030-03-15");
  const shownEnd = endHint();
  expect(draft().value).toBe("A’s unsent agenda");
  expect(net.log.filter(op => op.by === "a")).toEqual([]);
  await act(async () => { button("Save").click(); });
  await vi.waitFor(() => expect(draft()).toBeNull());
  const value = { ...original, ...expected, notes:"A’s unsent agenda" };
  expect(peer.get("first")?.value).toEqual(value);
  expect(shownEnd).toContain(field === "Date" ? "Ends on 2030-03-18" : "Ends on 2030-03-11");
  expect(net.log.filter(op => op.by === "a")).toEqual([
    expect.objectContaining({ id:"first", value }),
  ]);
  expect(update).toHaveBeenCalledExactlyOnceWith("first", value, { ifSeq:saved.seq });
  expect(peer.get("decoy")).toEqual(neighbor);
  expect(fx.request).toHaveBeenCalledTimes(requests);
});

it.each(["Starts then Date", "Date then Ends", "Date then both clocks"] as const)(
  "keeps both saved calendar dates in a combined shared timing edit (%s)", async edited => {
    const { net, peer, source, original, saved } = await setup(multiday());
    const update = vi.spyOn(source(), "update");
    const requests = fx.request.mock.calls.length;
    const neighbor = peer.get("decoy");
    if (edited === "Starts then Date") await setTimeField("Starts", "09:15");
    await setTimeField("Date", "2030-03-15");
    if (edited === "Date then both clocks") await setTimeField("Starts", "09:15");
    if (edited !== "Starts then Date") await setTimeField("Ends", "16:05");
    const hint = endHint();
    expect(draft().value).toBe("A’s unsent agenda");
    expect(update).not.toHaveBeenCalled();
    await act(() => button("Save").click());
    await vi.waitFor(() => expect(draft()).toBeNull());
    const value = { ...original, notes:"A’s unsent agenda",
      start: edited === "Date then Ends" ? local(15, 10, 0) + 23_456 : local(15, 9, 15),
      end: edited === "Starts then Date" ? local(18, 15, 30) + 42_321 : local(18, 16, 5) };
    expect(peer.get("first")?.value).toEqual(value);
    expect(hint).toContain("Ends on 2030-03-18");
    expect(update).toHaveBeenCalledExactlyOnceWith("first", value, { ifSeq:saved.seq });
    expect(net.log.filter(row => row.by === "a")).toEqual([expect.objectContaining({ id:"first", value })]);
    expect(peer.get("decoy")).toEqual(neighbor);
    expect(fx.request).toHaveBeenCalledTimes(requests);
  },
);

it.each(["Starts", "Ends"] as const)("keeps a combined shared timing draft when shifted %s lands in a DST gap", async changed => {
  const prior = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const { net, peer, source, original, saved } = await setup(multiday());
    const update = vi.spyOn(source(), "update");
    const requests = fx.request.mock.calls.length;
    const neighbor = peer.get("decoy");
    const date = changed === "Starts" ? "2030-03-10" : "2030-03-07";
    await setTimeField("Date", date);
    await setTimeField(changed, "02:30");
    await act(() => button("Save").click());
    expect(update).not.toHaveBeenCalled();
    expect(net.log.filter(row => row.by === "a")).toEqual([]);
    expect(peer.get("first")?.value).toEqual(original);
    expect(root.textContent).toContain("That clock time does not exist on the moved dates.");
    expect(timeField("Date").value).toBe(date);
    expect(timeField(changed).value).toBe("02:30");
    expect(draft().value).toBe("A’s unsent agenda");

    await setTimeField(changed, "04:30");
    await act(() => button("Save").click());
    await vi.waitFor(() => expect(draft()).toBeNull());
    const value = { ...original, notes:"A’s unsent agenda",
      start: changed === "Starts" ? local(10, 4, 30) : local(7, 10, 0) + 23_456,
      end: changed === "Starts" ? local(13, 15, 30) + 42_321 : local(10, 4, 30) };
    expect(peer.get("first")?.value).toEqual(value);
    expect(update).toHaveBeenCalledExactlyOnceWith("first", value, { ifSeq:saved.seq });
    expect(net.log.filter(row => row.by === "a")).toEqual([expect.objectContaining({ id:"first", value })]);
    expect(peer.get("decoy")).toEqual(neighbor);
    expect(fx.request).toHaveBeenCalledTimes(requests);
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});

it("keeps a combined shared timing draft after a newer teammate save", async () => {
  const { net, peer, source, original, saved } = await setup(multiday());
  const update = vi.spyOn(source(), "update");
  const note = draft();
  await setTimeField("Date", "2030-03-15");
  await setTimeField("Ends", "16:05");
  const later = { ...original, notes:"B’s accepted agenda" };
  await act(async () => { await peer.update("first", later, { ifSeq:saved.seq }); });
  await act(() => button("Save").click());
  await vi.waitFor(() => expect(root.textContent).toContain("Someone else changed this event"));
  expect(update).not.toHaveBeenCalled();
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
  expect(peer.get("first")?.value).toEqual(later);
  expect(draft()).toBe(note);
  expect(note.value).toBe("A’s unsent agenda");
  expect(timeField("Date").value).toBe("2030-03-15");
  expect(timeField("Ends").value).toBe("16:05");
  expect(endHint()).toContain("Ends on 2030-03-18");
});

it("keeps the multi-day clock edit and agenda in the original draft when a teammate saves first", async () => {
  const { net, peer, original, saved } = await setup(multiday());
  await setTimeField("Starts", "09:15");
  const later = { ...original, notes:"B’s saved agenda" };
  await act(async () => { await peer.update("first", later, { ifSeq:saved.seq }); });
  await act(() => button("Save").click());
  await vi.waitFor(() => expect(root.textContent).toContain("Someone else changed this event"));
  expect(timeField("Starts").value).toBe("09:15");
  expect(endHint()).toContain("Ends on 2030-03-11");
  expect(draft().value).toBe("A’s unsent agenda");
  expect(peer.get("first")?.value).toEqual(later);
  expect(net.log.filter(op => op.by === "a")).toEqual([]);
});

it("refuses a nonexistent clock time on the stored end date of a shared multi-day event", async () => {
  const prior = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const { net, peer, original } = await setup({ ...multiday(), end:local(10, 15, 30) + 42_321 });
    await setTimeField("Ends", "02:30");
    await act(() => button("Save").click());
    await vi.waitFor(() => expect(root.textContent).toContain("That clock time does not exist on the event date."));
    expect(timeField("Ends").value).toBe("02:30");
    expect(draft().value).toBe("A’s unsent agenda");
    expect(peer.get("first")?.value).toEqual(original);
    expect(net.log.filter(op => op.by === "a")).toEqual([]);
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});

it.each(["start", "end"] as const)("keeps the shared draft when moving its original %s into a missing local clock time", async missing => {
  const prior = process.env.TZ;
  process.env.TZ = "America/New_York";
  try {
    const start = missing === "start" ? local(9, 2, 30) + 23_456 : local(8, 10, 0) + 23_456;
    const end = missing === "start" ? local(11, 15, 30) + 42_321 : local(9, 2, 30) + 42_321;
    const { net, peer, source, original, saved } = await setup({ start, end });
    const update = vi.spyOn(source(), "update");
    const neighbor = peer.get("decoy");
    const requests = fx.request.mock.calls.length;
    const gapDate = missing === "start" ? "2030-03-10" : "2030-03-09";
    await setTimeField("Date", gapDate);
    await act(async () => { button("Save").click(); });
    expect(update).not.toHaveBeenCalled();
    expect(net.log.filter(op => op.by === "a")).toEqual([]);
    expect(peer.get("first")?.value).toEqual(original);
    expect(root.textContent).toContain("An original clock time does not exist on the moved dates. Choose a different date.");
    expect(timeField("Date").value).toBe(gapDate);
    expect(timeField(missing === "start" ? "Starts" : "Ends").value).toBe("02:30");
    expect(draft().value).toBe("A’s unsent agenda");

    await setTimeField("Date", "2030-03-15");
    await act(async () => { button("Save").click(); });
    await vi.waitFor(() => expect(draft()).toBeNull());
    const value = { ...original, notes:"A’s unsent agenda",
      start: missing === "start" ? local(15, 2, 30) + 23_456 : local(15, 10, 0) + 23_456,
      end: missing === "start" ? local(17, 15, 30) + 42_321 : local(16, 2, 30) + 42_321,
    };
    expect(peer.get("first")?.value).toEqual(value);
    expect(update).toHaveBeenCalledExactlyOnceWith("first", value, { ifSeq:saved.seq });
    expect(net.log.filter(op => op.by === "a")).toEqual([expect.objectContaining({ id:"first", value })]);
    expect(peer.get("decoy")).toEqual(neighbor);
    expect(fx.request).toHaveBeenCalledTimes(requests);
  } finally {
    if (prior === undefined) delete process.env.TZ;
    else process.env.TZ = prior;
  }
});

it.each(["Escape", "backdrop", "header close"] as const)("reviews dirty shared dismissal through %s without changing either teammate's work", async trigger => {
  const { net, peer, original, moved, saved } = await setup();
  const note = draft();
  const requestCount = fx.request.mock.calls.length;
  await act(async () => { await peer.update("first", moved, { ifSeq: saved.seq }); });
  await vi.waitFor(() => expectTimes(original, moved));
  const teammateRevision = peer.get("first")?.seq;
  const dismiss = () => {
    if (trigger === "Escape") note.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    else if (trigger === "backdrop") root.querySelector<HTMLElement>(".mini-scrim")!.click();
    else root.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
  };
  const oldSave = button("Save"), oldDelete = button("Delete");
  await act(() => { note.focus(); dismiss(); oldSave.click(); oldDelete.click(); });
  expect(root.textContent).toContain("Discard unsaved changes to this event?");
  expect(document.activeElement).toBe(button("Keep editing"));
  expect(draft()).toBe(note);
  expect(draft().value).toBe("A’s unsent agenda");
  expectTimes(original, moved);
  const staleDiscard = button("Discard draft");
  await act(() => { button("Keep editing").click(); staleDiscard.click(); });
  expect(draft()).toBe(note);
  expect(draft().value).toBe("A’s unsent agenda");
  expect(document.activeElement).toBe(note);
  expect(button("Discard draft")).toBeUndefined();

  await act(dismiss);
  expect(button("Keep editing")).toBeTruthy();
  await act(() => button("Discard draft").click());
  expect(draft()).toBeNull();
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
  expect(peer.get("first")).toMatchObject({ seq: teammateRevision, value: moved });
  expect(peer.get("decoy")?.value.start).toBe(local(9, 11, 0));
  expect(fx.request).toHaveBeenCalledTimes(requestCount);
});

it.each(["Escape", "backdrop", "header close"] as const)("protects a new shared event draft from %s", async trigger => {
  const { net, peer, moved, saved } = await setup();
  await act(() => { button("Cancel").click(); button("New event").click(); });
  const title = root.querySelector<HTMLInputElement>('input[placeholder="What is it?"]')!;
  const note = draft();
  const rawTitle = "  Teammate design review  ";
  const rawNote = "  Please bring the open decisions.  ";
  await act(() => {
    title.value = rawTitle;
    title.dispatchEvent(new Event("input", { bubbles:true }));
    note.value = rawNote;
    note.dispatchEvent(new Event("input", { bubbles:true }));
  });
  await act(async () => { await peer.update("first", moved, { ifSeq: saved.seq }); });
  const revision = peer.get("first")?.seq;
  const requestCount = fx.request.mock.calls.length;
  const dismiss = () => {
    if (trigger === "Escape") note.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true, cancelable:true }));
    else if (trigger === "backdrop") root.querySelector<HTMLElement>(".mini-scrim")!.click();
    else root.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
  };
  await act(() => { note.focus(); dismiss(); });
  expect(draft(), "passive dismissal keeps the exact new event draft").toBe(note);
  expect(root.textContent).toContain("Discard unsaved changes to this event?");
  expect(document.activeElement).toBe(button("Keep editing"));
  expect(title.value).toBe(rawTitle);
  expect(note.value).toBe(rawNote);
  expect(net.log.filter(row => row.by === "a")).toEqual([]);

  const stale = button("Discard draft");
  await act(() => { button("Keep editing").click(); stale.click(); });
  expect(draft()).toBe(note);
  expect(document.activeElement).toBe(note);
  expect(title.value).toBe(rawTitle);
  expect(note.value).toBe(rawNote);
  await act(dismiss);
  await act(() => button("Discard draft").click());
  expect(draft()).toBeNull();
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
  expect(peer.get("first")).toMatchObject({ seq:revision, value:moved });
  expect(fx.request).toHaveBeenCalledTimes(requestCount);
});

it.each(["Escape", "backdrop", "header Close", "footer Close"] as const)("keeps the unsent shared agenda on %s after write access becomes read-only", async trigger => {
  const { a, project, net, peer } = await setup();
  const note = draft();
  const text = note.value;
  const agenda = peer.get("first");
  const decoy = peer.get("decoy");
  await act(() => {
    note.focus();
    a.setScope({ ...project, role: "viewer", capabilities: capabilitiesFor("viewer", "project") });
  });
  await vi.waitFor(() => expect(draft()?.disabled).toBe(true));
  expect(draft()).toBe(note);
  expect(note.value).toBe(text);
  expect(button("Save")).toBeUndefined();
  expect(button("Delete")).toBeUndefined();
  const requests = fx.request.mock.calls.length;

  const dismiss = () => {
    const header = root.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!;
    if (trigger === "Escape") {
      header.focus();
      header.dispatchEvent(new KeyboardEvent("keydown", { key:"Escape", bubbles:true, cancelable:true }));
    } else if (trigger === "backdrop") root.querySelector<HTMLElement>(".mini-scrim")!.click();
    else if (trigger === "header Close") header.click();
    else button("Close").click();
  };
  await act(dismiss);
  expect(draft(), "passive close must not throw away the last editor's draft").toBe(note);
  expect(root.textContent).toContain("Discard unsaved changes to this event?");
  expect(document.activeElement).toBe(button("Keep draft"));
  const retiredDiscard = button("Discard draft");
  await act(() => { button("Keep draft").click(); retiredDiscard.click(); });
  expect(draft()).toBe(note);
  expect(note.value).toBe(text);
  expect(note.disabled).toBe(true);
  expect(document.activeElement).toBe(button("Close"));
  expect(button("Save")).toBeUndefined();

  await act(dismiss);
  await act(() => button("Discard draft").click());
  expect(draft()).toBeNull();
  expect(peer.get("first")).toEqual(agenda);
  expect(peer.get("decoy")).toEqual(decoy);
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
  expect(fx.request).toHaveBeenCalledTimes(requests);
});

it("closes an unchanged read-only event normally", async () => {
  const { net, selectOccurrence } = await recurringFixture("viewer");
  await selectOccurrence(9);
  expect(draft().disabled).toBe(true);
  await act(() => button("Close").click());
  expect(draft()).toBeNull();
  expect(button("Discard draft")).toBeUndefined();
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
});

it("still closes a clean new team event passively or a dirty one by explicit Cancel", async () => {
  const { net } = await setup();
  await act(() => { button("Cancel").click(); button("New event").click(); });
  await act(() => root.querySelector<HTMLElement>(".mini-scrim")!.click());
  expect(draft()).toBeNull();
  await act(() => button("New event").click());
  await act(() => {
    draft().value = "Unsaved details";
    draft().dispatchEvent(new Event("input", { bubbles:true }));
    button("Cancel").click();
  });
  expect(draft()).toBeNull();
  expect(button("Discard draft")).toBeUndefined();
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
});

it.each(["clean backdrop", "explicit Cancel"] as const)("still closes a shared event via %s with no write", async kind => {
  const { net } = await setup();
  if (kind === "clean backdrop") {
    await act(() => {
      draft().value = "";
      draft().dispatchEvent(new Event("input", { bubbles: true }));
      root.querySelector<HTMLElement>(".mini-scrim")!.click();
    });
  } else await act(() => button("Cancel").click());
  expect(draft()).toBeNull();
  expect(button("Discard draft")).toBeUndefined();
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
});

it("does not compare a genuinely pending or refused Schedule time write", async () => {
  const { net, source, original, moved, saved } = await setup();
  const note = draft();
  net.pause();
  try {
    const queued = source().update("first", moved, { ifSeq: saved.seq }).catch(e => e);
    await vi.waitFor(() => expect(source().get("first")?.pending).toBe(true));
    await vi.waitFor(() => expect(section()?.textContent).toContain("The latest saved time can’t be confirmed here."));
    expect(times()).toEqual([]);
    expect(draft()).toBe(note);
    net.refuseAfter(0);
    await act(async () => { net.resume(); expect(await queued).toBeInstanceOf(Error); });
  } finally { net.resume(); }
  await vi.waitFor(() => expect(section()).toBeNull());
  expect(source().get("first")?.value.start).toBe(original.start);
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
  expect(draft().value).toBe("A’s unsent agenda");
});

it.each(["match", "different value", "room replacement", "role changes and returns", "removed and recreated", "conflicting recreation under the pending overlay"] as const)
("checks a queued shared edit without resending or changing the newer draft: %s", async scenario => {
  const { a, project, net, peer, source, original, saved, flush, queuedSends, roomLoads } = await setup(undefined, true);
  const submit = { ...original, notes:"A’s unsent agenda" };
  const newerDraft = "A’s later, unsubmitted agenda";
  const check = async (expected: string) => {
    const loads = roomLoads.mock.calls.length;
    const requests = fx.request.mock.calls.length;
    const writes = net.log.length;
    const control = button("Check saved edit");
    expect(control).toBeTruthy();
    await act(() => control.click());
    await vi.waitFor(() => expect(root.textContent).toContain(expected));
    expect(roomLoads).toHaveBeenCalledTimes(loads);
    expect(fx.request).toHaveBeenCalledTimes(requests);
    expect(net.log).toHaveLength(writes);
    expect(queuedSends).toHaveBeenCalledTimes(1);
    expect(draft().value).toBe(newerDraft);
  };
  const unavailable = "The current shared event could not be confirmed as matching.";
  const matched = "The current shared event matches the submitted edit.";
  await act(() => { net.status("offline"); button("Save").click(); });
  await vi.waitFor(() => expect(root.textContent).toContain("The event change is queued for syncing"));
  expect(source().get("first")?.pending).toBe(true);
  expect(peer.get("first")?.value).toEqual(original);
  expect(queuedSends).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ id:"first", ifSeq:saved.seq, value:submit })]);
  await act(() => {
    draft().value = newerDraft;
    draft().dispatchEvent(new Event("input", { bubbles:true }));
  });
  await check(unavailable);
  await act(() => net.status("live"));
  await check(unavailable);
  if (scenario === "conflicting recreation under the pending overlay") {
    await act(async () => {
      await peer.remove("first", { ifSeq:saved.seq });
      await peer.update("first", submit, { ifSeq:0 });
    });
    expect(source().get("first")?.pending).toBe(true);
  }
  await act(async () => { await flush(); });
  const stored = peer.get("first")!;
  expect(stored.value).toEqual(submit);
  expect(stored.seq).toBeGreaterThan(saved.seq);
  expect(source().get("first")).toMatchObject({ seq:stored.seq, value:submit });
  expect(source().get("first")?.pending).toBeUndefined();

  if (scenario === "different value") {
    await act(async () => { await peer.update("first", { ...submit, notes:"B’s own latest agenda" }, { ifSeq:stored.seq }); });
  } else if (scenario === "room replacement") {
    const replaced = vi.fn();
    const off = source().subscribe("replaced", replaced);
    try {
      await act(() => net.replace());
      await vi.waitFor(() => expect(replaced).toHaveBeenCalledTimes(1));
      expect(source().get("first")?.value).toEqual(submit);
    } finally { off(); }
  } else if (scenario === "role changes and returns") {
    await act(() => {
      a.setScope({ ...project, role:"viewer", capabilities:capabilitiesFor("viewer", "project") });
      a.setScope(project);
    });
  } else if (scenario === "removed and recreated") {
    await act(async () => {
      await peer.remove("first", { ifSeq:stored.seq });
      await peer.update("first", submit, { ifSeq:0 });
    });
    expect(source().get("first")?.value).toEqual(submit);
  }
  await check(scenario === "match" ? matched : unavailable);
  if (scenario === "match") {
    expect(draft()).not.toBeNull();
    await act(() => net.status("offline"));
    await vi.waitFor(() => expect(root.textContent).not.toContain(matched));
    await act(() => net.status("live"));
    expect(root.textContent).not.toContain(matched);
    await check(matched);
  } else expect(root.textContent).not.toContain(matched);
  expect(net.log.filter(op => op.by === "a")).toEqual(scenario === "conflicting recreation under the pending overlay"
    ? [] : [expect.objectContaining({ id:"first", value:submit })]);
});

it.each([
  { name: "multiple days", end: local(8, 1, 15), expected: (hour12: boolean) => [
    `Starts ${clock(local(6, 22, 30), hour12)} · continues`, "Continues all day", `Until ${clock(local(8, 1, 15), hour12)}`,
  ] },
  { name: "an exclusive midnight end", end: local(7, 0, 0), expected: (hour12: boolean) => [
    `${clock(local(6, 22, 30), hour12)} – midnight`,
  ] },
])("shows only the shared event’s local-day segment with $name in Agenda", async ({ end, expected }) => {
  const { net, source, roomLoads, queuedSends, original, saved } = await setup({ start: local(6, 22, 30), end }, true);
  await act(() => button("Cancel").click());
  const eventsBefore = [...net.log];
  const loads = roomLoads.mock.calls.length;
  const requests = fx.request.mock.calls.length;
  await act(() => button("Agenda").click());
  const rows = [...root.querySelectorAll<HTMLButtonElement>('[aria-label="Agenda"] .agenda-day .row-open')];
  const times = rows.map(row => row.querySelector(".row-time")?.textContent);
  const hour12 = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true;
  expect(rows.map(row => row.querySelector(".row-title .t")?.textContent)).toEqual(Array(expected(hour12).length + 1).fill("Design review"));
  expect(times).toEqual([...expected(hour12), rangeLabel(local(9, 11, 0), local(9, 11, 30), hour12)]);
  expect(new Set(rows.map(row => row.closest(".agenda-day"))).size).toBe(rows.length);
  expect(source().get("first")).toMatchObject({ seq: saved.seq, value: original });
  expect(net.log).toEqual(eventsBefore);
  expect(queuedSends).not.toHaveBeenCalled();
  expect(roomLoads).toHaveBeenCalledTimes(loads);
  expect(fx.request).toHaveBeenCalledTimes(requests);
});

it.each(["empty week", "no matching events"] as const)("does not assert an offline shared Agenda has %s", async scenario => {
  const { net, source, roomLoads, queuedSends } = await setup(undefined, true);
  await act(() => button("Cancel").click());
  await act(() => button("Agenda").click());
  const agenda = () => root.querySelector('[aria-label="Agenda"]')!;
  const rows = () => [...agenda().querySelectorAll(".row-title .t")].map(row => row.textContent);
  await vi.waitFor(() => expect(rows()).toEqual(["Design review", "Design review"]));
  const search = root.querySelector<HTMLInputElement>('input[aria-label="Search events"]')!;
  const query = "Retention review";
  const searchFor = (value: string) => act(() => {
    search.value = value;
    search.dispatchEvent(new Event("input", { bubbles:true }));
  });
  const week = (direction: "Previous" | "Next") =>
    act(() => root.querySelector<HTMLButtonElement>(`button[aria-label="${direction} week"]`)!.click());
  if (scenario === "empty week") await week("Next");
  else await searchFor(query);
  const liveMessage = scenario === "empty week" ? "Nothing is planned this week." : `Nothing this week matches “${query}”.`;
  const unavailable = "Shared events can’t be confirmed while offline.";
  expect(rows()).toEqual([]);
  expect(agenda().textContent).toContain(liveMessage);
  expect(source().status).toBe("live");
  const calls = fx.request.mock.calls.length;
  const loads = roomLoads.mock.calls.length;

  await act(() => net.status("offline"));
  expect(source().status).toBe("offline");
  expect(agenda().textContent).not.toContain(liveMessage);
  expect(agenda().textContent).toContain(unavailable);
  expect(search.value).toBe(scenario === "empty week" ? "" : query);

  await act(() => net.status("live"));
  expect(agenda().textContent).toContain(liveMessage);
  expect(agenda().textContent).not.toContain(unavailable);
  if (scenario === "empty week") await week("Previous");
  else await searchFor("");
  await act(() => net.status("offline"));
  expect(rows()).toEqual(["Design review", "Design review"]);
  expect(agenda().textContent).not.toContain(unavailable);
  expect(roomLoads).toHaveBeenCalledTimes(loads);
  expect(fx.request).toHaveBeenCalledTimes(calls);
  expect(fx.openView).not.toHaveBeenCalled();
  expect(queuedSends).not.toHaveBeenCalled();
  expect(net.log.filter(op => op.by === "a")).toEqual([]);
});

it.each(["room replacement", "role change", "offline", "lost access"] as const)("does not retain a Schedule time comparison after %s", async change => {
  const { a, project, net, peer, original, moved, saved } = await setup();
  const note = draft();
  await act(async () => { await peer.update("first", moved, { ifSeq: saved.seq }); });
  await vi.waitFor(() => expectTimes(original, moved));
  await act(() => {
    if (change === "room replacement") net.replace();
    else if (change === "role change") a.setScope({ ...project, role: "viewer", capabilities: capabilitiesFor("viewer", "project") });
    else net.status(change === "offline" ? "offline" : "access-removed");
  });
  await vi.waitFor(() => expect(times()).toEqual([]));
  if (change !== "lost access") {
    expect(section()?.textContent).toContain("The latest saved time can’t be confirmed here.");
    expect(draft()).toBe(note);
    expect(draft().value).toBe("A’s unsent agenda");
  } else {
    expect(section()).toBeNull();
  }
  expect(net.log.filter(row => row.by === "a")).toEqual([]);
});

it.each(["move", "resize", "cancel"] as const)("explains a teammate’s timing change only on a stale grid %s release", async gesture => {
  const start = local(9, 10, 0), end = local(9, 10, 30);
  const { net, peer, source, original, saved } = await setup({ start, end });
  await act(() => button("Cancel").click());
  const decoy = peer.get("decoy");
  const hour12 = new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true;
  const eventAt = ({ start, end }: Span) => [...root.querySelectorAll<HTMLButtonElement>('.ev-body[aria-label^="Design review,"]')]
    .find(el => el.getAttribute("aria-label")?.includes(rangeLabel(start, end, hour12)));
  const event = eventAt(original)!;
  const cols = root.querySelector(".cols")!;
  const columns = [...cols.querySelectorAll(".col")];
  const col = columns.indexOf(event.closest(".col")!);
  expect(col).toBeGreaterThanOrEqual(0);
  cols.getBoundingClientRect = () => new DOMRect(0, 0, columns.length * 100, 24 * HOUR_PX);
  const fire = (target: EventTarget, type: string, y: number) => {
    target.dispatchEvent(new PointerEvent(type, { button: 0, pointerId: 51, clientX: col * 100 + 50, clientY: y, bubbles: true }));
  };
  const grip = gesture === "resize" ? event.parentElement!.querySelector<HTMLElement>(".ev-grip")! : event;
  const from = (gesture === "resize" ? 10.5 : 10) * HOUR_PX;
  const to = from + HOUR_PX / 2;
  await act(() => fire(grip, "pointerdown", from));
  await act(() => fire(window, "pointermove", to));
  expect(root.querySelector(".ev.dragging")).not.toBeNull();

  const moved = { ...original, start: local(9, 12, 0), end: local(9, 12, 30), notes: "Timing from teammate B" };
  await act(async () => { await peer.update("first", moved, { ifSeq: saved.seq }); });
  await vi.waitFor(() => expect(source().get("first")?.value).toEqual(moved));
  const message = "The event’s time changed while you were dragging. Your change wasn’t applied.";
  expect(root.textContent).not.toContain(message);
  const requests = fx.request.mock.calls.length;
  if (gesture === "cancel") await act(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); });
  await act(() => fire(window, "pointerup", to));

  expect(root.querySelector(".ev.dragging")).toBeNull();
  expect(eventAt(moved)).toBeTruthy();
  expect(peer.get("first")?.value).toEqual(moved);
  expect(peer.get("decoy")).toEqual(decoy);
  expect(net.log.filter(op => op.by === "a")).toEqual([]);
  expect(fx.request).toHaveBeenCalledTimes(requests);
  if (gesture === "cancel") expect(root.textContent).not.toContain(message);
  else await vi.waitFor(() => expect(root.querySelector('.notice [aria-live="assertive"] .mini-banner-body')?.textContent ?? "").toContain(message));

  if (gesture === "move") {
    await act(() => {
      eventAt(moved)!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true }));
    });
    const nudged = { ...moved, start: local(9, 12, 15), end: local(9, 12, 45) };
    await vi.waitFor(() => expect(peer.get("first")?.value).toEqual(nudged));
    expect(net.log.filter(op => op.by === "a")).toEqual([expect.objectContaining({ id: "first", value: nudged })]);
    expect(root.textContent).not.toContain(message);
    expect(peer.get("decoy")).toEqual(decoy);
  }
});

it.each([
  { label: "queued one-off", daily: false, queues: true },
  { label: "queued daily across days", daily: true, queues: true },
  { label: "confirmed daily across days", daily: true, queues: false },
])("distinguishes the existing shared grid timing receipt for $label", async ({ daily, queues }) => {
  const start = local(8, 10, 0), end = local(8, 10, 30);
  const { a, project, net, peer, source, original, saved, flush, queuedSends, roomLoads } =
    await setup({ start, end, ...(daily ? { repeat: "daily" } : {}) }, queues);
  await act(() => button("Cancel").click());
  const prior = peer.get("first"), decoy = peer.get("decoy");
  const expected = { ...original, start: local(8, 10, 30), end: local(8, 11, 0) };
  const day = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" }).format(start);
  const event = [...root.querySelectorAll<HTMLButtonElement>('.ev-body[aria-label^="Design review,"]')]
    .find(el => el.getAttribute("aria-label")?.includes(day))!;
  const cols = root.querySelector(".cols")!;
  const columns = [...cols.querySelectorAll(".col")];
  const col = columns.indexOf(event.closest(".col")!);
  expect(col).toBeGreaterThan(daily ? 0 : -1);
  cols.getBoundingClientRect = () => new DOMRect(0, 0, columns.length * 100, 24 * HOUR_PX);
  const drag = (target: EventTarget, type: string, x: number, y: number) =>
    target.dispatchEvent(new PointerEvent(type, { button: 0, pointerId: 11, clientX: x, clientY: y, bubbles: true }));
  const requests = fx.request.mock.calls.length, initialLoads = roomLoads.mock.calls.length;
  const status = () => root.querySelector('.notice [aria-live="polite"] .mini-banner-body')?.textContent;
  const queuedMessage = "The timing change was queued for syncing. It wasn’t confirmed at submission.";
  const timeChanged = "This event repeats every day, so only its time changed.";
  if (queues) await act(() => net.status("offline"));
  await act(() => { drag(event, "pointerdown", col * 100 + 50, 10 * HOUR_PX); });
  await act(() => { drag(window, "pointerup", (col - Number(daily)) * 100 + 50, 10.5 * HOUR_PX); });

  if (queues) {
    await vi.waitFor(() => expect(source().get("first")).toMatchObject({ pending: true, value: expected }));
    await vi.waitFor(() => expect(status()).toBe(queuedMessage));
    expect(root.textContent).not.toContain(timeChanged);
    expect(queuedSends).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ op: "set", id: "first", ifSeq: saved.seq, value: expected })]);
    expect(net.log.filter(row => row.by === "a")).toEqual([]);
    expect(peer.get("first")).toEqual(prior);
    expect(peer.get("decoy")).toEqual(decoy);
    expect(roomLoads).toHaveBeenCalledTimes(initialLoads);
    expect(fx.request).toHaveBeenCalledTimes(requests);
    if (daily) {
      const old = source();
      const replacement = { ...project, projectId: "prj_2" };
      replacement.key = collabScopeKey("project", replacement);
      await act(() => a.setScope(replacement));
      await vi.waitFor(() => expect(source()).not.toBe(old));
      expect(root.textContent).not.toContain(queuedMessage);
      expect(net.log.filter(row => row.by === "a")).toEqual([]);
    } else {
      await act(() => root.querySelector<HTMLButtonElement>('.notice button[aria-label="Dismiss"]')!.click());
      expect(status()).toBeUndefined();
      expect(net.log.filter(row => row.by === "a")).toEqual([]);
      // The fake transport, not the UI or its dismiss button, sends the original held change once.
      await act(() => net.status("live"));
      await act(flush);
      await vi.waitFor(() => expect(peer.get("first")?.value).toEqual(expected));
      expect(status()).toBeUndefined();
      expect(net.log.filter(row => row.by === "a")).toEqual([expect.objectContaining({ id: "first", value: expected })]);
      expect(queuedSends).toHaveBeenCalledTimes(1);
      expect(fx.request).toHaveBeenCalledTimes(requests);
    }
  } else {
    await vi.waitFor(() => expect(status()).toBe(timeChanged));
    expect(root.textContent).not.toContain(queuedMessage);
    expect(peer.get("first")?.value).toEqual(expected);
    expect(net.log.filter(row => row.by === "a")).toEqual([expect.objectContaining({ id: "first", value: expected })]);
  }
  expect(peer.get("decoy")).toEqual(decoy);
});
