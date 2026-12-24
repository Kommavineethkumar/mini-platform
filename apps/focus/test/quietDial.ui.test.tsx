// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "preact";
import { act } from "preact/test-utils";
import { beyondFocus, host } from "./labHost";

vi.mock("@mini/sdk", async () => ({ mini: (await import("./labHost")).host.mini }));
const { App } = await import("../src/App");

const LAB = "labsQuietDial", KEY = "focus.timerFace", START = new Date(2026, 5, 3, 10).getTime();
let root: HTMLDivElement;
let titles: string[];
const flush = async () => { for (let r = 0; r < 4; r++) await act(async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); }); };
const mount = async () => { await act(async () => { render(<App />, root); }); await flush(); };
const find = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((x) => x.textContent?.trim().startsWith(text));
const press = async (text: string) => { const b = find(text); if (!b) throw new Error(`No button ${text}`); await act(async () => { b.focus(); b.click(); }); await flush(); };
/** Let the clock run to `s` seconds after the start, second by second. */
let at = 0;
const runTo = async (s: number) => { while (at < s) { at++; await act(async () => { vi.advanceTimersByTime(1000); host.tick(); }); } await flush(); };
const face = () => root.querySelector<HTMLButtonElement>(".dial-peek");
const fire = (type: string, init: Record<string, unknown> = {}) => act(async () => { face()?.dispatchEvent(Object.assign(new Event(type), init)); });
const shown = () => [root.querySelector(".dial .time")?.textContent ?? "", root.querySelector(".dial .dial-caption")?.textContent ?? ""];
const spoken = () => face()?.querySelector(".sr-only")?.textContent;
const offset = () => root.querySelector(".arc")?.getAttribute("stroke-dashoffset");
const session = () => host.store().get("focus.session") as { status: string; startedAt: string; endsAt: string };

beforeEach(async () => {
  host.reset(); at = 0; titles = [];
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: START });
  vi.spyOn(host.mini.ui, "setTitle").mockImplementation(((t: string) => { titles.push(t); }) as () => void);
  root = document.createElement("div"); document.body.append(root);
  await host.mini.call("focus.session.start.v1", { title: "Write", minutes: 25 });
});
afterEach(() => { act(() => render(null, root)); root.remove(); vi.restoreAllMocks(); vi.useRealTimers(); });

it("off: the full clock, every second, with no choice and nothing read, whatever is stored", async () => {
  host.store().set(KEY, "ring");
  const cap = vi.spyOn(host.mini, "cap");
  await mount();
  await runTo(3);
  expect(shown()).toEqual(["24:57", "Remaining"]);
  expect(titles.slice(-3)).toEqual(["24:59 · Write", "24:58 · Write", "24:57 · Write"]);
  expect(root.querySelector(".face-choice, .dial-peek")).toBeNull();
  expect(beyondFocus(cap.mock.calls)).toEqual([]);
});

