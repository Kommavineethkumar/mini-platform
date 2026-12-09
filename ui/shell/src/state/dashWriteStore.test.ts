// @vitest-environment happy-dom
// Dashboard that writes itself, the shell's side (state/dashWriteStore.ts): opens are noticed only while the lab is on, the Dashboard
// is sent hints (and nothing while off or blocked), Schedule is read for times only, and "Forget what it noticed" deletes the record.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { sent } = vi.hoisted(() => ({ sent: [] as { type: string; [k: string]: unknown }[] }));
vi.mock("../frame/bridge", async (importOriginal) => {
  const real = await importOriginal<typeof import("../frame/bridge")>();
  return { ...real, broadcast: (msg: { type: string; [k: string]: unknown }) => { sent.push(msg); } };
});

import { api } from "../api/client";
import { DASHWRITE_KEY } from "./dashWrite";
import { __resetDashWriteForTests, clearDashOpens, dashEvents, dashWriteHints, dashWriteOn, dashWriteState, postDashWrite, pullDashEvents, wireDashWrite } from "./dashWriteStore";
import { labDashWrite } from "./labs";
import { apps, toasts } from "./store";
import { suggestionState } from "./suggestions";
import { emptyState } from "./suggestionsModel";
import { recordOpen, usageInfo } from "./usage";

const DAY = 86_400_000;
const app = (id: string, name: string, widgets: string[] = ["next"]) => ({ id, enabled: true, manifest: { name, views: [], actions: [], widgets: widgets.map((w) => ({ id: w, title: w })) } }) as never;
const last = () => sent.filter((m) => m.type === "dashwrite").at(-1);
const must = <T>(v: T | null | undefined, what: string): T => { if (v == null) throw new Error(`${what} is not there`); return v; };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 9, 10, 0));
  localStorage.clear();
  sent.length = 0;
  toasts.value = [];
  vi.spyOn(api, "usageRecord").mockResolvedValue({ recorded: true });
  apps.value = [app("dev.mini.schedule", "Schedule"), app("dev.mini.notes", "Notes"), app("dev.mini.dashboard", "Dashboard")];
  usageInfo.value = { enabled: true, proactive: true, windowDays: 7, apps: [] };
  suggestionState.value = emptyState();
  labDashWrite.value = false;
  __resetDashWriteForTests();
});
afterEach(() => { __resetDashWriteForTests(); labDashWrite.value = false; vi.restoreAllMocks(); vi.useRealTimers(); });

/** Open an app on `days` different mornings, a day apart, ending today. */
function openOnMornings(appId: string, days: number) {
  const today = Date.now();
  for (let i = days - 1; i >= 0; i--) { vi.setSystemTime(today - i * DAY); recordOpen(appId); }
  vi.setSystemTime(today);
}

describe("noticing opens", () => {
  it("notices nothing while the lab is off", () => {
    wireDashWrite();
    openOnMornings("dev.mini.schedule", 4);
    expect(dashWriteState.value.opens).toEqual([]);
    expect(localStorage.getItem(DASHWRITE_KEY)).toBeNull();
    expect(last()).toEqual({ type: "dashwrite", on: false, hints: [] });
  });

  it("notices opens on this device while on, never the Dashboard's own, and sends the Dashboard a hint", () => {
    labDashWrite.value = true;
    wireDashWrite();
    openOnMornings("dev.mini.schedule", 4);
    recordOpen("dev.mini.dashboard");
    expect(dashWriteState.value.opens.map((o) => o.app)).toEqual(Array(4).fill("dev.mini.schedule"));
    expect(JSON.parse(must(localStorage.getItem(DASHWRITE_KEY), "saved tally")).opens).toHaveLength(4);
    const msg = must(last(), "dashwrite message");
    expect(msg.on).toBe(true);
    expect((msg.hints as { app: string; because: string }[]).map((h) => [h.app, h.because])).toEqual([["dev.mini.schedule", "You open Schedule most mornings"]]);
  });

  it("notices nothing when the person said no to usage suggestions", () => {
    labDashWrite.value = true;
    usageInfo.value = { enabled: false, proactive: true, windowDays: 7, apps: [] };
    wireDashWrite();
    openOnMornings("dev.mini.schedule", 4);
    expect(dashWriteState.value.opens).toEqual([]);
    expect(dashWriteOn.value).toBe(false);
  });
});

