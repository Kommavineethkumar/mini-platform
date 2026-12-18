// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../api/client";
import { FIRST_WEEK_DO, FIRST_WEEK_SKIP, firstWeekPaletteCommands, runFirstWeekCommand } from "../frame/firstWeekCommands";
import { hintMemory, setTipsOff } from "./firstHints";
import { doWeekStep, noteBookmarksMoved, refreshWeek, resetFirstWeekForTest, theWeekStep, weekMemory, wireFirstWeek } from "./firstWeek";
import { FIRST_WEEK_KEY, WEEK_MS } from "./firstWeekModel";
import { paletteOpen, route } from "./store";

let ready = true;
const wire = () => { resetFirstWeekForTest(); wireFirstWeek(() => ready); };
const model = (providers: unknown[] | Error, agents: unknown[] | Error = []) => {
  vi.spyOn(api, "providers").mockImplementation(() => (providers instanceof Error ? Promise.reject(providers) : Promise.resolve(providers as never)));
  vi.spyOn(api, "acpRegistrations").mockImplementation(() => (agents instanceof Error ? Promise.reject(agents) : Promise.resolve(agents as never)));
};

beforeEach(() => {
  localStorage.clear();
  hintMemory.value = { seen: [], off: false };
  ready = true;
  paletteOpen.value = true;
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); setTipsOff(false); });

describe("the first week in the bar", () => {
  it("starts the week on first run and suggests the import first, then the model", async () => {
    model([]);
    wire();
    expect(weekMemory.value.since).not.toBeNull();
    await refreshWeek();
    expect(theWeekStep.value).toBe("import");
    expect(firstWeekPaletteCommands().map((c) => c.name)).toEqual([FIRST_WEEK_DO, FIRST_WEEK_SKIP]);
    expect(firstWeekPaletteCommands()[0]?.title).toBe("Move in your bookmarks");
    noteBookmarksMoved();
    expect(theWeekStep.value).toBeNull();
    await refreshWeek();
    expect(theWeekStep.value).toBe("model");
    expect(firstWeekPaletteCommands()[0]?.title).toBe("Connect a model");
  });

  it("has no rows when there is no step", () => {
    wire();
    expect(firstWeekPaletteCommands()).toEqual([]);
    expect(runFirstWeekCommand(FIRST_WEEK_DO)).toBe(false);
    expect(runFirstWeekCommand("nextThing.do")).toBe(false);
  });

  it("offers only the model when the import page would be a dead end, and nothing once a model is connected", async () => {
    ready = false;
    model([]);
    wire();
    await refreshWeek();
    expect(theWeekStep.value).toBe("model");
    resetFirstWeekForTest();
    model([{ id: "p" }]);
    wireFirstWeek(() => false);
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
    expect(weekMemory.value.done).toContain("model");
  });

  it("stays silent when the host cannot be asked", async () => {
    ready = false;
    model(new Error("offline"), new Error("offline"));
    wire();
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
    resetFirstWeekForTest();
    model([], new Error("offline"));
    wireFirstWeek(() => false);
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
  });

  it("counts an agent registration as a connected model", async () => {
    ready = false;
    model([], [{ id: "a" }]);
    wire();
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
  });

  it("never starts for someone who already used Mini", async () => {
    hintMemory.value = { seen: ["palette"], off: false };
    model([]);
    wire();
    expect(weekMemory.value.retired).toBe(true);
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
  });

  it("is off with Show tips off, and after seven days", async () => {
    model([]);
    wire();
    setTipsOff(true);
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
    setTipsOff(false);
    await refreshWeek();
    expect(theWeekStep.value).toBe("import");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + WEEK_MS + 1000);
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
  });

  it("Not now hides the step for good and remembers it on this device", async () => {
    model([]);
    wire();
    await refreshWeek();
    expect(runFirstWeekCommand(FIRST_WEEK_SKIP)).toBe(true);
    expect(theWeekStep.value).toBeNull();
    expect(JSON.parse(localStorage.getItem(FIRST_WEEK_KEY) ?? "{}").skipped).toEqual(["import"]);
    await refreshWeek();
    expect(theWeekStep.value).toBe("model");
    wire();
    await refreshWeek();
    expect(theWeekStep.value).toBe("model");
  });

  it("opens the page of the step and closes the bar", async () => {
    model([]);
    wire();
    await refreshWeek();
    expect(runFirstWeekCommand(FIRST_WEEK_DO)).toBe(true);
    expect(paletteOpen.value).toBe(false);
    expect(route.value).toBe("moving");
    paletteOpen.value = true;
    doWeekStep("model");
    expect(paletteOpen.value).toBe(false);
    expect(route.value).toBe("settings/models");
  });

  it("keeps a plain-words label on every row", async () => {
    model([]);
    wire();
    await refreshWeek();
    for (const c of firstWeekPaletteCommands()) expect(`${c.title} ${c.sub}`).not.toMatch(/firstWeek|dev\.mini|labs\./);
  });

  it("looks at the host again after the person went to connect a model, not at the minute-old answer", async () => {
    ready = false;
    model([]);
    wire();
    await refreshWeek();
    expect(theWeekStep.value).toBe("model");
    doWeekStep("model");
    model([{ id: "p", kind: "ollama", models: [] }]);
    await refreshWeek();
    expect(theWeekStep.value).toBeNull();
    expect(weekMemory.value.done).toContain("model");
  });
});