describe("on", () => {
  beforeEach(() => { host.state.settings = { [LAB]: true }; });

  it("starts as the full clock, exactly as before", async () => {
    await mount();
    await runTo(2);
    expect(shown()).toEqual(["24:58", "Remaining"]);
    expect(titles.at(-1)).toBe("24:58 · Write");
    expect(face()).toBeNull();
    expect(find("Full clock")?.getAttribute("aria-label")).toBe("Timer shows: Full clock");
  });

  it("minutes only: no seconds on the dial or in the title, and a redraw only each 15 seconds", async () => {
    await mount();
    await press("Full clock"); await press("Minutes only");
    expect(host.store().get(KEY)).toBe("minutes");
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Timer shows: Minutes only");
    expect(shown()).toEqual(["25", "min left"]);
    titles.length = 0;
    const seen = new Set<string | null | undefined>();
    while (at < 60) { await runTo(at + 1); seen.add(offset()); }
    expect(titles).toEqual(["24 min · Write"]);
    expect(seen.size).toBe(5);
    expect(shown()).toEqual(["24", "min left"]);
    expect(spoken()).toBe("24 min left. Show the exact time");
    expect(root.querySelector(".ends")?.className).toBe("ends");
  });

  it("ring only: no number anywhere, the time on hover, keyboard focus and a press", async () => {
    host.store().set(KEY, "ring");
    await mount();
    titles.length = 0;
    await runTo(30);
    expect(shown()).toEqual(["", ""]);
    expect(titles).toEqual([]);
    expect(root.querySelector(".ends")?.classList.contains("ends-off")).toBe(true);
    expect(spoken()).toBe("25 min left. Show the exact time");

    await fire("pointerenter", { pointerType: "mouse" });
    expect(shown()).toEqual(["24:30", "Remaining"]);
    await runTo(32);
    expect(shown()[0]).toBe("24:28");
    expect(titles).toEqual([]);
    expect(root.querySelector(".ends")?.classList.contains("ends-off")).toBe(false);
    await fire("pointerleave");
    expect(shown()[0]).toBe("");

    const dial = face();
    if (!dial) throw new Error("no dial");
    vi.spyOn(dial, "matches").mockImplementation((s) => s === ":focus-visible");
    await act(async () => { dial.focus(); });
    expect(shown()[0]).toBe("24:28");
    await act(async () => { dial.blur(); });
    expect(shown()[0]).toBe("");

    await fire("pointerenter", { pointerType: "touch" });
    expect(shown()[0]).toBe("");
    await fire("click");
    expect(shown()[0]).toBe("24:28");
    await runTo(38);
    expect(shown()[0]).toBe("");
  });

  it("says the last minute, and the block completes on time", async () => {
    host.store().set(KEY, "ring");
    await mount();
    await runTo(24 * 60 - 1);
    expect(shown()).toEqual(["", ""]);
    expect(root.querySelector(".dial.last")).toBeNull();
    await runTo(24 * 60);
    expect(shown()).toEqual(["", "Last minute"]);
    expect(root.querySelector(".dial.last")).not.toBeNull();
    expect(titles.at(-1)).toBe("Last minute · Write");
    expect(session().status).toBe("active");
    await runTo(25 * 60);
    expect(session().status).toBe("completed");
    expect(root.querySelector(".dial .dial-caption")?.textContent).toBe("Block complete");
    expect(titles.at(-1)).toBe("Block complete");
    expect(root.querySelector(".face-choice")).toBeNull();
  });

  it("says a pause in words and leaves the block's own times alone", async () => {
    host.store().set(KEY, "minutes");
    const { startedAt, endsAt } = session();
    await mount();
    await runTo(70);
    expect(session()).toMatchObject({ startedAt, endsAt });
    await press("Pause");
    expect(shown()).toEqual(["24", "Paused"]);
    expect(titles.at(-1)).toBe("24 min · Write · Paused");
    expect(session()).toMatchObject({ status: "paused", remainingMs: (25 * 60 - 70) * 1000 });
    await press("Resume");
    expect(shown()).toEqual(["24", "min left"]);
  });

  it("a press of Space on the dial shows the time and does not pause", async () => {
    host.store().set(KEY, "minutes");
    await mount();
    await act(async () => { face()?.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true, cancelable: true })); }); await flush();
    expect(session().status).toBe("active");
  });

  it("reads what it does not know as the full clock, and says when a choice could not be kept", async () => {
    host.store().set(KEY, { face: "none" });
    await mount();
    expect(shown()[0]).toBe("25:00");
    host.state.failKeys = /timerFace/;
    await press("Full clock"); await press("Ring only");
    expect(shown()[0]).toBe("25:00");
    expect(root.querySelector("[role=alert]")?.textContent).toBe("Your choice could not be saved on this device.");
  });

  it("goes back to the full clock at once when switched off, and keeps the choice", async () => {
    host.store().set(KEY, "ring");
    await mount();
    await fire("pointerenter", { pointerType: "mouse" });
    await act(async () => host.setLab(LAB, false));
    expect(shown()).toEqual(["25:00", "Remaining"]);
    expect(titles.at(-1)).toBe("25:00 · Write");
    expect(root.querySelector(".face-choice, .dial-peek, .ends-off, .last")).toBeNull();
    await runTo(2);
    expect(shown()[0]).toBe("24:58");
    await act(async () => host.setLab(LAB, true)); await flush();
    expect(shown()[0]).toBe("");
    expect(host.store().get(KEY)).toBe("ring");
  });

  it("keeps each workspace's own choice", async () => {
    host.store().set(KEY, "ring");
    await mount();
    await act(async () => host.setContext({ workspace: "local:two" })); await flush();
    await host.mini.call("focus.session.start.v1", { title: "Other", minutes: 25 }); await flush();
    expect(shown()[0]).toBe("25:00");
    expect(host.store("local:two").has(KEY)).toBe(false);
  });
});
