// @vitest-environment happy-dom
// `useData` refreshes on `context` and `schedule.fired` only while the frame is on screen. A parked frame owes one
// refresh and runs it when it shows again; events during a running refresh queue one trailing refresh.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { mini } from "@mini/sdk";
import { api } from "../src/ui/api";
import { useData } from "../src/ui/parts";

let visible = true;
let handlers: Record<string, ((v?: unknown) => void)[]> = {};
let active: ((a: boolean) => void)[] = [];
let releases: (() => void)[] = [];
const emit = (ev: string, v?: unknown) => { for (const h of handlers[ev] ?? []) h(v); };
const host = document.createElement("div");
const settle = () => act(async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); });
/** Finishes every refresh that is running. */
const release = async () => { const r = releases; releases = []; for (const f of r) f(); await settle(); };

function Probe() { useData(); return null; }

beforeEach(async () => {
  visible = true; handlers = {}; active = []; releases = [];
  vi.spyOn(mini, "on").mockImplementation(((ev: string, cb: (v?: unknown) => void) => { handlers[ev] ??= []; handlers[ev].push(cb); return () => {}; }) as never);
  vi.spyOn(mini, "visible", "get").mockImplementation(() => visible);
  vi.spyOn(mini, "onActive").mockImplementation(((cb: (a: boolean) => void) => { active.push(cb); cb(visible); return () => {}; }) as never);
  vi.spyOn(api, "list").mockImplementation(() => new Promise((ok) => releases.push(() => ok([]))));
  vi.spyOn(api, "actions").mockResolvedValue([]);
  vi.spyOn(api, "routines").mockResolvedValue([]);
  await act(async () => { render(<Probe />, host); });
  await release(); // the first load
});
afterEach(() => { render(null, host); vi.restoreAllMocks(); });

const lists = () => vi.mocked(api.list).mock.calls.length;
const show = async () => { visible = true; for (const cb of active) cb(true); emit("visibility", true); await settle(); };

describe("useData refreshes", () => {
  it("not while parked: events owe one refresh, run once when the frame shows again", async () => {
    visible = false;
    for (const cb of active) cb(false);
    emit("visibility", false);
    emit("context");
    for (let i = 0; i < 3; i++) emit("schedule.fired");
    await settle();
    expect(lists()).toBe(1); // only the first load
    await show();
    expect(lists()).toBe(2);
    await release();
    expect(lists()).toBe(2);
  });

  it("once more, not once per event, when events land during a running refresh", async () => {
    emit("context");
    await settle();
    expect(lists()).toBe(2);
    for (let i = 0; i < 3; i++) emit("schedule.fired");
    emit("context");
    await settle();
    expect(lists()).toBe(2); // still running: the events wait
    await release();
    expect(lists()).toBe(3); // one trailing refresh with the latest data
    await release();
    expect(lists()).toBe(3);
  });

  it("right away when on screen and idle", async () => {
    emit("schedule.fired");
    await settle();
    expect(lists()).toBe(2);
  });
});