describe("what blocks it", () => {
  beforeEach(() => {
    labDashWrite.value = true;
    dashWriteState.value = { opens: [0, 1, 2].map((d) => ({ app: "dev.mini.notes", at: Date.now() - d * DAY })) };
  });
  it("hints while nothing blocks", () => expect(dashWriteHints.value.map((h) => h.app)).toEqual(["dev.mini.notes"]));
  it("sends nothing when the organisation turned suggestions off", () => {
    usageInfo.value = { enabled: true, proactive: false, windowDays: 7, apps: [] };
    expect(dashWriteOn.value).toBe(false);
    expect(dashWriteHints.value).toEqual([]);
    postDashWrite();
    expect(last()).toEqual({ type: "dashwrite", on: false, hints: [] });
  });
  it("sends nothing in Do Not Disturb", () => {
    usageInfo.value = { enabled: true, proactive: true, focus: true, windowDays: 7, apps: [] };
    expect(dashWriteHints.value).toEqual([]);
  });
  it("sends nothing after Don't suggest from my usage", () => {
    suggestionState.value = { ...emptyState(), ledger: { ...emptyState().ledger, neverUsage: true } };
    expect(dashWriteHints.value).toEqual([]);
  });
});

describe("Schedule and forgetting", () => {
  it("reads Schedule's event times only, and nothing with the lab off", async () => {
    const read = vi.spyOn(api, "widgetRead").mockResolvedValue({ status: "ok", data: { items: [{ id: "e1", title: "Board review", time: Date.now() + 3_600_000 }, { id: "e2", title: "1:1", time: Date.now() + 7_200_000 }] } } as never);
    await pullDashEvents();
    expect(read).not.toHaveBeenCalled();
    labDashWrite.value = true;
    await pullDashEvents();
    expect(dashEvents.value).toEqual([Date.now() + 3_600_000, Date.now() + 7_200_000]);
    const h = must(dashWriteHints.value.find((x) => x.app === "dev.mini.schedule"), "Schedule hint");
    expect(h.because).toBe("You have 2 events on Schedule today");
    expect(JSON.stringify(h)).not.toContain("Board review");
  });

  it("drops a Schedule answer that arrives after the lab went off, and keeps none of its times", async () => {
    let answer: (v: unknown) => void = () => {};
    vi.spyOn(api, "widgetRead").mockReturnValue(new Promise((r) => { answer = r; }) as never);
    labDashWrite.value = true;
    wireDashWrite();
    const pending = pullDashEvents();
    labDashWrite.value = false;
    answer({ status: "ok", data: { items: [{ id: "e1", title: "Board review", time: Date.now() + 3_600_000 }] } });
    await pending;
    expect(dashEvents.value).toEqual([]);
    expect(dashWriteHints.value).toEqual([]);
  });

  it("an older Schedule read never overwrites a newer one", async () => {
    const answers: ((v: unknown) => void)[] = [];
    vi.spyOn(api, "widgetRead").mockImplementation(() => new Promise((r) => { answers.push(r); }) as never);
    labDashWrite.value = true;
    const first = pullDashEvents();
    const second = pullDashEvents();
    const items = (t: number) => ({ status: "ok", data: { items: [{ id: "e", title: "x", time: t }] } });
    answers[1]?.(items(Date.now() + 7_200_000));
    await second;
    answers[0]?.(items(Date.now() + 3_600_000));
    await first;
    expect(dashEvents.value).toEqual([Date.now() + 7_200_000]);
  });

  it("forgets the opens it noticed", () => {
    labDashWrite.value = true;
    wireDashWrite();
    openOnMornings("dev.mini.notes", 3);
    expect(localStorage.getItem(DASHWRITE_KEY)).not.toBeNull();
    clearDashOpens();
    expect(dashWriteState.value.opens).toEqual([]);
    expect(localStorage.getItem(DASHWRITE_KEY)).toBeNull();
    expect(last()).toMatchObject({ on: true, hints: [] });
    expect(toasts.value.at(-1)?.text).toMatch(/forgot/);
  });
});
